import { renderBrandLockup } from '../components/logo';
import { QrCameraScanner } from '../qr/scanner';
import {
  ensureNativeCameraPermission,
  isNativeCapacitor,
  scanNativeQr,
  triggerHaptic,
} from '../transport/capacitorBt';
import { connectionManager } from '../transport/connectionManager';
import { ConnectionStatus, ScreenRoute, TransportMode } from '../types/protocol';
import { getAppSettings, resetAppSettings, saveAppSettings } from '../utils/settings';
import { bindBottomNav, renderBottomNav } from './nav';

export function mountConnectScreen(
  root: HTMLElement,
  navigate: (route: ScreenRoute) => void
): () => void {
  const scanner = new QrCameraScanner();
  let scanning = false;
  let jsonExpanded = false;
  let settingsExpanded = false;
  const initSettings = getAppSettings();

  root.innerHTML = `
    <div class="min-h-screen w-full md:max-w-[430px] md:mx-auto flex flex-col justify-between bg-ground">
      <!-- Persistent Top Status Strip -->
      <header class="sticky top-0 z-20 bg-surface border-b border-outline px-gutter-lg py-gutter-sm flex items-center justify-between gap-gutter-sm">
        ${renderBrandLockup(28)}
        <div class="flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs bg-ground border border-outline rounded-xs">
          <span id="header-dot" role="status" class="inline-block w-2 h-2 rounded-full bg-error shrink-0"></span>
          <span id="header-label" class="font-mono text-[11px] text-on-surface uppercase truncate max-w-[165px]">Disconnected</span>
        </div>
      </header>

      <!-- Main Content -->
      <main class="flex-1 px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
        <!-- Pairing Hero Stage with HUD Corner Reticles -->
        <section class="relative bg-surface border border-outline rounded-sm p-gutter-lg flex flex-col gap-gutter-md">
          <span aria-hidden="true" class="pointer-events-none absolute top-0 left-0 w-2 h-2 border-t-2 border-l-2 border-primary"></span>
          <span aria-hidden="true" class="pointer-events-none absolute top-0 right-0 w-2 h-2 border-t-2 border-r-2 border-primary"></span>
          <span aria-hidden="true" class="pointer-events-none absolute bottom-0 left-0 w-2 h-2 border-b-2 border-l-2 border-primary"></span>
          <span aria-hidden="true" class="pointer-events-none absolute bottom-0 right-0 w-2 h-2 border-b-2 border-r-2 border-primary"></span>

          <div class="flex items-center justify-between gap-gutter-sm">
            <h1 class="font-display text-display-lg-mobile uppercase text-on-ground">Laptop Pairing</h1>
            <span role="status" class="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs bg-success-surface text-on-success-surface border border-outline rounded-xs font-mono text-mono-sm uppercase shrink-0">
              <span class="material-symbols-outlined text-label-sm" aria-hidden="true">lock</span>
              <span>AES-256-GCM</span>
            </span>
          </div>

          <p class="font-body text-body-md text-on-surface-muted text-pretty">
            Start the Python Companion Server on your laptop and scan its QR code to connect over LAN or Bluetooth.
          </p>

          <button type="button" id="scan-qr-btn" class="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md bg-primary text-on-primary rounded-sm font-label text-label-lg transition-colors duration-key-press ease-key-press hover:bg-on-primary-tint active:scale-95">
            <span class="material-symbols-outlined text-title-sm" aria-hidden="true">qr_code_scanner</span>
            <span id="scan-qr-label">Scan Laptop QR Code</span>
          </button>

          <!-- Live QR Scanner Box -->
          <div id="qr-scanner-box" hidden class="relative rounded-sm overflow-hidden border-2 border-primary bg-ground">
            <video id="qr-video" autoplay playsinline muted class="w-full h-60 object-cover"></video>
            <button type="button" id="cancel-scan-btn" class="absolute bottom-3 left-1/2 -translate-x-1/2 px-gutter-lg py-gutter-xs bg-surface/90 text-on-surface border border-outline-strong rounded-full font-label text-label-sm">
              Cancel Scan
            </button>
          </div>
          <p id="scanner-error" hidden class="font-mono text-mono-sm text-error"></p>
        </section>

        <!-- Preferred Transport Selector -->
        <section class="flex flex-col gap-gutter-sm">
          <div class="flex items-center justify-between">
            <h2 class="font-mono text-mono-sm text-on-surface-muted uppercase">Preferred Transport</h2>
            <span id="transport-hint" class="font-mono text-mono-sm text-on-surface uppercase">FAILOVER</span>
          </div>

          <div role="tablist" aria-label="Preferred transport" class="grid grid-cols-3 gap-gutter-xs p-gutter-xs bg-surface border border-outline rounded-sm">
            <button role="tab" type="button" id="tab-auto" data-mode="auto" data-transport="FAILOVER" class="transport-tab px-gutter-xs py-gutter-sm bg-primary text-on-primary rounded-xs font-label text-label-sm transition-colors duration-state-change">
              <span>Auto (LAN→BT)</span>
            </button>
            <button role="tab" type="button" id="tab-lan" data-mode="lan" data-transport="WIFI ONLY" class="transport-tab px-gutter-xs py-gutter-sm bg-transparent text-on-surface-muted rounded-xs font-label text-label-sm transition-colors duration-state-change hover:text-on-surface">
              <span>LAN (Wi-Fi)</span>
            </button>
            <button role="tab" type="button" id="tab-bt" data-mode="bt" data-transport="BT RFCOMM" class="transport-tab px-gutter-xs py-gutter-sm bg-transparent text-on-surface-muted rounded-xs font-label text-label-sm transition-colors duration-state-change hover:text-on-surface">
              <span>Bluetooth</span>
            </button>
          </div>
        </section>

        <!-- Connection Status Telemetry -->
        <article class="w-full bg-surface text-on-surface border border-outline rounded-sm p-gutter-lg flex flex-col gap-gutter-md">
          <header class="flex items-center justify-between gap-gutter-sm pb-gutter-sm border-b border-outline">
            <h3 class="font-title text-title-sm text-on-surface">Connection Status</h3>
            <span id="telemetry-state" class="font-mono text-mono-sm text-error uppercase">DISCONNECTED</span>
          </header>

          <dl class="grid grid-cols-2 gap-x-gutter-md gap-y-gutter-md">
            <div class="flex flex-col gap-gutter-xs">
              <dt class="font-mono text-mono-sm text-on-surface-muted uppercase">Active Transport</dt>
              <dd id="telemetry-transport" class="font-mono text-mono-md text-on-surface tabular-nums">NONE</dd>
            </div>
            <div class="flex flex-col gap-gutter-xs">
              <dt class="font-mono text-mono-sm text-on-surface-muted uppercase">Latency</dt>
              <dd id="telemetry-latency" class="font-mono text-mono-md text-on-surface tabular-nums">— ms</dd>
            </div>
            <div class="flex flex-col gap-gutter-xs">
              <dt class="font-mono text-mono-sm text-on-surface-muted uppercase">Heartbeat</dt>
              <dd id="telemetry-heartbeat" class="font-mono text-mono-md text-on-surface-muted uppercase">OFFLINE</dd>
            </div>
            <div class="flex flex-col gap-gutter-xs">
              <dt class="font-mono text-mono-sm text-on-surface-muted uppercase">Laptop</dt>
              <dd id="telemetry-laptop" class="font-mono text-mono-md text-on-surface">—</dd>
            </div>
            <div class="col-span-2 flex flex-col gap-gutter-xs pt-gutter-xs border-t border-outline">
              <dt class="font-mono text-mono-sm text-on-surface-muted uppercase">LAN Endpoint</dt>
              <dd id="telemetry-lan" class="font-mono text-mono-md text-on-surface tabular-nums">—</dd>
            </div>
            <div class="col-span-2 flex flex-col gap-gutter-xs pt-gutter-xs border-t border-outline">
              <dt class="font-mono text-mono-sm text-on-surface-muted uppercase">Bluetooth MAC</dt>
              <dd id="telemetry-bt" class="font-mono text-mono-md text-on-surface tabular-nums">—</dd>
            </div>
          </dl>

          <p id="telemetry-error" hidden class="font-mono text-mono-sm text-error"></p>
          <button type="button" id="disconnect-btn" hidden class="w-full py-gutter-sm bg-error-surface text-on-error-surface border border-error/40 rounded-sm font-label text-label-sm">
            Disconnect
          </button>
        </article>

        <!-- Manual QR JSON (Progressive Disclosure) -->
        <article class="w-full bg-surface text-on-surface border border-outline rounded-sm p-gutter-lg flex flex-col gap-gutter-md">
          <header class="flex items-center justify-between gap-gutter-sm">
            <h3 class="font-title text-title-sm text-on-surface">Manual QR JSON (Optional)</h3>
            <button type="button" id="toggle-json-btn" aria-expanded="false" class="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs bg-surface-raised text-on-surface-raised border border-outline-strong rounded-xs font-mono text-mono-sm uppercase">
              <span id="toggle-json-label">Expand</span>
              <span id="toggle-json-icon" class="material-symbols-outlined text-label-sm" aria-hidden="true">expand_more</span>
            </button>
          </header>

          <div id="manual-json-body" hidden class="flex flex-col gap-gutter-md">
            <textarea id="qr-json-input" rows="3" placeholder="Paste QR JSON payload..." class="w-full bg-ground text-on-ground border border-outline-strong rounded-sm p-gutter-md font-mono text-mono-sm placeholder:text-on-surface-muted focus:border-primary focus:ring-0"></textarea>
            <button type="button" id="connect-json-btn" class="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-lg transition-colors duration-key-press hover:bg-surface-muted active:scale-95">
              <span>Connect with JSON</span>
            </button>
          </div>
        </article>

        <!-- Haptics & Key Repeat Settings -->
        <article class="w-full bg-surface text-on-surface border border-outline rounded-sm p-gutter-lg flex flex-col gap-gutter-md">
          <header class="flex items-center justify-between gap-gutter-sm">
            <h3 class="font-title text-title-sm text-on-surface">Keyboard &amp; Haptics</h3>
            <button type="button" id="toggle-settings-btn" aria-expanded="false" class="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs bg-surface-raised text-on-surface-raised border border-outline-strong rounded-xs font-mono text-mono-sm uppercase">
              <span id="toggle-settings-label">Expand</span>
              <span id="toggle-settings-icon" class="material-symbols-outlined text-label-sm" aria-hidden="true">expand_more</span>
            </button>
          </header>

          <div id="settings-body" hidden class="flex flex-col gap-gutter-md">
            <label class="flex items-center justify-between gap-gutter-sm cursor-pointer">
              <span class="font-label text-label-sm text-on-surface">Button Vibration</span>
              <input id="setting-haptics-on" type="checkbox" ${initSettings.hapticsEnabled ? 'checked' : ''} class="rounded-xs bg-ground border-outline-strong text-primary focus:ring-0" />
            </label>

            <div class="flex flex-col gap-gutter-xs">
              <div class="flex items-center justify-between">
                <label for="setting-haptic-ms" class="font-mono text-mono-sm text-on-surface-muted uppercase">Vibration Strength</label>
                <span id="val-haptic-ms" class="font-mono text-mono-sm text-on-surface tabular-nums">${initSettings.hapticMs} ms</span>
              </div>
              <input id="setting-haptic-ms" type="range" min="5" max="50" step="1" value="${initSettings.hapticMs}" class="w-full accent-primary" />
            </div>

            <div class="flex flex-col gap-gutter-xs">
              <div class="flex items-center justify-between">
                <label for="setting-hold-delay" class="font-mono text-mono-sm text-on-surface-muted uppercase">Hold Delay</label>
                <span id="val-hold-delay" class="font-mono text-mono-sm text-on-surface tabular-nums">${initSettings.holdDelayMs} ms</span>
              </div>
              <input id="setting-hold-delay" type="range" min="180" max="800" step="20" value="${initSettings.holdDelayMs}" class="w-full accent-primary" />
            </div>

            <div class="flex flex-col gap-gutter-xs">
              <div class="flex items-center justify-between">
                <label for="setting-hold-repeat" class="font-mono text-mono-sm text-on-surface-muted uppercase">Repeat Interval</label>
                <span id="val-hold-repeat" class="font-mono text-mono-sm text-on-surface tabular-nums">${initSettings.holdRepeatMs} ms</span>
              </div>
              <input id="setting-hold-repeat" type="range" min="25" max="150" step="5" value="${initSettings.holdRepeatMs}" class="w-full accent-primary" />
            </div>

            <button type="button" id="reset-settings-btn" class="w-full py-gutter-sm bg-surface-raised text-on-surface-muted hover:text-on-surface border border-outline-strong rounded-sm font-label text-label-sm">
              Reset Defaults
            </button>
          </div>
        </article>
      </main>

      ${renderBottomNav('connect')}
    </div>
  `;

  bindBottomNav(root, navigate);

  const scanBtn = root.querySelector<HTMLButtonElement>('#scan-qr-btn')!;
  const cancelScanBtn = root.querySelector<HTMLButtonElement>('#cancel-scan-btn')!;
  const scannerBox = root.querySelector<HTMLDivElement>('#qr-scanner-box')!;
  const videoEl = root.querySelector<HTMLVideoElement>('#qr-video')!;
  const scannerError = root.querySelector<HTMLParagraphElement>('#scanner-error')!;

  const stopScan = () => {
    scanning = false;
    scanner.stop();
    scannerBox.hidden = true;
  };

  scanBtn.addEventListener('click', async () => {
    if (scanning) return;
    scannerError.hidden = true;

    // On Capacitor Android, use native CameraX + Google MLKit (fast, autofocus, inverted QR support)
    if (isNativeCapacitor()) {
      scanning = true;
      try {
        const res = await scanNativeQr();
        scanning = false;
        if (res?.value) {
          await connectionManager.connectFromQr(res.value);
          navigate('keyboard');
        }
      } catch (err) {
        scanning = false;
        scannerError.textContent = err instanceof Error ? err.message : String(err);
        scannerError.hidden = false;
      }
      return;
    }

    const camOk = await ensureNativeCameraPermission();
    if (!camOk) {
      scannerError.textContent = 'Camera permission is required to scan the QR code.';
      scannerError.hidden = false;
      return;
    }
    scannerBox.hidden = false;
    scanning = true;
    scanner.start(
      videoEl,
      async (rawQr) => {
        stopScan();
        try {
          await connectionManager.connectFromQr(rawQr);
          navigate('keyboard');
        } catch (err) {
          scannerError.textContent = err instanceof Error ? err.message : String(err);
          scannerError.hidden = false;
        }
      },
      (msg) => {
        stopScan();
        scannerError.textContent = msg;
        scannerError.hidden = false;
      }
    );
  });

  cancelScanBtn.addEventListener('click', stopScan);

  // Transport selector
  const transportTabs = root.querySelectorAll<HTMLButtonElement>('.transport-tab');
  const transportHint = root.querySelector<HTMLSpanElement>('#transport-hint')!;
  const applyTransportVisuals = (mode: TransportMode) => {
    transportTabs.forEach((t) => {
      const active = t.dataset.mode === mode;
      t.setAttribute('aria-selected', String(active));
      t.classList.toggle('bg-primary', active);
      t.classList.toggle('text-on-primary', active);
      t.classList.toggle('bg-transparent', !active);
      t.classList.toggle('text-on-surface-muted', !active);
      if (active) transportHint.textContent = t.dataset.transport ?? 'FAILOVER';
    });
  };

  transportTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const mode = (tab.dataset.mode as TransportMode) ?? 'auto';
      applyTransportVisuals(mode);
      connectionManager.switchMode(mode).catch(() => {});
    });
  });

  // Manual JSON toggle & connect
  const toggleJsonBtn = root.querySelector<HTMLButtonElement>('#toggle-json-btn')!;
  const toggleJsonLabel = root.querySelector<HTMLSpanElement>('#toggle-json-label')!;
  const toggleJsonIcon = root.querySelector<HTMLSpanElement>('#toggle-json-icon')!;
  const manualJsonBody = root.querySelector<HTMLDivElement>('#manual-json-body')!;
  const qrJsonInput = root.querySelector<HTMLTextAreaElement>('#qr-json-input')!;
  const connectJsonBtn = root.querySelector<HTMLButtonElement>('#connect-json-btn')!;

  toggleJsonBtn.addEventListener('click', () => {
    jsonExpanded = !jsonExpanded;
    toggleJsonBtn.setAttribute('aria-expanded', String(jsonExpanded));
    manualJsonBody.hidden = !jsonExpanded;
    toggleJsonLabel.textContent = jsonExpanded ? 'Hide' : 'Expand';
    toggleJsonIcon.textContent = jsonExpanded ? 'expand_less' : 'expand_more';
  });

  connectJsonBtn.addEventListener('click', async () => {
    const raw = qrJsonInput.value.trim();
    if (!raw) return;
    try {
      await connectionManager.connectFromQr(raw);
      navigate('keyboard');
    } catch {
      // Status listener displays lastError
    }
  });

  const disconnectBtn = root.querySelector<HTMLButtonElement>('#disconnect-btn')!;
  disconnectBtn.addEventListener('click', () => {
    connectionManager.disconnect().catch(() => {});
  });

  // Keyboard & Haptics settings controls
  const toggleSettingsBtn = root.querySelector<HTMLButtonElement>('#toggle-settings-btn')!;
  const toggleSettingsLabel = root.querySelector<HTMLSpanElement>('#toggle-settings-label')!;
  const toggleSettingsIcon = root.querySelector<HTMLSpanElement>('#toggle-settings-icon')!;
  const settingsBody = root.querySelector<HTMLDivElement>('#settings-body')!;
  const hapticsOnEl = root.querySelector<HTMLInputElement>('#setting-haptics-on')!;
  const hapticMsEl = root.querySelector<HTMLInputElement>('#setting-haptic-ms')!;
  const holdDelayEl = root.querySelector<HTMLInputElement>('#setting-hold-delay')!;
  const holdRepeatEl = root.querySelector<HTMLInputElement>('#setting-hold-repeat')!;
  const valHapticMs = root.querySelector<HTMLSpanElement>('#val-haptic-ms')!;
  const valHoldDelay = root.querySelector<HTMLSpanElement>('#val-hold-delay')!;
  const valHoldRepeat = root.querySelector<HTMLSpanElement>('#val-hold-repeat')!;

  const syncSettingsUi = (s = getAppSettings()) => {
    hapticsOnEl.checked = s.hapticsEnabled;
    hapticMsEl.value = String(s.hapticMs);
    holdDelayEl.value = String(s.holdDelayMs);
    holdRepeatEl.value = String(s.holdRepeatMs);
    valHapticMs.textContent = `${s.hapticMs} ms`;
    valHoldDelay.textContent = `${s.holdDelayMs} ms`;
    valHoldRepeat.textContent = `${s.holdRepeatMs} ms`;
  };

  toggleSettingsBtn.addEventListener('click', () => {
    settingsExpanded = !settingsExpanded;
    toggleSettingsBtn.setAttribute('aria-expanded', String(settingsExpanded));
    settingsBody.hidden = !settingsExpanded;
    toggleSettingsLabel.textContent = settingsExpanded ? 'Hide' : 'Expand';
    toggleSettingsIcon.textContent = settingsExpanded ? 'expand_less' : 'expand_more';
  });

  hapticsOnEl.addEventListener('change', () => {
    saveAppSettings({ hapticsEnabled: hapticsOnEl.checked });
  });
  hapticMsEl.addEventListener('input', () => {
    const ms = Number(hapticMsEl.value);
    saveAppSettings({ hapticMs: ms });
    valHapticMs.textContent = `${ms} ms`;
  });
  hapticMsEl.addEventListener('change', () => {
    const s = getAppSettings();
    if (s.hapticsEnabled) triggerHaptic(s.hapticMs);
  });
  holdDelayEl.addEventListener('input', () => {
    const ms = Number(holdDelayEl.value);
    saveAppSettings({ holdDelayMs: ms });
    valHoldDelay.textContent = `${ms} ms`;
  });
  holdRepeatEl.addEventListener('input', () => {
    const ms = Number(holdRepeatEl.value);
    saveAppSettings({ holdRepeatMs: ms });
    valHoldRepeat.textContent = `${ms} ms`;
  });
  root.querySelector('#reset-settings-btn')?.addEventListener('click', () => {
    syncSettingsUi(resetAppSettings());
  });

  // Live telemetry updates
  const unsub = connectionManager.subscribe((status: ConnectionStatus) => {
    const dot = root.querySelector<HTMLSpanElement>('#header-dot')!;
    const headerLabel = root.querySelector<HTMLSpanElement>('#header-label')!;
    const stateEl = root.querySelector<HTMLSpanElement>('#telemetry-state')!;
    const transportEl = root.querySelector<HTMLElement>('#telemetry-transport')!;
    const latencyEl = root.querySelector<HTMLElement>('#telemetry-latency')!;
    const heartbeatEl = root.querySelector<HTMLElement>('#telemetry-heartbeat')!;
    const laptopEl = root.querySelector<HTMLElement>('#telemetry-laptop')!;
    const lanEl = root.querySelector<HTMLElement>('#telemetry-lan')!;
    const btEl = root.querySelector<HTMLElement>('#telemetry-bt')!;
    const errEl = root.querySelector<HTMLParagraphElement>('#telemetry-error')!;

    applyTransportVisuals(status.mode);

    if (status.connected) {
      if (status.heartbeatOk) {
        dot.className = 'inline-block w-2 h-2 rounded-full bg-success shrink-0';
        headerLabel.textContent = `${status.transport.toUpperCase()} • ENCRYPTED`;
        stateEl.className = 'font-mono text-mono-sm text-success uppercase';
        stateEl.textContent = 'CONNECTED';
        heartbeatEl.className = 'font-mono text-mono-md text-success uppercase';
        heartbeatEl.textContent = 'ALIVE';
      } else {
        dot.className = 'inline-block w-2 h-2 rounded-full bg-warning shrink-0';
        headerLabel.textContent = `${status.transport.toUpperCase()} • CHECKING`;
        stateEl.className = 'font-mono text-mono-sm text-warning uppercase';
        stateEl.textContent = 'HEARTBEAT STALE';
        heartbeatEl.className = 'font-mono text-mono-md text-warning uppercase';
        heartbeatEl.textContent = 'STALE';
      }
    } else if (status.reconnecting) {
      dot.className = 'inline-block w-2 h-2 rounded-full bg-warning shrink-0';
      headerLabel.textContent = `Reconnecting #${status.reconnectAttempt}`;
      stateEl.className = 'font-mono text-mono-sm text-warning uppercase';
      stateEl.textContent = 'RECONNECTING';
      heartbeatEl.className = 'font-mono text-mono-md text-warning uppercase';
      heartbeatEl.textContent = 'RETRYING';
    } else if (status.connecting) {
      dot.className = 'inline-block w-2 h-2 rounded-full bg-warning shrink-0';
      headerLabel.textContent = 'Connecting...';
      stateEl.className = 'font-mono text-mono-sm text-warning uppercase';
      stateEl.textContent = 'CONNECTING';
      heartbeatEl.className = 'font-mono text-mono-md text-on-surface-muted uppercase';
      heartbeatEl.textContent = 'WAITING';
    } else {
      dot.className = 'inline-block w-2 h-2 rounded-full bg-error shrink-0';
      headerLabel.textContent = 'Disconnected';
      stateEl.className = 'font-mono text-mono-sm text-error uppercase';
      stateEl.textContent = 'DISCONNECTED';
      heartbeatEl.className = 'font-mono text-mono-md text-on-surface-muted uppercase';
      heartbeatEl.textContent = 'OFFLINE';
    }

    transportEl.textContent = status.transport.toUpperCase();
    latencyEl.textContent = status.latencyMs !== null ? `${status.latencyMs} ms` : '— ms';
    laptopEl.textContent = status.deviceName ?? '—';
    lanEl.textContent = status.lanAddress ?? '—';
    btEl.textContent = status.btAddress ?? 'Not advertised';

    if (status.lastError) {
      errEl.textContent = status.lastError;
      errEl.hidden = false;
    } else {
      errEl.hidden = true;
    }

    disconnectBtn.textContent = status.reconnecting ? 'Cancel Reconnect' : 'Disconnect';
    disconnectBtn.hidden = !status.connected && !status.reconnecting;
  });

  return () => {
    stopScan();
    unsub();
  };
}
