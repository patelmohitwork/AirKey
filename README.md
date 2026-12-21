# Air Key — Encrypted Keyboard & Mouse

A two-part system turning your Android phone into an encrypted **Full-Size Keyboard** and **Multi-Touch Mouse / Trackpad** for your laptop over **LAN (WebSocket)** and **Bluetooth (RFCOMM/SPP)**, paired via **QR Code** with **AES-256-GCM** encryption.

## Architecture

- **`server/`** — Python Laptop Companion Server & Windows Desktop App (`dist/AirKey.exe`)
  - Thread-safe **AES-256-GCM** encryption + per-peer monotonic replay protection ([crypto_utils.py](server/crypto_utils.py)).
  - Dual transport: **LAN WebSocket** (`ws://<ip>:8765`, [lan_server.py](server/lan_server.py)) + **Bluetooth RFCOMM** (channel `4`, [bt_server.py](server/bt_server.py)).
  - Bidirectional encrypted **heartbeat** (8s server timeout with automatic stuck-key/button release) and reconnect race protection.
  - Smooth sub-pixel cursor/scroll accumulator, newline/tab-aware typing, and automatic held-key/button release on disconnect ([input_controller.py](server/input_controller.py)).
  - Compact black-on-white terminal QR, `pairing_qr.png`, and dark Air Key-branded **`pairing_qr.html`** pairing page ([qr_generator.py](server/qr_generator.py)).
- **`web/`** — TypeScript + Vite + Capacitor Android App (`work.mohitpatel.airkey`)
  - Uses your Stitch HTML design and custom Air Key logo across **Connect**, **Keyboard** (portrait + edge-to-edge fullscreen landscape on rotation), **Paste & Type**, and **Mouse** (multi-touch trackpad + holdable buttons for text selection).
  - Live **heartbeat** monitoring (2.5s ping, stale warning at 4.5s, timeout at 7.5s) and automatic **reconnect** with exponential backoff (1.5s–10s) plus `btDisconnected` detection.
  - Native **CameraX + Google MLKit** QR scanner (`QrScannerActivity.java`) and native **Bluetooth RFCOMM** plugin (`BluetoothRfcommPlugin.java`).
  - Fullscreen immersive mode (notification/system bars hidden, camera notch ignored) with both swipe (`Keyboard` swipe left → `Mouse`, `Mouse` swipe right → `Keyboard`) and top-bar `Keyboard` / `Mouse` buttons.

## 1. Run the Laptop Companion App (Windows `.exe` or CLI)

**Desktop App (standalone `.exe`, runs as Administrator, uses the same Air Key logo):**
Double-click **[dist/AirKey.exe](dist/AirKey.exe)** and accept the Windows UAC prompt (required so remote keyboard/mouse input works inside elevated apps like Admin CMD, PowerShell, and Task Manager). It runs the encrypted LAN + Bluetooth servers in a dark Air Key window with the live QR code, **Copy Pairing JSON**, **Regenerate Key**, and **Start/Stop Server** controls.

**CLI alternative:**
Double-click **[start_server.bat](start_server.bat)** or run:

```powershell
cd d:\mobile-keybord-mouse
.\server\.venv\Scripts\python.exe -m server.main
```

Pass `--no-open` to skip opening `pairing_qr.html` in your browser automatically.

**Rebuild `dist/AirKey.exe`:**
```powershell
.\server\.venv\Scripts\pyinstaller.exe --clean --distpath dist --workpath build --noconfirm server\AirKey.spec
```

Run server tests:
```powershell
.\server\.venv\Scripts\python.exe -m pytest server\tests\test_server.py -v
```

## 2. Rebuild & Install the Android App

```powershell
cd d:\mobile-keybord-mouse\web
npm run build
npx cap sync android
cd android
.\gradlew.bat assembleDebug
adb install -r app\build\outputs\apk\debug\app-debug.apk
```
