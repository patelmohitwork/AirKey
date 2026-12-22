"""Tests for encryption, QR pairing, HTML page, input dispatching, and LAN WebSocket server."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
import websockets

from server.crypto_utils import CryptoError, EncryptedChannel, SessionCredentials
from server.input_controller import InputDispatcher
from server.lan_server import LanInputServer
from server.qr_generator import (
    build_pairing_payload,
    render_qr_terminal,
    save_pairing_html,
    save_qr_png,
    serialize_pairing_payload,
)


class MockInputBackend:
    def __init__(self) -> None:
        self.events: list[tuple[str, Any]] = []

    def key_down(self, key: str) -> None:
        self.events.append(("key_down", key))

    def key_up(self, key: str) -> None:
        self.events.append(("key_up", key))

    def key_press(self, key: str) -> None:
        self.events.append(("key_press", key))

    def type_text(self, text: str) -> None:
        self.events.append(("type_text", text))

    def mouse_move(self, dx: float, dy: float) -> None:
        self.events.append(("mouse_move", (dx, dy)))

    def mouse_down(self, button: str) -> None:
        self.events.append(("mouse_down", button))

    def mouse_up(self, button: str) -> None:
        self.events.append(("mouse_up", button))

    def mouse_click(self, button: str, count: int = 1) -> None:
        self.events.append(("mouse_click", (button, count)))

    def mouse_scroll(self, dx: float, dy: float) -> None:
        self.events.append(("mouse_scroll", (dx, dy)))


def test_encrypt_decrypt_roundtrip_and_replay_protection() -> None:
    creds = SessionCredentials.generate()
    client_ch = EncryptedChannel(creds)
    server_ch = EncryptedChannel(SessionCredentials.from_b64(creds.session_id, creds.key_b64))

    pkt1 = client_ch.encrypt_event({"type": "key_press", "key": "a"})
    pkt2 = client_ch.encrypt_event({"type": "mouse_move", "dx": 10, "dy": -5})

    assert server_ch.decrypt_packet(pkt1, peer_id="p1") == {"type": "key_press", "key": "a"}
    assert server_ch.decrypt_packet(pkt2, peer_id="p1") == {"type": "mouse_move", "dx": 10, "dy": -5}

    with pytest.raises(CryptoError, match="Replayed"):
        server_ch.decrypt_packet(pkt1, peer_id="p1")
    with pytest.raises(CryptoError, match="Replayed"):
        server_ch.decrypt_packet(pkt2, peer_id="p1")


def test_tampered_packet_rejected() -> None:
    creds = SessionCredentials.generate()
    client_ch = EncryptedChannel(creds)
    server_ch = EncryptedChannel(creds)

    raw = client_ch.encrypt_event({"type": "key_press", "key": "enter"})
    parsed = json.loads(raw)
    parsed["seq"] = 99
    with pytest.raises(CryptoError, match="authentication failed"):
        server_ch.decrypt_packet(json.dumps(parsed), peer_id="p1")

    other_server = EncryptedChannel(
        SessionCredentials.from_b64(creds.session_id, SessionCredentials.generate().key_b64)
    )
    with pytest.raises(CryptoError, match="authentication failed"):
        other_server.decrypt_packet(raw, peer_id="p1")


def test_qr_payload_png_terminal_and_html(tmp_path: Path) -> None:
    creds = SessionCredentials.generate()
    payload = build_pairing_payload(
        credentials=creds,
        lan_ip="192.168.1.42",
        lan_port=8765,
        bt_addr="AA:BB:CC:DD:EE:FF",
        bt_channel=4,
        device_name="TestLaptop",
    )
    serialized = serialize_pairing_payload(payload)
    decoded = json.loads(serialized)
    assert decoded["v"] == 1
    assert decoded["sid"] == creds.session_id
    assert decoded["lan"] == {"ip": "192.168.1.42", "port": 8765}
    assert decoded["bt"] == {"addr": "AA:BB:CC:DD:EE:FF"}  # defaults omitted for compact QR

    term = render_qr_terminal(serialized)
    assert term.startswith("█")  # white quiet zone in dark terminals

    png_path = save_qr_png(serialized, tmp_path / "qr.png")
    assert png_path.exists() and png_path.stat().st_size > 100

    html_path = save_pairing_html(serialized, payload, png_path, tmp_path / "qr.html")
    content = html_path.read_text(encoding="utf-8")
    assert "Air Key" in content
    assert "data:image/png;base64," in content
    assert "192.168.1.42:8765" in content


def test_input_dispatcher_and_subpixel_and_release() -> None:
    backend = MockInputBackend()
    dispatcher = InputDispatcher(backend=backend)

    dispatcher.dispatch({"type": "key_combo", "keys": ["ctrl", "c"]})
    # Sub-pixel mouse movements accumulate smoothly
    dispatcher.dispatch({"type": "mouse_move", "dx": 0.4, "dy": -0.4})
    dispatcher.dispatch({"type": "mouse_move", "dx": 0.4, "dy": -0.4})
    dispatcher.dispatch({"type": "mouse_move", "dx": 0.4, "dy": -0.4})
    dispatcher.dispatch({"type": "mouse_click", "button": "right", "count": 1})
    dispatcher.dispatch({"type": "mouse_scroll", "dx": 0, "dy": -3})
    dispatcher.dispatch({"type": "mouse_down", "button": "left"})
    dispatcher.dispatch({"type": "key_down", "key": "shift"})
    pong = dispatcher.dispatch({"type": "ping", "ts": 12345}, transport="lan")
    dispatcher.release_all()

    assert pong == {"type": "pong", "ts": 12345, "transport": "lan"}
    assert ("mouse_move", (1, -1)) in backend.events
    assert ("key_up", "shift") in backend.events
    assert ("mouse_up", "left") in backend.events
    assert backend.events[:4] == [
        ("key_down", "ctrl"),
        ("key_down", "c"),
        ("key_up", "c"),
        ("key_up", "ctrl"),
    ]


@pytest.mark.asyncio
async def test_lan_server_end_to_end() -> None:
    creds = SessionCredentials.generate()
    server_ch = EncryptedChannel(creds)
    client_ch = EncryptedChannel(creds)
    backend = MockInputBackend()
    dispatcher = InputDispatcher(backend=backend)

    server = LanInputServer(server_ch, dispatcher, host="127.0.0.1", port=0)
    port = await server.start()

    try:
        async with websockets.connect(f"ws://127.0.0.1:{port}") as ws:
            await ws.send(client_ch.encrypt_event({"type": "ping", "ts": 777}))
            reply_raw = await ws.recv()
            reply = client_ch.decrypt_packet(reply_raw, peer_id="srv")
            assert reply == {"type": "pong", "ts": 777, "transport": "lan"}

            await ws.send(client_ch.encrypt_event({"type": "key_press", "key": "f5"}))
            await ws.send(client_ch.encrypt_event({"type": "mouse_down", "button": "left"}))
            await ws.send(client_ch.encrypt_event({"type": "mouse_move", "dx": 15, "dy": 20}))
            await ws.send(client_ch.encrypt_event({"type": "ping", "ts": 888}))
            await ws.recv()
    finally:
        await server.stop()

    assert ("key_press", "f5") in backend.events
    assert ("mouse_move", (15, 20)) in backend.events
    assert ("mouse_up", "left") in backend.events  # auto-released on disconnect!


@pytest.mark.asyncio
async def test_lan_server_heartbeat_timeout_releases_input() -> None:
    import asyncio

    creds = SessionCredentials.generate()
    server_ch = EncryptedChannel(creds)
    client_ch = EncryptedChannel(creds)
    backend = MockInputBackend()
    dispatcher = InputDispatcher(backend=backend)
    statuses: list[str] = []
    heartbeats: list[str] = []

    server = LanInputServer(
        server_ch,
        dispatcher,
        host="127.0.0.1",
        port=0,
        on_status=statuses.append,
        on_heartbeat=heartbeats.append,
        heartbeat_timeout=0.35,
    )
    port = await server.start()
    try:
        async with websockets.connect(f"ws://127.0.0.1:{port}") as ws:
            await ws.send(client_ch.encrypt_event({"type": "key_down", "key": "shift"}))
            await asyncio.sleep(0.6)
            assert ws.state.name == "CLOSED" or ("key_up", "shift") in backend.events
    finally:
        await server.stop()

    assert len(heartbeats) >= 1
    assert any("heartbeat timeout" in s.lower() for s in statuses)
    assert ("key_up", "shift") in backend.events


def test_clipboard_sync_dispatch() -> None:
    store = {"text": "from-laptop"}
    backend = MockInputBackend()
    dispatcher = InputDispatcher(
        backend=backend,
        clipboard_getter=lambda: store["text"],
        clipboard_setter=lambda value: (store.__setitem__("text", value) is None),
    )

    got = dispatcher.dispatch({"type": "clipboard_get"}, transport="lan")
    assert got == {"type": "clipboard_data", "text": "from-laptop"}

    ack = dispatcher.dispatch({"type": "clipboard_set", "text": "from-phone"}, transport="lan")
    assert ack == {"type": "clipboard_ack", "ok": True}
    assert store["text"] == "from-phone"


def test_clipboard_watcher_echo_suppression() -> None:
    from server.win_clipboard import ClipboardWatcher

    state = {"seq": 1, "text": "initial"}
    emitted: list[str] = []
    watcher = ClipboardWatcher(
        has_clients=lambda: True,
        on_change=emitted.append,
        seq_fn=lambda: state["seq"],
        read_fn=lambda: state["text"],
    )
    watcher.start()
    watcher.stop()  # drive deterministically via poll_once

    # No change yet
    assert watcher.poll_once() is None

    # Local copy on laptop triggers push once
    state["seq"] = 2
    state["text"] = "hello pc"
    assert watcher.poll_once() == "hello pc"
    assert watcher.poll_once() is None

    # Remote write from phone must NOT echo back to phone
    state["seq"] = 3
    state["text"] = "hello phone"
    watcher.mark_remote_text("hello phone")
    assert watcher.poll_once() is None

    assert emitted == ["hello pc"]


@pytest.mark.asyncio
async def test_lan_server_broadcast_clipboard() -> None:
    import asyncio

    creds = SessionCredentials.generate()
    server_ch = EncryptedChannel(creds)
    client_ch = EncryptedChannel(creds)
    backend = MockInputBackend()
    dispatcher = InputDispatcher(backend=backend)

    server = LanInputServer(server_ch, dispatcher, host="127.0.0.1", port=0)
    port = await server.start()
    try:
        async with websockets.connect(f"ws://127.0.0.1:{port}") as ws:
            await asyncio.sleep(0.05)
            await server.broadcast_event({"type": "clipboard_data", "text": "auto-copy", "auto": True})
            raw = await asyncio.wait_for(ws.recv(), timeout=2.0)
            msg = client_ch.decrypt_packet(raw, peer_id="srv")
            assert msg == {"type": "clipboard_data", "text": "auto-copy", "auto": True}
    finally:
        await server.stop()
