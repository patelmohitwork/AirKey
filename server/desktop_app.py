"""Air Key — Native Windows Desktop Companion App (Tkinter + PyInstaller)."""

from __future__ import annotations

import argparse
import asyncio
import ctypes
import logging
import os
import queue
import subprocess
import sys
import tempfile
import threading
import time
import tkinter as tk
import webbrowser
from pathlib import Path
from typing import Any

import qrcode
from PIL import Image, ImageTk
from qrcode.constants import ERROR_CORRECT_L

from server.bt_server import SPP_UUID, BluetoothInputServer, detect_bluetooth_mac
from server.crypto_utils import EncryptedChannel, SessionCredentials
from server.input_controller import InputDispatcher
from server.lan_server import LanInputServer
from server.win_clipboard import ClipboardWatcher
from server.qr_generator import (
    build_pairing_payload,
    get_local_lan_ip,
    save_pairing_html,
    save_qr_png,
    serialize_pairing_payload,
)

# Color tokens matching Air Key mobile UI (Stitch theme)
GROUND = "#141414"
SURFACE = "#1C1B1B"
RAISED = "#262525"
OUTLINE = "#3A3939"
TEXT = "#F3F0EF"
MUTED = "#ADABAA"
PRIMARY = "#CEEB62"
ON_PRIMARY = "#06131A"
SUCCESS_BG = "#0F291E"
SUCCESS_FG = "#6EE7B7"
WARN_FG = "#FBBF24"
ERROR_BG = "#2E1312"
ERROR_FG = "#FF5449"

LOG_FILE = Path(tempfile.gettempdir()) / "air_key.log"
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[logging.FileHandler(LOG_FILE, encoding="utf-8")],
    force=True,
)
logger = logging.getLogger("airkey.desktop")


def is_admin() -> bool:
    """Return True if the current process is running with Administrator privileges on Windows."""
    if sys.platform != "win32":
        return True
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def relaunch_as_admin(extra_args: list[str] | None = None) -> bool:
    """Prompt Windows UAC to relaunch the current script/exe elevated. Returns True if launched."""
    if sys.platform != "win32":
        return False
    if getattr(sys, "frozen", False):
        executable = sys.executable
        args = sys.argv[1:] if extra_args is None else extra_args
    else:
        executable = sys.executable
        args = ["-m", "server.desktop_app", *(sys.argv[1:] if extra_args is None else extra_args)]
    params = subprocess.list2cmdline(args)
    try:
        ret = ctypes.windll.shell32.ShellExecuteW(None, "runas", executable, params, os.getcwd(), 1)
        return ret > 32
    except Exception:
        logger.warning("Failed to request Administrator elevation", exc_info=True)
        return False


AUTOSTART_TASK_NAME = "Air Key"


def _subprocess_no_window_kwargs() -> dict[str, Any]:
    kwargs: dict[str, Any] = {"text": True, "capture_output": True, "timeout": 5}
    if hasattr(subprocess, "CREATE_NO_WINDOW"):
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    return kwargs


def is_autostart_enabled() -> bool:
    """Return True if the elevated Windows logon scheduled task exists."""
    if sys.platform != "win32":
        return False
    try:
        res = subprocess.run(
            ["schtasks", "/Query", "/TN", AUTOSTART_TASK_NAME],
            **_subprocess_no_window_kwargs(),
        )
        return res.returncode == 0
    except Exception:
        return False


def set_autostart_enabled(enabled: bool) -> tuple[bool, str]:
    """Create or remove an elevated Task Scheduler logon entry for AirKey.exe."""
    if sys.platform != "win32":
        return False, "Auto-start is only supported on Windows."
    try:
        if enabled:
            if not getattr(sys, "frozen", False):
                return False, "Auto-start toggle is configured for the packaged AirKey.exe."
            cmd = [
                "schtasks",
                "/Create",
                "/TN",
                AUTOSTART_TASK_NAME,
                "/TR",
                f'"{sys.executable}"',
                "/SC",
                "ONLOGON",
                "/RL",
                "HIGHEST",
                "/F",
            ]
        else:
            cmd = ["schtasks", "/Delete", "/TN", AUTOSTART_TASK_NAME, "/F"]
        res = subprocess.run(cmd, **_subprocess_no_window_kwargs())
        if res.returncode == 0:
            return True, (
                "Auto-start enabled (launches as Admin on Windows sign-in)."
                if enabled
                else "Auto-start disabled."
            )
        detail = (res.stderr or res.stdout or "").strip() or f"Exit code {res.returncode}"
        return False, f"Could not update auto-start task: {detail}"
    except Exception as exc:
        return False, f"Auto-start error: {exc}"


def resource_path(relative: str) -> Path:
    """Resolve bundled asset paths for both source runs and PyInstaller frozen .exe."""
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
    return base / relative


def app_data_dir() -> Path:
    """Writable directory for generated pairing QR image/HTML next to the app or temp."""
    if getattr(sys, "frozen", False):
        target = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "AirKey"
    else:
        target = Path(__file__).resolve().parent
    target.mkdir(parents=True, exist_ok=True)
    return target


class ServerController:
    """Runs LAN WebSocket + Bluetooth RFCOMM servers in background threads."""

    def __init__(
        self,
        lan_port: int,
        bt_channel: int,
        on_status: Any,
        on_heartbeat: Any,
        on_started: Any,
        on_error: Any,
    ) -> None:
        self.lan_port = lan_port
        self.bt_channel = bt_channel
        self.on_status = on_status
        self.on_heartbeat = on_heartbeat
        self.on_started = on_started
        self.on_error = on_error

        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._stop_event: asyncio.Event | None = None
        self._stop_flag = threading.Event()
        self._lan_server: LanInputServer | None = None
        self._bt_server: BluetoothInputServer | None = None
        self._dispatcher: InputDispatcher | None = None
        self.running = False

    def start(self) -> None:
        if self.running:
            return
        self._stop_flag.clear()
        self.running = True
        self._thread = threading.Thread(target=self._run_thread, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_flag.set()
        if not self.running and (self._thread is None or not self._thread.is_alive()):
            return
        self.running = False
        if self._dispatcher is not None:
            self._dispatcher.release_all()
        if self._bt_server is not None:
            self._bt_server.stop()
        if self._loop is not None and self._stop_event is not None:
            try:
                self._loop.call_soon_threadsafe(self._stop_event.set)
            except RuntimeError:
                pass
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=3.0)
        self._thread = None
        self._loop = None
        self._stop_event = None
        self._lan_server = None
        self._bt_server = None

    def _run_thread(self) -> None:
        try:
            asyncio.run(self._serve())
        except Exception as exc:
            logger.exception("Server loop error")
            self.running = False
            self.on_error(str(exc))

    async def _serve(self) -> None:
        self._loop = asyncio.get_running_loop()
        self._stop_event = asyncio.Event()
        if self._stop_flag.is_set():
            self.running = False
            return

        logger.info("Starting Air Key desktop server (LAN port %d, BT ch %d)", self.lan_port, self.bt_channel)

        credentials = SessionCredentials.generate()
        channel = EncryptedChannel(credentials)
        loop = self._loop

        def on_local_clipboard_change(text: str) -> None:
            packet = {"type": "clipboard_data", "text": text, "auto": True}
            if self._bt_server is not None:
                self._bt_server.broadcast_event(packet)
            if self._lan_server is not None and self._lan_server.has_clients():
                asyncio.run_coroutine_threadsafe(self._lan_server.broadcast_event(packet), loop)
            self.on_status(f"Clipboard synced to phone ({len(text)} chars)")

        clipboard_watcher = ClipboardWatcher(
            has_clients=lambda: (
                (self._lan_server is not None and self._lan_server.has_clients())
                or (self._bt_server is not None and self._bt_server.has_clients())
            ),
            on_change=on_local_clipboard_change,
        )
        dispatcher = InputDispatcher(on_clipboard_written=clipboard_watcher.mark_remote_text)
        self._dispatcher = dispatcher

        def status_cb(msg: str) -> None:
            self.on_status(msg)

        lan_server = LanInputServer(
            channel,
            dispatcher,
            port=self.lan_port,
            on_status=status_cb,
            on_heartbeat=lambda peer: self.on_heartbeat("LAN"),
        )
        try:
            bound_lan_port = await lan_server.start()
        except OSError as exc:
            logger.warning("LAN server failed on port %d: %s", self.lan_port, exc)
            self.running = False
            self.on_error(f"Port {self.lan_port} unavailable: {exc}")
            return
        self._lan_server = lan_server

        if self._stop_flag.is_set():
            dispatcher.release_all()
            await lan_server.stop()
            self.running = False
            return

        bt_server = BluetoothInputServer(
            channel,
            dispatcher,
            port=self.bt_channel,
            on_status=status_cb,
            on_heartbeat=lambda peer: self.on_heartbeat("BT"),
        )
        bt_ok = bt_server.start()
        self._bt_server = bt_server
        clipboard_watcher.start()
        bt_mac = detect_bluetooth_mac() if bt_ok and not self._stop_flag.is_set() else None

        if self._stop_flag.is_set():
            clipboard_watcher.stop()
            dispatcher.release_all()
            bt_server.stop()
            await lan_server.stop()
            self.running = False
            return

        lan_ip = get_local_lan_ip()
        payload = build_pairing_payload(
            credentials=credentials,
            lan_ip=lan_ip,
            lan_port=bound_lan_port,
            bt_addr=bt_mac,
            bt_channel=bt_server.bound_channel or self.bt_channel,
            bt_uuid=SPP_UUID,
        )
        payload_json = serialize_pairing_payload(payload)

        data_dir = app_data_dir()
        qr_path = save_qr_png(payload_json, data_dir / "pairing_qr.png")
        html_path = save_pairing_html(payload_json, payload, qr_path, data_dir / "pairing_qr.html")

        self.on_started(
            {
                "credentials": credentials,
                "payload": payload,
                "payload_json": payload_json,
                "lan_ip": lan_ip,
                "lan_port": bound_lan_port,
                "bt_ok": bt_ok,
                "bt_mac": bt_mac,
                "bt_channel": bt_server.bound_channel or self.bt_channel,
                "qr_path": qr_path,
                "html_path": html_path,
            }
        )

        try:
            await self._stop_event.wait()
        finally:
            clipboard_watcher.stop()
            dispatcher.release_all()
            bt_server.stop()
            await lan_server.stop()
            self.running = False


class AirKeyDesktopApp:
    """Dark Air Key-themed desktop window displaying pairing QR, telemetry, and controls."""

    def __init__(self, lan_port: int = 8765, bt_channel: int = 4) -> None:
        self.lan_port = lan_port
        self.bt_channel = bt_channel
        self._payload_json = ""
        self._html_path: Path | None = None
        self._qr_photo: ImageTk.PhotoImage | None = None
        self._logo_photo: ImageTk.PhotoImage | None = None
        self._win_icon_photo: ImageTk.PhotoImage | None = None
        self._server_running = False
        self._closing = False
        self._client_connected = False
        self._last_heartbeat_at: float | None = None
        self._last_heartbeat_transport = ""
        self._ui_queue: queue.Queue[tuple[str, Any]] = queue.Queue()

        # Ensure Windows taskbar groups this window under our custom icon
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
                "work.mohitpatel.airkey.desktop"
            )
        except Exception:
            pass

        self.root = tk.Tk()
        self.root.title("Air Key")
        self.root.configure(bg=GROUND)
        self.root.resizable(False, False)
        self.root.protocol("WM_DELETE_WINDOW", self._on_close)

        self._apply_window_icon()
        self._build_ui()

        # Size window dynamically so no buttons or labels are ever clipped across Windows DPI settings
        self._fit_window()
        self.root.after(100, self._reapply_ico_on_windows)

        self.controller = ServerController(
            lan_port=self.lan_port,
            bt_channel=self.bt_channel,
            on_status=lambda msg: self._ui_queue.put(("status", msg)),
            on_heartbeat=lambda transport: self._ui_queue.put(("heartbeat", transport)),
            on_started=lambda info: self._ui_queue.put(("started", info)),
            on_error=lambda err: self._ui_queue.put(("error", err)),
        )
        self.root.after(50, self._poll_ui_queue)
        self.root.after(1000, self._refresh_heartbeat_ui)
        self.controller.start()

    def _poll_ui_queue(self) -> None:
        if self._closing:
            return
        while True:
            try:
                kind, payload = self._ui_queue.get_nowait()
            except queue.Empty:
                break
            if kind == "status":
                self._handle_status(payload)
            elif kind == "heartbeat":
                self._handle_heartbeat(payload)
            elif kind == "started":
                self._handle_started(payload)
            elif kind == "error":
                self._handle_error(payload)
        if not self._closing:
            self.root.after(50, self._poll_ui_queue)

    def _handle_heartbeat(self, transport: str) -> None:
        self._client_connected = True
        self._last_heartbeat_at = time.monotonic()
        self._last_heartbeat_transport = transport
        self.val_hb.config(text=f"ALIVE ({transport} • 0s ago)", fg=SUCCESS_FG)

    def _refresh_heartbeat_ui(self) -> None:
        if self._closing:
            return
        if self._client_connected and self._last_heartbeat_at is not None:
            age = int(time.monotonic() - self._last_heartbeat_at)
            if age >= 8:
                self.val_hb.config(text=f"TIMEOUT ({age}s)", fg=ERROR_FG)
            elif age >= 5:
                self.val_hb.config(text=f"STALE ({self._last_heartbeat_transport} • {age}s ago)", fg=WARN_FG)
            else:
                self.val_hb.config(text=f"ALIVE ({self._last_heartbeat_transport} • {age}s ago)", fg=SUCCESS_FG)
        self.root.after(1000, self._refresh_heartbeat_ui)

    def _fit_window(self) -> None:
        self.root.update_idletasks()
        win_w = max(480, self.root.winfo_reqwidth())
        win_h = self.root.winfo_reqheight()
        screen_w = self.root.winfo_screenwidth()
        screen_h = self.root.winfo_screenheight()
        pos_x = max(0, (screen_w - win_w) // 2)
        pos_y = max(0, (screen_h - win_h) // 2 - 20)
        self.root.geometry(f"{win_w}x{win_h}+{pos_x}+{pos_y}")

    def _apply_window_icon(self) -> None:
        ico_path = resource_path("server/assets/airkey.ico")
        png_path = resource_path("server/assets/logo.png")
        applied_ico = False
        try:
            if ico_path.exists():
                self.root.iconbitmap(str(ico_path))
                self.root.iconbitmap(default=str(ico_path))
                applied_ico = True
        except Exception:
            logger.warning("Could not apply .ico window icon from %s", ico_path, exc_info=True)
        try:
            if png_path.exists():
                raw_img = Image.open(png_path).convert("RGBA")
                self._logo_photo = ImageTk.PhotoImage(raw_img.resize((42, 42), Image.Resampling.LANCZOS))
                if not applied_ico:
                    self._win_icon_photo = ImageTk.PhotoImage(raw_img.resize((64, 64), Image.Resampling.LANCZOS))
                    self.root.iconphoto(True, self._win_icon_photo)
        except Exception:
            logger.warning("Could not load logo.png from %s", png_path, exc_info=True)

    def _reapply_ico_on_windows(self) -> None:
        ico_path = resource_path("server/assets/airkey.ico")
        if ico_path.exists():
            try:
                self.root.wm_iconbitmap(str(ico_path))
            except Exception:
                pass

    def _build_ui(self) -> None:
        outer = tk.Frame(self.root, bg=GROUND, padx=18, pady=14)
        outer.pack(fill=tk.BOTH, expand=True)

        # Header Bar
        header = tk.Frame(outer, bg=SURFACE, highlightthickness=1, highlightbackground=OUTLINE, padx=14, pady=10)
        header.pack(fill=tk.X)

        brand = tk.Frame(header, bg=SURFACE)
        brand.pack(side=tk.LEFT)
        if self._logo_photo is not None:
            tk.Label(brand, image=self._logo_photo, bg=SURFACE, bd=0).pack(side=tk.LEFT, padx=(0, 10))

        title_col = tk.Frame(brand, bg=SURFACE)
        title_col.pack(side=tk.LEFT)
        tk.Label(
            title_col,
            text="AIR KEY",
            bg=SURFACE,
            fg=TEXT,
            font=("Segoe UI", 14, "bold"),
        ).pack(anchor="w")
        tk.Label(
            title_col,
            text="DESKTOP COMPANION",
            bg=SURFACE,
            fg=PRIMARY,
            font=("Consolas", 8, "bold"),
        ).pack(anchor="w")

        badge_row = tk.Frame(header, bg=SURFACE)
        badge_row.pack(side=tk.RIGHT)

        elevated = is_admin()
        self.admin_badge = tk.Label(
            badge_row,
            text="ADMIN" if elevated else "STANDARD",
            bg=RAISED if elevated else ERROR_BG,
            fg=PRIMARY if elevated else WARN_FG,
            font=("Consolas", 8, "bold"),
            padx=7,
            pady=4,
            highlightthickness=1,
            highlightbackground=PRIMARY if elevated else OUTLINE,
        )
        self.admin_badge.pack(side=tk.RIGHT, padx=(6, 0))

        self.enc_badge = tk.Label(
            badge_row,
            text="AES-256-GCM",
            bg=SUCCESS_BG,
            fg=SUCCESS_FG,
            font=("Consolas", 8, "bold"),
            padx=8,
            pady=4,
            highlightthickness=1,
            highlightbackground=OUTLINE,
        )
        self.enc_badge.pack(side=tk.RIGHT)

        # Main QR Card with Lime Accent Top Strip
        qr_card = tk.Frame(outer, bg=SURFACE, highlightthickness=1, highlightbackground=OUTLINE)
        qr_card.pack(fill=tk.X, pady=(12, 0))
        tk.Frame(qr_card, bg=PRIMARY, height=3).pack(fill=tk.X)

        qr_inner = tk.Frame(qr_card, bg=SURFACE, padx=16, pady=14)
        qr_inner.pack(fill=tk.X)

        status_row = tk.Frame(qr_inner, bg=SURFACE)
        status_row.pack(fill=tk.X, pady=(0, 10))
        self.status_dot = tk.Canvas(status_row, width=10, height=10, bg=SURFACE, highlightthickness=0)
        self.status_dot.pack(side=tk.LEFT, padx=(0, 8))
        self._dot_id = self.status_dot.create_oval(1, 1, 9, 9, fill=WARN_FG, outline="")

        self.status_label = tk.Label(
            status_row,
            text="STARTING SERVERS...",
            bg=SURFACE,
            fg=WARN_FG,
            font=("Consolas", 9, "bold"),
        )
        self.status_label.pack(side=tk.LEFT)

        qr_frame = tk.Frame(qr_inner, bg="#FFFFFF", padx=10, pady=10)
        qr_frame.pack()
        self._qr_photo = ImageTk.PhotoImage(Image.new("RGB", (220, 220), "white"))
        self.qr_label = tk.Label(
            qr_frame,
            image=self._qr_photo,
            text="Generating QR...",
            compound=tk.CENTER,
            bg="#FFFFFF",
            fg="#141414",
            font=("Segoe UI", 10),
        )
        self.qr_label.pack()

        tk.Label(
            qr_inner,
            text="Air Key on phone  ->  Connect  ->  Scan QR Code",
            bg=SURFACE,
            fg=MUTED,
            font=("Segoe UI", 9),
            wraplength=400,
            justify="center",
        ).pack(pady=(10, 0))

        # Telemetry Card
        tele = tk.Frame(outer, bg=SURFACE, highlightthickness=1, highlightbackground=OUTLINE, padx=14, pady=10)
        tele.pack(fill=tk.X, pady=(12, 0))

        self.val_laptop = self._add_info_row(tele, "LAPTOP", "—")
        self.val_sid = self._add_info_row(tele, "SESSION ID", "—")
        self.val_lan = self._add_info_row(tele, "LAN WEBSOCKET", "—")
        self.val_bt = self._add_info_row(tele, "BLUETOOTH RFCOMM", "—")
        self.val_hb = self._add_info_row(tele, "HEARTBEAT", "—")

        # Event Log Line
        self.event_label = tk.Label(
            tele,
            text="Waiting for mobile connection...",
            bg=GROUND,
            fg=MUTED,
            font=("Consolas", 8),
            anchor="w",
            padx=8,
            pady=6,
            wraplength=386,
            justify="left",
        )
        self.event_label.pack(fill=tk.X, pady=(10, 0))

        # Action Buttons
        btn_row1 = tk.Frame(outer, bg=GROUND)
        btn_row1.pack(fill=tk.X, pady=(14, 0))

        self.copy_btn = tk.Button(
            btn_row1,
            text="Copy Pairing JSON",
            command=self._copy_json,
            bg=PRIMARY,
            fg=ON_PRIMARY,
            activebackground="#E0FE72",
            activeforeground=ON_PRIMARY,
            relief=tk.FLAT,
            font=("Segoe UI", 10, "bold"),
            pady=9,
            cursor="hand2",
        )
        self.copy_btn.pack(fill=tk.X)

        btn_row2 = tk.Frame(outer, bg=GROUND)
        btn_row2.pack(fill=tk.X, pady=(8, 0))

        self.regen_btn = tk.Button(
            btn_row2,
            text="Regenerate Key",
            command=self._restart_server,
            bg=RAISED,
            fg=TEXT,
            activebackground="#313030",
            activeforeground=TEXT,
            relief=tk.FLAT,
            highlightthickness=1,
            highlightbackground=OUTLINE,
            font=("Segoe UI", 9, "bold"),
            pady=8,
            cursor="hand2",
        )
        self.regen_btn.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(0, 4))

        self.toggle_btn = tk.Button(
            btn_row2,
            text="Stop Server",
            command=self._toggle_server,
            bg=RAISED,
            fg=TEXT,
            activebackground="#313030",
            activeforeground=TEXT,
            relief=tk.FLAT,
            highlightthickness=1,
            highlightbackground=OUTLINE,
            font=("Segoe UI", 9, "bold"),
            pady=8,
            cursor="hand2",
        )
        self.toggle_btn.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(4, 0))

        self.autostart_var = tk.BooleanVar(value=is_autostart_enabled())
        autostart_row = tk.Frame(outer, bg=GROUND)
        autostart_row.pack(fill=tk.X, pady=(8, 0))
        self.autostart_chk = tk.Checkbutton(
            autostart_row,
            text="Start automatically with Windows (Admin)",
            variable=self.autostart_var,
            command=self._toggle_autostart,
            bg=GROUND,
            fg=MUTED,
            selectcolor=RAISED,
            activebackground=GROUND,
            activeforeground=TEXT,
            highlightthickness=0,
            bd=0,
            font=("Segoe UI", 9),
            cursor="hand2",
        )
        self.autostart_chk.pack(anchor="center")

        self.open_html_btn = tk.Button(
            outer,
            text="Open Browser QR Page",
            command=self._open_html,
            bg=GROUND,
            fg=MUTED,
            activebackground=SURFACE,
            activeforeground=TEXT,
            relief=tk.FLAT,
            font=("Consolas", 8),
            pady=6,
            cursor="hand2",
        )
        self.open_html_btn.pack(fill=tk.X, pady=(4, 0))

    def _add_info_row(self, parent: tk.Frame, label: str, initial: str) -> tk.Label:
        row = tk.Frame(parent, bg=SURFACE)
        row.pack(fill=tk.X, pady=3)
        tk.Label(
            row,
            text=label,
            bg=SURFACE,
            fg=MUTED,
            font=("Consolas", 8, "bold"),
            width=17,
            anchor="w",
        ).pack(side=tk.LEFT)
        val = tk.Label(
            row,
            text=initial,
            bg=SURFACE,
            fg=TEXT,
            font=("Consolas", 9),
            anchor="e",
        )
        val.pack(side=tk.RIGHT, fill=tk.X, expand=True)
        return val

    def _set_status(self, text: str, color: str) -> None:
        self.status_dot.itemconfig(self._dot_id, fill=color)
        self.status_label.config(text=text.upper(), fg=color)

    def _render_qr(self, payload_json: str) -> None:
        qr = qrcode.QRCode(error_correction=ERROR_CORRECT_L, box_size=10, border=2)
        qr.add_data(payload_json)
        qr.make(fit=True)
        pil_img = qr.make_image(fill_color="black", back_color="white").convert("RGB")
        pil_img = pil_img.resize((220, 220), Image.Resampling.NEAREST)
        self._qr_photo = ImageTk.PhotoImage(pil_img)
        self.qr_label.config(image=self._qr_photo, text="", width=220, height=220)

    def _handle_started(self, info: dict[str, Any]) -> None:
        self._server_running = True
        self._payload_json = info["payload_json"]
        self._html_path = info["html_path"]
        payload = info["payload"]

        self._render_qr(self._payload_json)
        self._fit_window()
        self.val_laptop.config(text=str(payload.get("name", "Laptop")))
        self.val_sid.config(text=str(payload.get("sid", "—")))
        self.val_lan.config(text=f"ws://{info['lan_ip']}:{info['lan_port']}")
        if info["bt_ok"]:
            self.val_bt.config(text=f"{info['bt_mac'] or 'auto'} (ch {info['bt_channel']})")
        else:
            self.val_bt.config(text="Unavailable (LAN active)")

        self._set_status("Waiting for pairing", WARN_FG)
        self.toggle_btn.config(text="Stop Server")
        self.event_label.config(
            text="Servers active. Scan the QR code with Air Key.",
            fg=MUTED,
        )

    def _handle_status(self, msg: str) -> None:
        self.event_label.config(text=msg, fg=TEXT)
        lower = msg.lower()
        if "timeout" in lower:
            self._client_connected = False
            self._last_heartbeat_at = None
            self.val_hb.config(text="TIMEOUT", fg=ERROR_FG)
            self._set_status("Heartbeat timeout", ERROR_FG)
        elif "connected" in lower and "disconnected" not in lower:
            transport = "BT" if "bluetooth" in lower else "LAN"
            self._client_connected = True
            self._last_heartbeat_at = time.monotonic()
            self._last_heartbeat_transport = transport
            self.val_hb.config(text=f"ALIVE ({transport} • 0s ago)", fg=SUCCESS_FG)
            self._set_status(f"Connected ({transport})", SUCCESS_FG)
        elif "disconnected" in lower:
            self._client_connected = False
            self._last_heartbeat_at = None
            self.val_hb.config(text="—", fg=MUTED)
            self._set_status("Waiting for pairing", WARN_FG)

    def _handle_error(self, err: str) -> None:
        self._server_running = False
        self._client_connected = False
        self._last_heartbeat_at = None
        self.val_hb.config(text="—", fg=MUTED)
        self._set_status("Server Error", ERROR_FG)
        self.toggle_btn.config(text="Start Server")
        self.event_label.config(text=err, fg=ERROR_FG)
        self._fit_window()

    def _copy_json(self) -> None:
        if not self._payload_json:
            return
        self.root.clipboard_clear()
        self.root.clipboard_append(self._payload_json)
        self.root.update()
        self.copy_btn.config(text="Copied Pairing JSON!")
        self.root.after(1600, lambda: self.copy_btn.config(text="Copy Pairing JSON"))

    def _toggle_autostart(self) -> None:
        desired = bool(self.autostart_var.get())
        ok, msg = set_autostart_enabled(desired)
        if not ok:
            self.autostart_var.set(not desired)
            self.event_label.config(text=msg, fg=ERROR_FG)
        else:
            self.event_label.config(text=msg, fg=SUCCESS_FG)
        self._fit_window()

    def _open_html(self) -> None:
        if self._html_path and self._html_path.exists():
            try:
                webbrowser.open(self._html_path.as_uri())
            except Exception as exc:
                self.event_label.config(text=f"Could not open browser: {exc}", fg=ERROR_FG)

    def _restart_server(self) -> None:
        self._set_status("Rotating key...", WARN_FG)
        self.event_label.config(text="Generating new AES-256-GCM key & restarting...", fg=MUTED)
        self.controller.stop()
        self.controller.start()

    def _toggle_server(self) -> None:
        if self._server_running:
            self.controller.stop()
            self._server_running = False
            self._client_connected = False
            self._last_heartbeat_at = None
            self.val_hb.config(text="—", fg=MUTED)
            self._set_status("Stopped", ERROR_FG)
            self.toggle_btn.config(text="Start Server")
            self.event_label.config(text="Servers stopped.", fg=MUTED)
        else:
            self._set_status("Starting servers...", WARN_FG)
            self.controller.start()

    def _on_close(self) -> None:
        self._closing = True
        try:
            self.controller.stop()
        finally:
            self.root.destroy()

    def run(self) -> None:
        self.root.mainloop()


def main() -> None:
    parser = argparse.ArgumentParser(description="Air Key Desktop Companion App")
    parser.add_argument("--lan-port", type=int, default=8765, help="WebSocket LAN port (default: 8765)")
    parser.add_argument("--bt-channel", type=int, default=4, help="Bluetooth RFCOMM channel (default: 4)")
    parser.add_argument(
        "--no-elevate",
        action="store_true",
        help="Run without requesting Administrator elevation (cannot control elevated windows)",
    )
    args = parser.parse_args()

    if sys.platform == "win32" and not args.no_elevate and not is_admin():
        if relaunch_as_admin(sys.argv[1:]):
            return
        logger.warning("Administrator elevation was declined or unavailable; continuing non-elevated.")

    app = AirKeyDesktopApp(lan_port=args.lan_port, bt_channel=args.bt_channel)
    app.run()


if __name__ == "__main__":
    main()
