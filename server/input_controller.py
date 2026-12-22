"""OS-level keyboard and mouse input injection using pynput with sub-pixel precision."""

from __future__ import annotations

import logging
import threading
from typing import Any, Callable, Protocol

from pynput.keyboard import Controller as KeyboardController, Key
from pynput.mouse import Button, Controller as MouseController

from server.win_clipboard import get_clipboard_text, set_clipboard_text

logger = logging.getLogger(__name__)

SPECIAL_KEYS: dict[str, Key] = {
    "esc": Key.esc,
    "escape": Key.esc,
    "tab": Key.tab,
    "caps_lock": Key.caps_lock,
    "capslock": Key.caps_lock,
    "shift": Key.shift,
    "shift_l": Key.shift_l,
    "shift_r": Key.shift_r,
    "ctrl": Key.ctrl,
    "ctrl_l": Key.ctrl_l,
    "ctrl_r": Key.ctrl_r,
    "alt": Key.alt,
    "alt_l": Key.alt_l,
    "alt_r": Key.alt_r,
    "alt_gr": Key.alt_gr,
    "win": Key.cmd,
    "cmd": Key.cmd,
    "super": Key.cmd,
    "meta": Key.cmd,
    "space": Key.space,
    "enter": Key.enter,
    "return": Key.enter,
    "backspace": Key.backspace,
    "delete": Key.delete,
    "del": Key.delete,
    "insert": Key.insert,
    "ins": Key.insert,
    "home": Key.home,
    "end": Key.end,
    "page_up": Key.page_up,
    "pgup": Key.page_up,
    "page_down": Key.page_down,
    "pgdn": Key.page_down,
    "up": Key.up,
    "down": Key.down,
    "left": Key.left,
    "right": Key.right,
    "print_screen": Key.print_screen,
    "prtsc": Key.print_screen,
    "scroll_lock": Key.scroll_lock,
    "pause": Key.pause,
    "menu": Key.menu,
    "num_lock": Key.num_lock,
    "f1": Key.f1,
    "f2": Key.f2,
    "f3": Key.f3,
    "f4": Key.f4,
    "f5": Key.f5,
    "f6": Key.f6,
    "f7": Key.f7,
    "f8": Key.f8,
    "f9": Key.f9,
    "f10": Key.f10,
    "f11": Key.f11,
    "f12": Key.f12,
}

MOUSE_BUTTONS: dict[str, Button] = {
    "left": Button.left,
    "right": Button.right,
    "middle": Button.middle,
}


class InputBackend(Protocol):
    """Protocol for input backends (real OS controller or test mock)."""

    def key_down(self, key: str) -> None: ...
    def key_up(self, key: str) -> None: ...
    def key_press(self, key: str) -> None: ...
    def type_text(self, text: str) -> None: ...
    def mouse_move(self, dx: float, dy: float) -> None: ...
    def mouse_down(self, button: str) -> None: ...
    def mouse_up(self, button: str) -> None: ...
    def mouse_click(self, button: str, count: int = 1) -> None: ...
    def mouse_scroll(self, dx: float, dy: float) -> None: ...


def resolve_key(key_name: str) -> Key | str:
    """Resolve a protocol key name into a pynput Key or single character."""
    normalized = key_name.strip().lower()
    if normalized in SPECIAL_KEYS:
        return SPECIAL_KEYS[normalized]
    if len(key_name) == 1:
        return key_name
    raise ValueError(f"Unknown key: {key_name!r}")


class PynputInputBackend:
    """Real OS-level keyboard & mouse controller powered by pynput."""

    def __init__(self) -> None:
        self._kb = KeyboardController()
        self._mouse = MouseController()

    def key_down(self, key: str) -> None:
        self._kb.press(resolve_key(key))

    def key_up(self, key: str) -> None:
        self._kb.release(resolve_key(key))

    def key_press(self, key: str) -> None:
        resolved = resolve_key(key)
        self._kb.press(resolved)
        self._kb.release(resolved)

    def type_text(self, text: str) -> None:
        # Handle newlines and tabs explicitly for reliable typing across Windows apps
        segments = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        for i, line in enumerate(segments):
            tab_parts = line.split("\t")
            for j, part in enumerate(tab_parts):
                if part:
                    self._kb.type(part)
                if j < len(tab_parts) - 1:
                    self._kb.press(Key.tab)
                    self._kb.release(Key.tab)
            if i < len(segments) - 1:
                self._kb.press(Key.enter)
                self._kb.release(Key.enter)

    def mouse_move(self, dx: float, dy: float) -> None:
        self._mouse.move(int(dx), int(dy))

    def mouse_down(self, button: str) -> None:
        btn = MOUSE_BUTTONS.get(button.lower())
        if btn is None:
            raise ValueError(f"Unknown mouse button: {button!r}")
        self._mouse.press(btn)

    def mouse_up(self, button: str) -> None:
        btn = MOUSE_BUTTONS.get(button.lower())
        if btn is None:
            raise ValueError(f"Unknown mouse button: {button!r}")
        self._mouse.release(btn)

    def mouse_click(self, button: str, count: int = 1) -> None:
        btn = MOUSE_BUTTONS.get(button.lower())
        if btn is None:
            raise ValueError(f"Unknown mouse button: {button!r}")
        self._mouse.click(btn, max(1, min(count, 3)))

    def mouse_scroll(self, dx: float, dy: float) -> None:
        self._mouse.scroll(int(dx), int(dy))


class InputDispatcher:
    """Thread-safe validator/dispatcher with sub-pixel accumulation and stuck-input release."""

    def __init__(
        self,
        backend: InputBackend | None = None,
        clipboard_getter: Callable[[], str] | None = None,
        clipboard_setter: Callable[[str], bool] | None = None,
        on_clipboard_written: Callable[[str], None] | None = None,
    ) -> None:
        self.backend: InputBackend = backend or PynputInputBackend()
        self._clipboard_getter = clipboard_getter or get_clipboard_text
        self._clipboard_setter = clipboard_setter or set_clipboard_text
        self._on_clipboard_written = on_clipboard_written
        self._lock = threading.Lock()
        self._move_rem_x = 0.0
        self._move_rem_y = 0.0
        self._scroll_rem_x = 0.0
        self._scroll_rem_y = 0.0
        self._held_keys: set[str] = set()
        self._held_buttons: set[str] = set()

    def release_all(self) -> None:
        """Release any keys or mouse buttons left held when a client disconnects."""
        with self._lock:
            for key in list(self._held_keys):
                try:
                    self.backend.key_up(key)
                except Exception:
                    logger.debug("Failed to release key %s on cleanup", key)
            self._held_keys.clear()

            for button in list(self._held_buttons):
                try:
                    self.backend.mouse_up(button)
                except Exception:
                    logger.debug("Failed to release button %s on cleanup", button)
            self._held_buttons.clear()

            self._move_rem_x = 0.0
            self._move_rem_y = 0.0
            self._scroll_rem_x = 0.0
            self._scroll_rem_y = 0.0

    def dispatch(self, event: dict[str, Any], transport: str = "unknown") -> dict[str, Any] | None:
        """Execute an input event. Returns an optional response dict (e.g., for ping)."""
        event_type = event.get("type")
        if not isinstance(event_type, str):
            raise ValueError("Missing or invalid event 'type'")

        if event_type == "ping":
            return {"type": "pong", "ts": event.get("ts"), "transport": transport}

        if event_type == "clipboard_get":
            return {"type": "clipboard_data", "text": self._clipboard_getter()}

        if event_type == "clipboard_set":
            text = str(event.get("text", ""))
            ok = bool(self._clipboard_setter(text))
            if ok and self._on_clipboard_written is not None:
                self._on_clipboard_written(text)
            return {"type": "clipboard_ack", "ok": ok}

        with self._lock:
            if event_type == "key_down":
                key = str(event["key"])
                self.backend.key_down(key)
                self._held_keys.add(key.lower())
            elif event_type == "key_up":
                key = str(event["key"])
                self.backend.key_up(key)
                self._held_keys.discard(key.lower())
            elif event_type == "key_press":
                self.backend.key_press(str(event["key"]))
            elif event_type == "key_combo":
                keys = event.get("keys")
                if not isinstance(keys, list) or not keys:
                    raise ValueError("key_combo requires non-empty 'keys' list")
                pressed: list[str] = []
                try:
                    for k in keys:
                        ks = str(k)
                        self.backend.key_down(ks)
                        pressed.append(ks)
                finally:
                    for ks in reversed(pressed):
                        try:
                            self.backend.key_up(ks)
                        except Exception:
                            logger.debug("Failed to release combo key %s", ks)
            elif event_type == "text":
                self.backend.type_text(str(event["text"]))
            elif event_type == "mouse_move":
                self._move_rem_x += float(event.get("dx", 0))
                self._move_rem_y += float(event.get("dy", 0))
                ix = int(self._move_rem_x)
                iy = int(self._move_rem_y)
                self._move_rem_x -= ix
                self._move_rem_y -= iy
                if ix != 0 or iy != 0:
                    self.backend.mouse_move(ix, iy)
            elif event_type == "mouse_down":
                button = str(event.get("button", "left")).lower()
                self.backend.mouse_down(button)
                self._held_buttons.add(button)
            elif event_type == "mouse_up":
                button = str(event.get("button", "left")).lower()
                self.backend.mouse_up(button)
                self._held_buttons.discard(button)
            elif event_type == "mouse_click":
                button = str(event.get("button", "left")).lower()
                count = int(event.get("count", 1))
                self.backend.mouse_click(button, count)
            elif event_type == "mouse_scroll":
                self._scroll_rem_x += float(event.get("dx", 0))
                self._scroll_rem_y += float(event.get("dy", 0))
                sx = int(self._scroll_rem_x)
                sy = int(self._scroll_rem_y)
                self._scroll_rem_x -= sx
                self._scroll_rem_y -= sy
                if sx != 0 or sy != 0:
                    self.backend.mouse_scroll(sx, sy)
            else:
                logger.warning("Ignoring unknown event type: %s", event_type)

        return None
