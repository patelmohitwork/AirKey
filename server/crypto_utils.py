"""Authenticated encryption (AES-256-GCM) and replay protection for transport packets."""

from __future__ import annotations

import base64
import json
import os
import secrets
import threading
from dataclasses import dataclass
from typing import Any

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

PROTOCOL_VERSION = 1


class CryptoError(Exception):
    """Raised when packet decryption, authentication, or replay validation fails."""


@dataclass(frozen=True)
class SessionCredentials:
    """Holds session ID and 256-bit AES-GCM key for a pairing session."""

    session_id: str
    key: bytes

    @classmethod
    def generate(cls) -> "SessionCredentials":
        return cls(
            session_id=secrets.token_hex(8),
            key=AESGCM.generate_key(bit_length=256),
        )

    @property
    def key_b64(self) -> str:
        return base64.b64encode(self.key).decode("ascii")

    @classmethod
    def from_b64(cls, session_id: str, key_b64: str) -> "SessionCredentials":
        key = base64.b64decode(key_b64)
        if len(key) != 32:
            raise ValueError("AES-256 key must be 32 bytes")
        return cls(session_id=session_id, key=key)


class EncryptedChannel:
    """Thread-safe AES-256-GCM channel with per-peer monotonic sequence replay protection."""

    def __init__(self, credentials: SessionCredentials) -> None:
        self.credentials = credentials
        self._aesgcm = AESGCM(credentials.key)
        self._lock = threading.Lock()
        self._tx_seq = 0
        self._rx_highest_seq_by_peer: dict[str, int] = {}

    def encrypt_event(self, payload: dict[str, Any]) -> str:
        """Encrypt a dict payload into a JSON packet string."""
        with self._lock:
            self._tx_seq += 1
            seq = self._tx_seq
        iv = os.urandom(12)
        aad = f"{PROTOCOL_VERSION}:{self.credentials.session_id}:{seq}".encode("utf-8")
        plaintext = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        ciphertext = self._aesgcm.encrypt(iv, plaintext, aad)
        packet = {
            "v": PROTOCOL_VERSION,
            "sid": self.credentials.session_id,
            "seq": seq,
            "iv": base64.b64encode(iv).decode("ascii"),
            "ct": base64.b64encode(ciphertext).decode("ascii"),
        }
        return json.dumps(packet, separators=(",", ":"))

    def decrypt_packet(self, raw_packet: str, peer_id: str = "default") -> dict[str, Any]:
        """Decrypt and validate a JSON packet string, enforcing monotonic sequence numbers per peer."""
        try:
            packet = json.loads(raw_packet)
        except json.JSONDecodeError as exc:
            raise CryptoError("Invalid JSON packet") from exc

        if not isinstance(packet, dict):
            raise CryptoError("Packet must be a JSON object")

        if packet.get("v") != PROTOCOL_VERSION:
            raise CryptoError(f"Unsupported protocol version: {packet.get('v')}")

        if packet.get("sid") != self.credentials.session_id:
            raise CryptoError("Session ID mismatch")

        seq = packet.get("seq")
        if not isinstance(seq, int) or isinstance(seq, bool) or seq <= 0:
            raise CryptoError("Invalid sequence number")

        try:
            iv = base64.b64decode(packet["iv"])
            ct = base64.b64decode(packet["ct"])
        except (KeyError, TypeError, ValueError) as exc:
            raise CryptoError("Malformed iv/ct fields") from exc

        if len(iv) != 12:
            raise CryptoError("IV must be 12 bytes")

        with self._lock:
            last_seq = self._rx_highest_seq_by_peer.get(peer_id, 0)
            if seq <= last_seq:
                raise CryptoError(f"Replayed or out-of-order sequence {seq} <= {last_seq}")

        aad = f"{PROTOCOL_VERSION}:{self.credentials.session_id}:{seq}".encode("utf-8")
        try:
            plaintext = self._aesgcm.decrypt(iv, ct, aad)
        except Exception as exc:
            raise CryptoError("AES-GCM authentication failed") from exc

        try:
            data = json.loads(plaintext.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise CryptoError("Decrypted payload is not valid JSON") from exc

        if not isinstance(data, dict):
            raise CryptoError("Decrypted payload must be a JSON object")

        with self._lock:
            if seq <= self._rx_highest_seq_by_peer.get(peer_id, 0):
                raise CryptoError(f"Replayed or out-of-order sequence {seq}")
            self._rx_highest_seq_by_peer[peer_id] = seq
        return data

    def reset_peer(self, peer_id: str) -> None:
        """Reset sequence tracking when a peer disconnects or reconnects."""
        with self._lock:
            self._rx_highest_seq_by_peer.pop(peer_id, None)
