"""Entry point for the Air Key Laptop Companion Server."""

from __future__ import annotations

import argparse
import asyncio
import logging
import signal
import webbrowser
from pathlib import Path

from server.bt_server import SPP_UUID, BluetoothInputServer, detect_bluetooth_mac
from server.crypto_utils import EncryptedChannel, SessionCredentials
from server.input_controller import InputDispatcher
from server.lan_server import LanInputServer
from server.win_clipboard import ClipboardWatcher
from server.qr_generator import (
    build_pairing_payload,
    get_local_lan_ip,
    render_qr_terminal,
    save_pairing_html,
    save_qr_png,
    serialize_pairing_payload,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("airkey")


async def run_server(
    lan_port: int,
    bt_channel: int,
    qr_path: Path,
    html_path: Path,
    open_browser: bool,
) -> None:
    credentials = SessionCredentials.generate()
    channel = EncryptedChannel(credentials)
    loop = asyncio.get_running_loop()

    watcher_holder: dict[str, ClipboardWatcher] = {}
    lan_holder: dict[str, LanInputServer] = {}
    bt_holder: dict[str, BluetoothInputServer] = {}

    def on_local_clipboard_change(text: str) -> None:
        packet = {"type": "clipboard_data", "text": text, "auto": True}
        bt_srv = bt_holder.get("srv")
        if bt_srv is not None:
            bt_srv.broadcast_event(packet)
        lan_srv = lan_holder.get("srv")
        if lan_srv is not None and lan_srv.has_clients():
            asyncio.run_coroutine_threadsafe(lan_srv.broadcast_event(packet), loop)
        print(f"\n[CLIPBOARD] Synced {len(text)} chars to phone", flush=True)

    clipboard_watcher = ClipboardWatcher(
        has_clients=lambda: (
            (lan_holder.get("srv") is not None and lan_holder["srv"].has_clients())
            or (bt_holder.get("srv") is not None and bt_holder["srv"].has_clients())
        ),
        on_change=on_local_clipboard_change,
    )
    watcher_holder["w"] = clipboard_watcher
    dispatcher = InputDispatcher(on_clipboard_written=clipboard_watcher.mark_remote_text)

    def on_status(msg: str) -> None:
        print(f"\n[STATUS] {msg}", flush=True)

    lan_server = LanInputServer(channel, dispatcher, port=lan_port, on_status=on_status)
    lan_holder["srv"] = lan_server
    try:
        bound_lan_port = await lan_server.start()
    except OSError as exc:
        logger.error("Could not start LAN WebSocket server on port %d: %s", lan_port, exc)
        logger.error("Close any existing Air Key server instance or pass --lan-port <port>.")
        return

    bt_server = BluetoothInputServer(channel, dispatcher, port=bt_channel, on_status=on_status)
    bt_holder["srv"] = bt_server
    bt_ok = bt_server.start()
    bt_mac = detect_bluetooth_mac() if bt_ok else None
    clipboard_watcher.start()

    lan_ip = get_local_lan_ip()
    payload = build_pairing_payload(
        credentials=credentials,
        lan_ip=lan_ip,
        lan_port=bound_lan_port,
        bt_addr=bt_mac,
        bt_channel=bt_server.bound_channel or bt_channel,
        bt_uuid=SPP_UUID,
    )
    payload_json = serialize_pairing_payload(payload)
    saved_qr = save_qr_png(payload_json, qr_path)
    saved_html = save_pairing_html(payload_json, payload, saved_qr, html_path)

    print("\n" + "=" * 64)
    print("  AIR KEY — ENCRYPTED LAPTOP COMPANION SERVER")
    print("=" * 64)
    print(f"  Session ID : {credentials.session_id}")
    print(f"  Encryption : AES-256-GCM (thread-safe + replay protected)")
    print(f"  LAN (WS)   : ws://{lan_ip}:{bound_lan_port}")
    if bt_ok:
        print(f"  Bluetooth  : RFCOMM channel {bt_server.bound_channel} (MAC: {bt_mac or 'auto'})")
    else:
        print("  Bluetooth  : Unavailable on this host (LAN active)")
    print(f"  QR Image   : {saved_qr}")
    print(f"  QR Page    : {saved_html}")
    print("-" * 64)
    print("Scan this QR code in Air Key (Connect tab):\n")
    print(render_qr_terminal(payload_json))
    print("\n" + "=" * 64)
    print("Press Ctrl+C to stop the server.\n", flush=True)

    if open_browser:
        try:
            webbrowser.open(saved_html.as_uri())
        except Exception:
            pass

    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    try:
        # Poll periodically so Ctrl+C interrupts cleanly on Windows
        while not stop_event.is_set():
            await asyncio.sleep(0.5)
    except (KeyboardInterrupt, asyncio.CancelledError):
        pass
    finally:
        clipboard_watcher.stop()
        dispatcher.release_all()
        bt_server.stop()
        await lan_server.stop()
        logger.info("Server stopped.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Air Key Laptop Companion Server")
    parser.add_argument("--lan-port", type=int, default=8765, help="WebSocket LAN port (default: 8765)")
    parser.add_argument("--bt-channel", type=int, default=4, help="Bluetooth RFCOMM channel (default: 4)")
    parser.add_argument(
        "--qr-out",
        type=Path,
        default=Path(__file__).resolve().parent / "pairing_qr.png",
        help="Path to save pairing QR PNG",
    )
    parser.add_argument(
        "--html-out",
        type=Path,
        default=Path(__file__).resolve().parent / "pairing_qr.html",
        help="Path to save pairing QR HTML page",
    )
    parser.add_argument(
        "--no-open",
        action="store_true",
        help="Do not automatically open the pairing QR HTML page in a browser",
    )
    args = parser.parse_args()

    try:
        asyncio.run(
            run_server(
                lan_port=args.lan_port,
                bt_channel=args.bt_channel,
                qr_path=args.qr_out,
                html_path=args.html_out,
                open_browser=not args.no_open,
            )
        )
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
