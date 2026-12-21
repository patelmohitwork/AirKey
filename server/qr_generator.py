"""QR code pairing payload builder and renderer (terminal + PNG)."""

from __future__ import annotations

import json
import socket
from pathlib import Path
from typing import Any

import qrcode
from qrcode.constants import ERROR_CORRECT_L

from server.crypto_utils import PROTOCOL_VERSION, SessionCredentials

DEFAULT_SPP_UUID = "00001101-0000-1000-8000-00805F9B34FB"
DEFAULT_BT_CHANNEL = 4


def get_local_lan_ip() -> str:
    """Detect the laptop's primary LAN IPv4 address."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        return sock.getsockname()[0]
    except OSError:
        return socket.gethostbyname(socket.gethostname())
    finally:
        sock.close()


def build_pairing_payload(
    credentials: SessionCredentials,
    lan_ip: str,
    lan_port: int,
    bt_addr: str | None = None,
    bt_channel: int = DEFAULT_BT_CHANNEL,
    bt_uuid: str = DEFAULT_SPP_UUID,
    device_name: str | None = None,
) -> dict[str, Any]:
    """Build a compact JSON pairing payload so the QR code stays low-density and easy to scan."""
    bt_info: dict[str, Any] = {"addr": bt_addr}
    if bt_channel != DEFAULT_BT_CHANNEL:
        bt_info["channel"] = bt_channel
    if bt_uuid != DEFAULT_SPP_UUID:
        bt_info["uuid"] = bt_uuid

    payload: dict[str, Any] = {
        "v": PROTOCOL_VERSION,
        "sid": credentials.session_id,
        "key": credentials.key_b64,
        "name": device_name or socket.gethostname(),
        "lan": {
            "ip": lan_ip,
            "port": lan_port,
        },
        "bt": bt_info,
    }
    return payload


def render_qr_terminal(payload_json: str) -> str:
    """Render a high-contrast dark-on-light QR code suitable for dark terminals."""
    qr = qrcode.QRCode(
        error_correction=ERROR_CORRECT_L,
        border=3,
    )
    qr.add_data(payload_json)
    qr.make(fit=True)
    # In dark terminals (PowerShell / Windows Terminal), '█' is light and ' ' is dark.
    # Inverting the glyphs draws black QR modules on a white background with a white quiet zone,
    # matching the QR specification so every camera scanner decodes it reliably.
    matrix = qr.get_matrix()
    lines: list[str] = []
    for r in range(0, len(matrix), 2):
        row_chars: list[str] = []
        top = matrix[r]
        bottom = matrix[r + 1] if r + 1 < len(matrix) else [False] * len(top)
        for t, b in zip(top, bottom):
            if t and b:
                row_chars.append(" ")
            elif t and not b:
                row_chars.append("▄")
            elif not t and b:
                row_chars.append("▀")
            else:
                row_chars.append("█")
        lines.append("".join(row_chars))
    return "\n".join(lines)


def save_qr_png(payload_json: str, output_path: Path) -> Path:
    """Save a crisp, low-density pairing QR code PNG image."""
    qr = qrcode.QRCode(
        error_correction=ERROR_CORRECT_L,
        box_size=12,
        border=4,
    )
    qr.add_data(payload_json)
    qr.make(fit=True)
    img = qr.make_image(fill_color="black", back_color="white")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(output_path)
    return output_path


def serialize_pairing_payload(payload: dict[str, Any]) -> str:
    """Serialize pairing payload to compact JSON."""
    return json.dumps(payload, separators=(",", ":"))


def save_pairing_html(
    payload_json: str,
    payload: dict[str, Any],
    qr_png_path: Path,
    output_path: Path,
) -> Path:
    """Generate a self-contained Air Key dark-themed HTML pairing page."""
    import base64
    import html

    qr_b64 = base64.b64encode(qr_png_path.read_bytes()).decode("ascii")
    lan = payload.get("lan", {})
    bt = payload.get("bt", {})
    device_name = html.escape(str(payload.get("name", "Laptop")))
    sid = html.escape(str(payload.get("sid", "")))
    lan_str = html.escape(f"ws://{lan.get('ip', '')}:{lan.get('port', '')}")
    bt_addr = html.escape(str(bt.get("addr") or "Unavailable"))
    bt_ch = html.escape(str(bt.get("channel", DEFAULT_BT_CHANNEL)))
    safe_json = html.escape(payload_json)

    page = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Air Key — Pairing QR</title>
<style>
  :root {{
    color-scheme: dark;
    --ground: #141414;
    --surface: #1C1B1B;
    --raised: #262525;
    --outline: #3A3939;
    --text: #F3F0EF;
    --muted: #ADABAA;
    --primary: #CEEB62;
    --on-primary: #06131A;
    --success-bg: #0F291E;
    --success-text: #6EE7B7;
  }}
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    min-height: 100vh;
    background: var(--ground);
    color: var(--text);
    font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }}
  .card {{
    position: relative;
    width: 100%;
    max-width: 440px;
    background: var(--surface);
    border: 1px solid var(--outline);
    border-radius: 8px;
    padding: 24px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }}
  .corner {{
    position: absolute;
    width: 12px;
    height: 12px;
    border-color: var(--primary);
    border-style: solid;
    pointer-events: none;
  }}
  .tl {{ top: 0; left: 0; border-width: 2px 0 0 2px; }}
  .tr {{ top: 0; right: 0; border-width: 2px 2px 0 0; }}
  .bl {{ bottom: 0; left: 0; border-width: 0 0 2px 2px; }}
  .br {{ bottom: 0; right: 0; border-width: 0 2px 2px 0; }}
  .header {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }}
  h1 {{ font-size: 20px; letter-spacing: 0.6px; text-transform: uppercase; }}
  .sub {{ font-size: 11px; color: var(--primary); letter-spacing: 1.6px; text-transform: uppercase; font-family: Consolas, monospace; }}
  .badge {{
    background: var(--success-bg);
    color: var(--success-text);
    border: 1px solid var(--outline);
    border-radius: 4px;
    padding: 4px 8px;
    font-size: 11px;
    font-family: Consolas, monospace;
    text-transform: uppercase;
  }}
  .qr-wrap {{
    background: #FFFFFF;
    border-radius: 6px;
    padding: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
  }}
  .qr-wrap img {{ width: 280px; height: 280px; image-rendering: pixelated; }}
  dl {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px 14px;
    font-family: Consolas, monospace;
    font-size: 12px;
  }}
  dt {{ color: var(--muted); font-size: 10px; text-transform: uppercase; letter-spacing: 0.8px; margin-bottom: 2px; }}
  dd {{ color: var(--text); word-break: break-all; }}
  .wide {{ grid-column: span 2; padding-top: 8px; border-top: 1px solid var(--outline); }}
  button {{
    width: 100%;
    background: var(--primary);
    color: var(--on-primary);
    border: none;
    border-radius: 6px;
    padding: 11px 16px;
    font-weight: 700;
    font-size: 13px;
    cursor: pointer;
  }}
  button:hover {{ filter: brightness(1.06); }}
  .hint {{ color: var(--muted); font-size: 12px; text-align: center; }}
</style>
</head>
<body>
  <main class="card">
    <span class="corner tl"></span><span class="corner tr"></span>
    <span class="corner bl"></span><span class="corner br"></span>
    <div class="header">
      <div>
        <h1>Air Key</h1>
        <div class="sub">Laptop Companion Server</div>
      </div>
      <span class="badge">AES-256-GCM</span>
    </div>
    <div class="qr-wrap">
      <img src="data:image/png;base64,{qr_b64}" alt="Air Key Pairing QR Code" />
    </div>
    <p class="hint">Open Air Key on your phone &rarr; Connect &rarr; Scan Laptop QR Code.</p>
    <dl>
      <div><dt>Laptop</dt><dd>{device_name}</dd></div>
      <div><dt>Session ID</dt><dd>{sid}</dd></div>
      <div class="wide"><dt>LAN WebSocket</dt><dd>{lan_str}</dd></div>
      <div class="wide"><dt>Bluetooth RFCOMM</dt><dd>{bt_addr} (ch {bt_ch})</dd></div>
    </dl>
    <button type="button" id="copy-btn">Copy Manual Pairing JSON</button>
    <textarea id="payload" hidden>{safe_json}</textarea>
  </main>
  <script>
    const btn = document.getElementById('copy-btn');
    const txt = document.getElementById('payload').value;
    btn.addEventListener('click', async () => {{
      try {{
        await navigator.clipboard.writeText(txt);
        btn.textContent = 'Copied Pairing JSON!';
        setTimeout(() => (btn.textContent = 'Copy Manual Pairing JSON'), 1800);
      }} catch {{
        prompt('Copy this JSON:', txt);
      }}
    }});
  </script>
</body>
</html>
"""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(page, encoding="utf-8")
    return output_path
