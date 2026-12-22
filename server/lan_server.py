"""LAN WebSocket server for encrypted mobile keyboard & mouse input."""

from __future__ import annotations

import asyncio
import logging
from typing import Callable

import websockets
from websockets.asyncio.server import Server, ServerConnection

from server.crypto_utils import CryptoError, EncryptedChannel
from server.input_controller import InputDispatcher

logger = logging.getLogger(__name__)


class LanInputServer:
    """Async WebSocket server accepting encrypted input packets over LAN."""

    def __init__(
        self,
        channel: EncryptedChannel,
        dispatcher: InputDispatcher,
        host: str = "0.0.0.0",
        port: int = 8765,
        on_status: Callable[[str], None] | None = None,
        on_heartbeat: Callable[[str], None] | None = None,
        heartbeat_timeout: float = 8.0,
    ) -> None:
        self.channel = channel
        self.dispatcher = dispatcher
        self.host = host
        self.port = port
        self.on_status = on_status
        self.on_heartbeat = on_heartbeat
        self.heartbeat_timeout = heartbeat_timeout
        self._server: Server | None = None
        self.active_clients: set[str] = set()
        self._client_sockets: dict[str, ServerConnection] = {}
        self._active_tokens: dict[str, int] = {}
        self._next_token = 0

    def has_clients(self) -> bool:
        return bool(self._client_sockets)

    async def broadcast_event(self, payload: dict) -> None:
        """Encrypt and send a server-initiated event (e.g. auto clipboard sync) to all LAN clients."""
        sockets = list(self._client_sockets.values())
        if not sockets:
            return
        for ws in sockets:
            try:
                await ws.send(self.channel.encrypt_event(payload))
            except Exception:
                pass

    async def start(self) -> int:
        """Start listening for WebSocket connections and return the bound port."""
        self._server = await websockets.serve(self._handle_client, self.host, self.port)
        sockets = self._server.sockets
        if sockets:
            self.port = sockets[0].getsockname()[1]
        logger.info("LAN WebSocket server listening on %s:%d", self.host, self.port)
        return self.port

    async def stop(self) -> None:
        """Shut down the WebSocket server."""
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
            self._server = None

    async def _handle_client(self, websocket: ServerConnection) -> None:
        remote = websocket.remote_address
        peer_id = f"lan:{remote[0]}:{remote[1]}" if remote else f"lan:{id(websocket)}"
        self._next_token += 1
        token = self._next_token
        self._active_tokens[peer_id] = token
        self.channel.reset_peer(peer_id)
        self.active_clients.add(peer_id)
        self._client_sockets[peer_id] = websocket
        logger.info("LAN client connected: %s", peer_id)
        if self.on_status:
            self.on_status(f"LAN connected ({peer_id})")

        try:
            while True:
                try:
                    message = await asyncio.wait_for(websocket.recv(), timeout=self.heartbeat_timeout)
                except asyncio.TimeoutError:
                    logger.warning(
                        "LAN heartbeat timeout from %s (no packet for %.1fs)",
                        peer_id,
                        self.heartbeat_timeout,
                    )
                    if self.on_status:
                        self.on_status(f"LAN heartbeat timeout ({peer_id})")
                    try:
                        await websocket.close(code=1001, reason="Heartbeat timeout")
                    except Exception:
                        pass
                    break

                if not isinstance(message, str):
                    continue
                try:
                    event = self.channel.decrypt_packet(message, peer_id=peer_id)
                    if self.on_heartbeat:
                        self.on_heartbeat(peer_id)
                    response = self.dispatcher.dispatch(event, transport="lan")
                    if response is not None:
                        await websocket.send(self.channel.encrypt_event(response))
                except CryptoError as exc:
                    logger.warning("LAN crypto error from %s: %s", peer_id, exc)
                except Exception as exc:
                    logger.exception("LAN dispatch error from %s: %s", peer_id, exc)
        except websockets.ConnectionClosed:
            pass
        finally:
            if self._active_tokens.get(peer_id) == token:
                self._active_tokens.pop(peer_id, None)
                self._client_sockets.pop(peer_id, None)
                self.active_clients.discard(peer_id)
                self.channel.reset_peer(peer_id)
                self.dispatcher.release_all()
                logger.info("LAN client disconnected: %s", peer_id)
                if self.on_status:
                    self.on_status(f"LAN disconnected ({peer_id})")
