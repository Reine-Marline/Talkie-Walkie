"""Integration tests for push-to-talk lock behavior over WebSocket."""

from __future__ import annotations

import asyncio
from unittest import IsolatedAsyncioTestCase

from channels.testing import WebsocketCommunicator

import talkie.state as state_module
from tok_backend.asgi import application


class LockFlowTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        state_module._state_store = state_module.InMemoryStateStore()

    async def asyncTearDown(self) -> None:
        state_module._state_store = None

    async def test_single_speaker_then_release_allows_next(self) -> None:
        alice = WebsocketCommunicator(
            application,
            "/ws/talkie/?room=main&session=alice&name=Alice",
        )
        bob = WebsocketCommunicator(
            application,
            "/ws/talkie/?room=main&session=bob&name=Bob",
        )

        connected, _ = await alice.connect()
        self.assertTrue(connected)
        await self._receive_type(alice, "welcome")

        connected, _ = await bob.connect()
        self.assertTrue(connected)
        await self._receive_type(bob, "welcome")
        await self._receive_type(alice, "peer_joined")

        await alice.send_json_to({"type": "lock_request"})
        granted = await self._receive_type(alice, "lock_granted")
        self.assertEqual(granted["speaker"]["session_id"], "alice")

        alice_changed = await self._receive_type(alice, "speaker_changed")
        bob_changed = await self._receive_type(bob, "speaker_changed")
        self.assertEqual(alice_changed["current_speaker"]["session_id"], "alice")
        self.assertEqual(bob_changed["current_speaker"]["session_id"], "alice")

        await bob.send_json_to({"type": "lock_request"})
        denied = await self._receive_type(bob, "lock_denied")
        self.assertEqual(denied["speaker"]["session_id"], "alice")

        await alice.send_json_to({"type": "lock_release"})
        released_for_alice = await self._receive_type(alice, "speaker_changed")
        released_for_bob = await self._receive_type(bob, "speaker_changed")
        self.assertIsNone(released_for_alice["current_speaker"])
        self.assertIsNone(released_for_bob["current_speaker"])

        await bob.send_json_to({"type": "lock_request"})
        bob_granted = await self._receive_type(bob, "lock_granted")
        self.assertEqual(bob_granted["speaker"]["session_id"], "bob")

        await alice.disconnect()
        await bob.disconnect()

    async def test_disconnect_releases_lock(self) -> None:
        alice = WebsocketCommunicator(
            application,
            "/ws/talkie/?room=main&session=alice&name=Alice",
        )
        bob = WebsocketCommunicator(
            application,
            "/ws/talkie/?room=main&session=bob&name=Bob",
        )

        connected, _ = await alice.connect()
        self.assertTrue(connected)
        await self._receive_type(alice, "welcome")

        connected, _ = await bob.connect()
        self.assertTrue(connected)
        await self._receive_type(bob, "welcome")
        await self._receive_type(alice, "peer_joined")

        await alice.send_json_to({"type": "lock_request"})
        await self._receive_type(alice, "lock_granted")
        await self._receive_type(alice, "speaker_changed")
        await self._receive_type(bob, "speaker_changed")

        await alice.disconnect()

        released = await self._receive_type(bob, "speaker_changed")
        self.assertIsNone(released["current_speaker"])

        await bob.send_json_to({"type": "lock_request"})
        bob_granted = await self._receive_type(bob, "lock_granted")
        self.assertEqual(bob_granted["speaker"]["session_id"], "bob")

        await bob.disconnect()

    async def _receive_type(
        self,
        communicator: WebsocketCommunicator,
        expected_type: str,
        timeout: float = 1.5,
    ) -> dict:
        end_time = asyncio.get_running_loop().time() + timeout

        while True:
            remaining = end_time - asyncio.get_running_loop().time()
            if remaining <= 0:
                self.fail(f"Timeout waiting for message type '{expected_type}'")

            message = await asyncio.wait_for(
                communicator.receive_json_from(),
                timeout=remaining,
            )
            if message.get("type") == expected_type:
                return message
