"""Zero-dependency Windows clipboard helpers & change watcher (CF_UNICODETEXT via ctypes)."""

from __future__ import annotations

import ctypes
import logging
import sys
import threading
import time
from ctypes import wintypes
from typing import Callable

logger = logging.getLogger(__name__)

CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002
MAX_CLIPBOARD_SYNC_CHARS = 100_000

if sys.platform == "win32":
    _user32 = ctypes.WinDLL("user32", use_last_error=True)
    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    _user32.OpenClipboard.argtypes = [wintypes.HWND]
    _user32.OpenClipboard.restype = wintypes.BOOL
    _user32.CloseClipboard.argtypes = []
    _user32.CloseClipboard.restype = wintypes.BOOL
    _user32.EmptyClipboard.argtypes = []
    _user32.EmptyClipboard.restype = wintypes.BOOL
    _user32.GetClipboardData.argtypes = [wintypes.UINT]
    _user32.GetClipboardData.restype = wintypes.HANDLE
    _user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
    _user32.SetClipboardData.restype = wintypes.HANDLE
    _user32.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
    _user32.IsClipboardFormatAvailable.restype = wintypes.BOOL
    _user32.GetClipboardSequenceNumber.argtypes = []
    _user32.GetClipboardSequenceNumber.restype = wintypes.DWORD

    _kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    _kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
    _kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    _kernel32.GlobalLock.restype = ctypes.c_void_p
    _kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    _kernel32.GlobalUnlock.restype = wintypes.BOOL
    _kernel32.GlobalFree.argtypes = [wintypes.HGLOBAL]
    _kernel32.GlobalFree.restype = wintypes.HGLOBAL


def get_clipboard_sequence() -> int:
    """Return the Windows clipboard sequence counter (cheap, lock-free change check)."""
    if sys.platform != "win32":
        return 0
    try:
        return int(_user32.GetClipboardSequenceNumber())
    except Exception:
        return 0


def _open_clipboard_with_retry(attempts: int = 5, delay: float = 0.02) -> bool:
    for _ in range(attempts):
        if _user32.OpenClipboard(None):
            return True
        time.sleep(delay)
    return False


def get_clipboard_text() -> str:
    """Read Unicode text from the Windows clipboard, or empty string if unavailable."""
    if sys.platform != "win32":
        return ""
    if not _user32.IsClipboardFormatAvailable(CF_UNICODETEXT):
        return ""
    if not _open_clipboard_with_retry():
        logger.warning("Could not open clipboard for reading")
        return ""
    try:
        handle = _user32.GetClipboardData(CF_UNICODETEXT)
        if not handle:
            return ""
        ptr = _kernel32.GlobalLock(handle)
        if not ptr:
            return ""
        try:
            return ctypes.wstring_at(ptr)
        finally:
            _kernel32.GlobalUnlock(handle)
    except Exception:
        logger.debug("Clipboard read failed", exc_info=True)
        return ""
    finally:
        _user32.CloseClipboard()


def set_clipboard_text(text: str) -> bool:
    """Write Unicode text to the Windows clipboard."""
    if sys.platform != "win32":
        return False
    encoded = text.encode("utf-16-le") + b"\x00\x00"
    if not _open_clipboard_with_retry():
        logger.warning("Could not open clipboard for writing")
        return False
    try:
        if not _user32.EmptyClipboard():
            return False
        h_mem = _kernel32.GlobalAlloc(GMEM_MOVEABLE, len(encoded))
        if not h_mem:
            return False
        ptr = _kernel32.GlobalLock(h_mem)
        if not ptr:
            _kernel32.GlobalFree(h_mem)
            return False
        try:
            ctypes.memmove(ptr, encoded, len(encoded))
        finally:
            _kernel32.GlobalUnlock(h_mem)
        if not _user32.SetClipboardData(CF_UNICODETEXT, h_mem):
            _kernel32.GlobalFree(h_mem)
            return False
        return True
    except Exception:
        logger.debug("Clipboard write failed", exc_info=True)
        return False
    finally:
        _user32.CloseClipboard()


class ClipboardWatcher:
    """Low-overhead daemon watcher pushing local clipboard text changes with echo suppression."""

    def __init__(
        self,
        has_clients: Callable[[], bool],
        on_change: Callable[[str], None],
        poll_interval: float = 0.45,
        seq_fn: Callable[[], int] = get_clipboard_sequence,
        read_fn: Callable[[], str] = get_clipboard_text,
    ) -> None:
        self._has_clients = has_clients
        self._on_change = on_change
        self._poll_interval = poll_interval
        self._seq_fn = seq_fn
        self._read_fn = read_fn
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_seq = 0
        self._last_text = ""

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._stop_event.clear()
        with self._lock:
            self._last_seq = self._seq_fn()
            self._last_text = ""
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        self._thread = None

    def mark_remote_text(self, text: str) -> None:
        """Record text received from the phone so we do not echo it back."""
        with self._lock:
            self._last_text = text
            self._last_seq = self._seq_fn()

    def poll_once(self) -> str | None:
        """Check once for a local clipboard change. Returns pushed text or None."""
        seq = self._seq_fn()
        with self._lock:
            if seq == self._last_seq:
                return None
            self._last_seq = seq

        if not self._has_clients():
            return None

        text = self._read_fn()
        if not text or len(text) > MAX_CLIPBOARD_SYNC_CHARS:
            return None

        with self._lock:
            if text == self._last_text:
                return None
            self._last_text = text

        self._on_change(text)
        return text

    def _run(self) -> None:
        while not self._stop_event.wait(self._poll_interval):
            try:
                self.poll_once()
            except Exception:
                logger.debug("Clipboard watcher poll error", exc_info=True)
