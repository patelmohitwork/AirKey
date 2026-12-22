"""Bluetooth RFCOMM (SPP) server for encrypted mobile keyboard & mouse input."""

from __future__ import annotations

import logging
import socket
import subprocess
import threading
import time
from typing import Callable

from server.crypto_utils import CryptoError, EncryptedChannel
from server.input_controller import InputDispatcher

logger = logging.getLogger(__name__)

SPP_UUID = "00001101-0000-1000-8000-00805F9B34FB"


def detect_bluetooth_mac() -> str | None:
    """Best-effort detection of the local Windows/Linux Bluetooth adapter MAC address."""
    try:
        kwargs: dict = {
            "text": True,
            "timeout": 3,
            "stderr": subprocess.DEVNULL,
        }
        if hasattr(subprocess, "CREATE_NO_WINDOW"):
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        output = subprocess.check_output(
            [
                "powershell",
                "-NoProfile",
                "-Command",
                "(Get-NetAdapter | Where-Object { $_.InterfaceDescription -match 'Bluetooth' -and $_.MacAddress } | Select-Object -First 1).MacAddress",
            ],
            **kwargs,
        ).strip()
        if output:
            return output.replace("-", ":").upper()
    except Exception:
        pass
    return None


class BluetoothInputServer:
    """Threaded RFCOMM socket server accepting newline-delimited encrypted JSON packets."""

    def __init__(
        self,
        channel: EncryptedChannel,
        dispatcher: InputDispatcher,
        port: int = 4,
        on_status: Callable[[str], None] | None = None,
        on_heartbeat: Callable[[str], None] | None = None,
        heartbeat_timeout: float = 8.0,
    ) -> None:
        self.channel = channel
        self.dispatcher = dispatcher
        self.port = port
        self.on_status = on_status
        self.on_heartbeat = on_heartbeat
        self.heartbeat_timeout = heartbeat_timeout
        self._sock: socket.socket | None = None
        self._running = False
        self._accept_thread: threading.Thread | None = None
        self._token_lock = threading.Lock()
        self._active_tokens: dict[str, int] = {}
        self._client_socks: dict[str, tuple[int, socket.socket]] = {}
        self._next_token = 0
        self.available = False
        self.bound_channel: int | None = None

    def has_clients(self) -> bool:
        with self._token_lock:
            return bool(self._client_socks)

    def broadcast_event(self, payload: dict) -> None:
        """Encrypt and send a server-initiated event to all connected Bluetooth clients."""
        with self._token_lock:
            socks = [sock for _, sock in self._client_socks.values()]
        for sock in socks:
            try:
                line = self.channel.encrypt_event(payload) + "\n"
                sock.sendall(line.encode("utf-8"))
            except OSError:
                pass

    def start(self) -> bool:
        """Bind and start the RFCOMM server. Returns False if Bluetooth is unavailable."""
        if not hasattr(socket, "AF_BLUETOOTH") or not hasattr(socket, "BTPROTO_RFCOMM"):
            logger.warning("Python socket.AF_BLUETOOTH / BTPROTO_RFCOMM not supported on this platform")
            return False

        try:
            sock = socket.socket(socket.AF_BLUETOOTH, socket.SOCK_STREAM, socket.BTPROTO_RFCOMM)
            # Bind to any local Bluetooth adapter on the specified RFCOMM channel (or dynamic if 0)
            sock.bind(("00:00:00:00:00:00", self.port))
            sock.listen(4)
            sock.settimeout(1.0)
            self._sock = sock
            self.bound_channel = sock.getsockname()[1]
            self._running = True
            self.available = True
            self._accept_thread = threading.Thread(target=self._accept_loop, daemon=True)
            self._accept_thread.start()
            logger.info("Bluetooth RFCOMM server listening on channel %s", self.bound_channel)
            return True
        except OSError as exc:
            logger.warning("Bluetooth RFCOMM server unavailable: %s", exc)
            if self._sock is not None:
                try:
                    self._sock.close()
                except OSError:
                    pass
                self._sock = None
            self.available = False
            return False

    def stop(self) -> None:
        """Stop the Bluetooth RFCOMM server."""
        self._running = False
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None

    def _accept_loop(self) -> None:
        assert self._sock is not None
        while self._running:
            try:
                client_sock, addr = self._sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            t = threading.Thread(target=self._handle_client, args=(client_sock, addr), daemon=True)
            t.start()

    def _handle_client(self, client_sock: socket.socket, addr: tuple) -> None:
        peer_id = f"bt:{addr[0]}"
        with self._token_lock:
            self._next_token += 1
            token = self._next_token
            self._active_tokens[peer_id] = token
            self._client_socks[peer_id] = (token, client_sock)
        self.channel.reset_peer(peer_id)
        logger.info("Bluetooth client connected: %s", peer_id)
        if self.on_status:
            self.on_status(f"Bluetooth connected ({peer_id})")

        buffer = ""
        last_seen = time.monotonic()
        try:
            with client_sock:
                client_sock.settimeout(1.0)
                while self._running:
                    try:
                        chunk = client_sock.recv(4096)
                    except socket.timeout:
                        if time.monotonic() - last_seen >= self.heartbeat_timeout:
                            logger.warning(
                                "Bluetooth heartbeat timeout from %s (no packet for %.1fs)",
                                peer_id,
                                self.heartbeat_timeout,
                            )
                            if self.on_status:
                                self.on_status(f"Bluetooth heartbeat timeout ({peer_id})")
                            break
                        continue
                    if not chunk:
                        break
                    buffer += chunk.decode("utf-8", errors="replace")
                    while "\n" in buffer:
                        line, buffer = buffer.split("\n", 1)
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            event = self.channel.decrypt_packet(line, peer_id=peer_id)
                            last_seen = time.monotonic()
                            if self.on_heartbeat:
                                self.on_heartbeat(peer_id)
                            response = self.dispatcher.dispatch(event, transport="bt")
                            if response is not None:
                                reply_line = self.channel.encrypt_event(response) + "\n"
                                client_sock.sendall(reply_line.encode("utf-8"))
                        except CryptoError as exc:
                            logger.warning("BT crypto error from %s: %s", peer_id, exc)
                        except Exception as exc:
                            logger.exception("BT dispatch error from %s: %s", peer_id, exc)
        except OSError:
            pass
        finally:
            with self._token_lock:
                is_current = self._active_tokens.get(peer_id) == token
                if is_current:
                    self._active_tokens.pop(peer_id, None)
                    self._client_socks.pop(peer_id, None)
            if is_current:
                self.channel.reset_peer(peer_id)
                self.dispatcher.release_all()
                logger.info("Bluetooth client disconnected: %s", peer_id)
                if self.on_status:
                    self.on_status(f"Bluetooth disconnected ({peer_id})")
