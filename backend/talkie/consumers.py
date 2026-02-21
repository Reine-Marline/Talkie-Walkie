"""WebSocket consumer for signaling and push-to-talk lock coordination."""

from __future__ import annotations

import logging
import re
import uuid
from urllib.parse import parse_qs

from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.conf import settings

from .state import get_state_store

ROOM_PATTERN = re.compile(r"[^a-zA-Z0-9_-]")
logger = logging.getLogger(__name__)


class TalkieConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self) -> None:
        query = parse_qs(self.scope.get("query_string", b"").decode("utf-8"))
        requested_room = (query.get("room") or [settings.TOK_DEFAULT_ROOM])[0]
        requested_session = (query.get("session") or [""])[0].strip()
        requested_name = (query.get("name") or [""])[0].strip()

        self.room_name = self._sanitize_room(requested_room)
        self.session_id = requested_session or str(uuid.uuid4())
        self.display_name = requested_name[:32] or f"User-{self.session_id[:6]}"
        self.room_group_name = f"room_{self.room_name}"
        self.user_group_name = self._user_group(self.session_id)
        self.state_store = get_state_store()

        await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        await self.channel_layer.group_add(self.user_group_name, self.channel_name)

        await self.accept()

        await self.state_store.register_participant(
            self.room_name,
            self.session_id,
            self.display_name,
        )

        participants = await self.state_store.list_participants(self.room_name)
        peers = [p for p in participants if p["session_id"] != self.session_id]
        current_speaker = await self.state_store.get_lock_holder(self.room_name)

        await self.send_json(
            {
                "type": "welcome",
                "session_id": self.session_id,
                "name": self.display_name,
                "room": self.room_name,
                "peers": peers,
                "current_speaker": current_speaker,
            }
        )

        await self.channel_layer.group_send(
            self.room_group_name,
            {
                "type": "peer_joined",
                "session_id": self.session_id,
                "name": self.display_name,
            },
        )
        logger.info(
            "connected room=%s session=%s name=%s",
            self.room_name,
            self.session_id,
            self.display_name,
        )

    async def disconnect(self, close_code: int) -> None:
        if not hasattr(self, "room_group_name"):
            return

        released = await self.state_store.unregister_participant(
            self.room_name,
            self.session_id,
        )

        await self.channel_layer.group_send(
            self.room_group_name,
            {
                "type": "peer_left",
                "session_id": self.session_id,
            },
        )

        if released:
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    "type": "speaker_changed",
                    "current_speaker": None,
                    "released": released,
                },
            )

        await self.channel_layer.group_discard(self.room_group_name, self.channel_name)
        await self.channel_layer.group_discard(self.user_group_name, self.channel_name)
        logger.info("disconnected room=%s session=%s", self.room_name, self.session_id)

    async def receive_json(self, content: dict, **kwargs) -> None:
        message_type = content.get("type")

        if message_type == "lock_request":
            await self._handle_lock_request()
            return

        if message_type == "lock_release":
            await self._handle_lock_release()
            return

        if message_type == "signal":
            await self._handle_signal(content)
            return

    async def _handle_lock_request(self) -> None:
        acquired, speaker = await self.state_store.try_acquire_lock(
            self.room_name,
            self.session_id,
            self.display_name,
        )
        logger.info(
            "lock_request room=%s session=%s acquired=%s",
            self.room_name,
            self.session_id,
            acquired,
        )

        if acquired:
            await self.send_json(
                {
                    "type": "lock_granted",
                    "speaker": speaker,
                }
            )

            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    "type": "speaker_changed",
                    "current_speaker": speaker,
                },
            )
            return

        await self.send_json(
            {
                "type": "lock_denied",
                "speaker": speaker,
            }
        )

    async def _handle_lock_release(self) -> None:
        released, speaker = await self.state_store.release_lock(
            self.room_name,
            self.session_id,
        )
        logger.info(
            "lock_release room=%s session=%s released=%s",
            self.room_name,
            self.session_id,
            released,
        )

        if released:
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    "type": "speaker_changed",
                    "current_speaker": None,
                    "released": speaker,
                },
            )

    async def _handle_signal(self, content: dict) -> None:
        target = (content.get("target") or "").strip()
        signal_payload = content.get("data")
        if not target or not isinstance(signal_payload, dict):
            return

        await self.channel_layer.group_send(
            self._user_group(target),
            {
                "type": "forward_signal",
                "from_session": self.session_id,
                "from_name": self.display_name,
                "data": signal_payload,
            },
        )

    async def peer_joined(self, event: dict) -> None:
        if event.get("session_id") == self.session_id:
            return

        await self.send_json(
            {
                "type": "peer_joined",
                "peer": {
                    "session_id": event["session_id"],
                    "name": event["name"],
                },
            }
        )

    async def peer_left(self, event: dict) -> None:
        session_id = event.get("session_id")
        if not session_id:
            return

        await self.send_json(
            {
                "type": "peer_left",
                "session_id": session_id,
            }
        )

    async def speaker_changed(self, event: dict) -> None:
        await self.send_json(
            {
                "type": "speaker_changed",
                "current_speaker": event.get("current_speaker"),
                "released": event.get("released"),
            }
        )

    async def forward_signal(self, event: dict) -> None:
        await self.send_json(
            {
                "type": "signal",
                "from_session": event["from_session"],
                "from_name": event["from_name"],
                "data": event["data"],
            }
        )

    @staticmethod
    def _user_group(session_id: str) -> str:
        return f"user_{session_id}"

    @staticmethod
    def _sanitize_room(room: str) -> str:
        cleaned = ROOM_PATTERN.sub("", room or "")
        return cleaned[:48] or settings.TOK_DEFAULT_ROOM
