"""PyInstaller entry point for Air Key Desktop App."""

from __future__ import annotations

import ctypes
import sys
import tempfile
import traceback
from pathlib import Path


def _report_fatal(exc: BaseException) -> None:
    log_path = Path(tempfile.gettempdir()) / "air_key.log"
    tb = traceback.format_exc()
    try:
        with log_path.open("a", encoding="utf-8") as fh:
            fh.write("\n=== FATAL STARTUP ERROR ===\n")
            fh.write(tb)
            fh.write("\n")
    except OSError:
        pass
    try:
        ctypes.windll.user32.MessageBoxW(
            0,
            f"Air Key failed to start:\n\n{exc}\n\nDetails written to:\n{log_path}",
            "Air Key Error",
            0x10,
        )
    except Exception:
        pass


if __name__ == "__main__":
    try:
        from server.desktop_app import main

        main()
    except SystemExit:
        raise
    except Exception as exc:
        _report_fatal(exc)
        sys.exit(1)
