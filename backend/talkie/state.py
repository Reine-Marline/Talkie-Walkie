"""Room state storage with Redis support and in-memory fallback."""

from __future__ import annotations

import asyncio
import json
import time
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

from django.conf import settings

try:
    import redis.asyncio as redis
except ImportError:  # pragma: no cover - optional dependency
    redis = None


@dataclass
class Speaker:
    session_id: str
    name: str
    started_at: float

    def as_dict(self) -> dict:
        return {
            "session_id": self.session_id,
            "name": self.name,
            "started_at": self.started_at,
        }

    @classmethod
    def from_json(cls, raw: str) -> Optional["Speaker"]:
        if not raw:
            return None
        try:
            data = json.loads(raw)
            return cls(
                session_id=data["session_id"],
                name=data["name"],
                started_at=float(data.get("started_at", time.time())),
            )
        except (json.JSONDecodeError, KeyError, TypeError, ValueError):
            return None


class InMemoryStateStore:
    def __init__(self) -> None:
        self._participants: Dict[str, Dict[str, str]] = {}
        self._speakers: Dict[str, Speaker] = {}
        self._room_locks: Dict[str, asyncio.Lock] = {}

    def _room_lock(self, room: str) -> asyncio.Lock:
        if room not in self._room_locks:
            self._room_locks[room] = asyncio.Lock()
        return self._room_locks[room]

    async def register_participant(self, room: str, session_id: str, name: str) -> None:
        async with self._room_lock(room):
            self._participants.setdefault(room, {})[session_id] = name

    async def unregister_participant(self, room: str, session_id: str) -> Optional[dict]:
        async with self._room_lock(room):
            self._participants.setdefault(room, {}).pop(session_id, None)
            speaker = self._speakers.get(room)
            if speaker and speaker.session_id == session_id:
                released = speaker.as_dict()
                del self._speakers[room]
                return released
        return None

    async def list_participants(self, room: str) -> List[dict]:
        async with self._room_lock(room):
            participants = self._participants.setdefault(room, {})
            return [
                {"session_id": sid, "name": name}
                for sid, name in sorted(participants.items())
            ]

    async def get_lock_holder(self, room: str) -> Optional[dict]:
        async with self._room_lock(room):
            speaker = self._speakers.get(room)
            return speaker.as_dict() if speaker else None

    async def try_acquire_lock(
        self, room: str, session_id: str, name: str
    ) -> Tuple[bool, Optional[dict]]:
        async with self._room_lock(room):
            speaker = self._speakers.get(room)
            if speaker and speaker.session_id != session_id:
                return False, speaker.as_dict()

            if speaker and speaker.session_id == session_id:
                return True, speaker.as_dict()

            acquired = Speaker(session_id=session_id, name=name, started_at=time.time())
            self._speakers[room] = acquired
            return True, acquired.as_dict()

    async def release_lock(
        self, room: str, session_id: str
    ) -> Tuple[bool, Optional[dict]]:
        async with self._room_lock(room):
            speaker = self._speakers.get(room)
            if not speaker or speaker.session_id != session_id:
                return False, None
            released = speaker.as_dict()
            del self._speakers[room]
            return True, released


class RedisStateStore:
    def __init__(self, redis_url: str) -> None:
        self._redis = redis.from_url(redis_url, decode_responses=True)

    @staticmethod
    def _participants_key(room: str) -> str:
        return f"tok:{room}:participants"

    @staticmethod
    def _lock_key(room: str) -> str:
        return f"tok:{room}:lock"

    async def register_participant(self, room: str, session_id: str, name: str) -> None:
        payload = json.dumps({"session_id": session_id, "name": name})
        await self._redis.hset(self._participants_key(room), session_id, payload)

    async def unregister_participant(self, room: str, session_id: str) -> Optional[dict]:
        await self._redis.hdel(self._participants_key(room), session_id)

        holder = await self.get_lock_holder(room)
        if holder and holder.get("session_id") == session_id:
            await self._redis.delete(self._lock_key(room))
            return holder
        return None

    async def list_participants(self, room: str) -> List[dict]:
        raw = await self._redis.hgetall(self._participants_key(room))
        participants: List[dict] = []
        for session_id, value in raw.items():
            try:
                decoded = json.loads(value)
                participants.append(
                    {
                        "session_id": decoded.get("session_id", session_id),
                        "name": decoded.get("name", f"User-{session_id[:6]}"),
                    }
                )
            except json.JSONDecodeError:
                participants.append(
                    {"session_id": session_id, "name": f"User-{session_id[:6]}"}
                )

        participants.sort(key=lambda item: item["session_id"])
        return participants

    async def get_lock_holder(self, room: str) -> Optional[dict]:
        raw = await self._redis.get(self._lock_key(room))
        speaker = Speaker.from_json(raw)
        return speaker.as_dict() if speaker else None

    async def try_acquire_lock(
        self, room: str, session_id: str, name: str
    ) -> Tuple[bool, Optional[dict]]:
        payload = Speaker(
            session_id=session_id,
            name=name,
            started_at=time.time(),
        )

        lock_key = self._lock_key(room)
        acquired = await self._redis.set(
            lock_key,
            json.dumps(payload.as_dict()),
            nx=True,
            ex=12 * 60 * 60,
        )

        if acquired:
            return True, payload.as_dict()

        holder = await self.get_lock_holder(room)
        if holder and holder.get("session_id") == session_id:
            return True, holder

        return False, holder

    async def release_lock(
        self, room: str, session_id: str
    ) -> Tuple[bool, Optional[dict]]:
        holder = await self.get_lock_holder(room)
        if not holder or holder.get("session_id") != session_id:
            return False, None

        await self._redis.delete(self._lock_key(room))
        return True, holder


_state_store = None


def get_state_store():
    global _state_store

    if _state_store is not None:
        return _state_store

    if settings.REDIS_URL and redis is not None:
        _state_store = RedisStateStore(settings.REDIS_URL)
    else:
        _state_store = InMemoryStateStore()

    return _state_store
