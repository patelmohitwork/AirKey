import { EncryptedChannel } from '../crypto/cipher';
import {
  ActiveTransport,
  ConnectionStatus,
  InputEvent,
  PairingPayload,
  PROTOCOL_VERSION,
  TransportMode,
} from '../types/protocol';

type StatusListener = (status: ConnectionStatus) => void;
type MessageListener = (data: Record<string, unknown>) => void;

export function parsePairingPayload(raw: string): PairingPayload {
  const parsed = JSON.parse(raw) as Partial<PairingPayload>;
  if (parsed.v !== PROTOCOL_VERSION) {
    throw new Error(`Unsupported QR protocol version: ${parsed.v}`);
  }
  if (!parsed.sid || !parsed.key || !parsed.lan?.ip || !parsed.lan?.port) {
    throw new Error('Incomplete pairing QR code');
  }
  return {
    v: parsed.v,
    sid: parsed.sid,
    key: parsed.key,
    name: parsed.name ?? 'Laptop',
    lan: {
      ip: parsed.lan.ip,
      port: Number(parsed.lan.port),
    },
    bt: {
      addr: parsed.bt?.addr ?? null,
      channel: Number(parsed.bt?.channel ?? 4),
      uuid: parsed.bt?.uuid ?? '00001101-0000-1000-8000-00805F9B34FB',
    },
  };
}

const HEARTBEAT_INTERVAL_MS = 2500;
const HEARTBEAT_STALE_MS = 4500;
const HEARTBEAT_TIMEOUT_MS = 7500;
const RECONNECT_BASE_MS = 1500;
const RECONNECT_MAX_MS = 10000;

// Optional native Capacitor Bluetooth Classic bridge (populated once wrapped in Capacitor Android)
interface CapacitorBtBridge {
  connect(addr: string, channel: number, uuid: string): Promise<void>;
  send(packet: string): Promise<void>;
  disconnect(): Promise<void>;
  onMessage(cb: (raw: string) => void): void;
  onDisconnect?(cb: () => void): void;
  setClipboard?(text: string): Promise<void>;
  checkClipboard?(): Promise<void>;
  onClipboardChanged?(cb: (text: string) => void): void;
}

declare global {
  interface Window {
    AirKeyCapacitorBt?: CapacitorBtBridge;
  }
}

export class ConnectionManager {
  private pairing: PairingPayload | null = null;
  private channel: EncryptedChannel | null = null;
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private lastAliveAt = 0;
  private manualDisconnect = false;
  private attemptingConnect = false;
  private reconnectAttempt = 0;
  private lastSyncedClipboard = '';
  private clipBridgeBound = false;
  private listeners = new Set<StatusListener>();
  private messageListeners = new Set<MessageListener>();

  private status: ConnectionStatus = {
    connected: false,
    connecting: false,
    reconnecting: false,
    reconnectAttempt: 0,
    transport: 'none',
    mode: 'auto',
    deviceName: null,
    lanAddress: null,
    btAddress: null,
    latencyMs: null,
    heartbeatOk: false,
    lastHeartbeatAt: null,
    encrypted: false,
    lastError: null,
  };

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.bindNativeClipboard();
          if (this.pairing && !this.manualDisconnect && !this.status.connected && !this.attemptingConnect) {
            this.clearReconnectTimer();
            this.reconnectAttempt = 0;
            void this.performConnect(this.pairing, this.status.mode, true);
          } else if (this.status.connected) {
            this.checkWebClipboard();
          }
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', () => {
        if (this.status.connected) this.checkWebClipboard();
      });
      // Allow Capacitor bridge initialization right after module load
      window.setTimeout(() => this.bindNativeClipboard(), 0);
    }
  }

  private bindNativeClipboard(): void {
    const bridge = window.AirKeyCapacitorBt;
    if (!bridge || this.clipBridgeBound || !bridge.onClipboardChanged) return;
    this.clipBridgeBound = true;
    bridge.onClipboardChanged((text) => {
      if (!this.status.connected || !text || text.length > 100_000) return;
      if (text === this.lastSyncedClipboard) return;
      this.lastSyncedClipboard = text;
      this.sendEvent({ type: 'clipboard_set', text });
    });
  }

  private checkWebClipboard(): void {
    const bridge = window.AirKeyCapacitorBt;
    if (bridge?.checkClipboard) {
      bridge.checkClipboard().catch(() => {});
      return;
    }
    navigator.clipboard
      ?.readText()
      .then((text) => {
        if (!this.status.connected || !text || text.length > 100_000) return;
        if (text === this.lastSyncedClipboard) return;
        this.lastSyncedClipboard = text;
        this.sendEvent({ type: 'clipboard_set', text });
      })
      .catch(() => {});
  }

  private applyIncomingClipboard(text: string): void {
    if (!text || text === this.lastSyncedClipboard) return;
    this.lastSyncedClipboard = text;
    if (window.AirKeyCapacitorBt?.setClipboard) {
      window.AirKeyCapacitorBt.setClipboard(text).catch(() => {});
    } else {
      navigator.clipboard?.writeText(text).catch(() => {});
    }
  }

  getStatus(): ConnectionStatus {
    return { ...this.status };
  }

  getPairing(): PairingPayload | null {
    return this.pairing;
  }

  subscribe(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => this.listeners.delete(listener);
  }

  subscribeMessages(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  private updateStatus(patch: Partial<ConnectionStatus>): void {
    this.status = { ...this.status, ...patch };
    const snap = this.getStatus();
    this.listeners.forEach((fn) => fn(snap));
  }

  async connectFromQr(rawQr: string, mode: TransportMode = this.status.mode): Promise<void> {
    const payload = parsePairingPayload(rawQr);
    await this.connect(payload, mode);
  }

  async switchMode(mode: TransportMode): Promise<void> {
    if (!this.pairing) {
      this.updateStatus({ mode });
      return;
    }
    await this.connect(this.pairing, mode);
  }

  async connect(payload: PairingPayload, mode: TransportMode = 'auto'): Promise<void> {
    this.manualDisconnect = false;
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;
    this.pairing = payload;
    await this.performConnect(payload, mode, false);
  }

  private async performConnect(
    payload: PairingPayload,
    mode: TransportMode,
    isReconnect: boolean
  ): Promise<void> {
    if (this.attemptingConnect) return;
    this.attemptingConnect = true;
    await this.closeSockets();
    this.pairing = payload;
    this.channel = new EncryptedChannel(payload.sid, payload.key);

    this.updateStatus({
      connected: false,
      connecting: true,
      reconnecting: isReconnect,
      reconnectAttempt: this.reconnectAttempt,
      transport: 'none',
      mode,
      deviceName: payload.name ?? 'Laptop',
      lanAddress: `${payload.lan.ip}:${payload.lan.port}`,
      btAddress: payload.bt.addr,
      encrypted: true,
      lastError: isReconnect ? this.status.lastError : null,
    });

    try {
      if (mode === 'lan') {
        await this.connectLan(payload);
      } else if (mode === 'bt') {
        await this.connectBluetooth(payload);
      } else {
        try {
          await this.connectLan(payload);
        } catch (lanErr) {
          if (window.AirKeyCapacitorBt && payload.bt.addr) {
            try {
              await this.connectBluetooth(payload);
            } catch (btErr) {
              const msg = `${lanErr instanceof Error ? lanErr.message : String(lanErr)} | ${
                btErr instanceof Error ? btErr.message : String(btErr)
              }`;
              throw new Error(msg);
            }
          } else {
            throw lanErr;
          }
        }
      }
      this.reconnectAttempt = 0;
      this.clearReconnectTimer();
      this.updateStatus({ reconnecting: false, reconnectAttempt: 0 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateStatus({
        connected: false,
        connecting: false,
        transport: 'none',
        latencyMs: null,
        heartbeatOk: false,
        lastError: msg,
      });
      if (isReconnect && !this.manualDisconnect) {
        this.scheduleReconnect(msg);
      } else {
        throw err instanceof Error ? err : new Error(msg);
      }
    } finally {
      this.attemptingConnect = false;
    }
  }

  private connectLan(payload: PairingPayload): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = `ws://${payload.lan.ip}:${payload.lan.port}`;
      let settled = false;
      const ws = new WebSocket(url);

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {}
          const msg = `LAN timed out (${url} — check Wi-Fi)`;
          this.updateStatus({ connecting: false, lastError: msg });
          reject(new Error(msg));
        }
      }, 2500);

      ws.onopen = () => {
        window.clearTimeout(timer);
        if (settled) return;
        settled = true;
        this.ws = ws;
        this.channel?.resetSequences();
        this.updateStatus({
          connected: true,
          connecting: false,
          reconnecting: false,
          reconnectAttempt: 0,
          transport: 'lan',
          heartbeatOk: true,
          lastHeartbeatAt: Date.now(),
          lastError: null,
        });
        this.startHeartbeat();
        resolve();
      };

      ws.onmessage = (event) => {
        if (typeof event.data === 'string') {
          this.handleIncoming(event.data);
        }
      };

      ws.onerror = () => {
        window.clearTimeout(timer);
        const msg = `LAN WebSocket error (${url})`;
        this.updateStatus({ connecting: false, lastError: msg });
        if (!settled) {
          settled = true;
          reject(new Error(msg));
        }
      };

      ws.onclose = () => {
        window.clearTimeout(timer);
        if (this.ws === ws) {
          this.ws = null;
          this.stopHeartbeat();
          this.updateStatus({
            connected: false,
            connecting: false,
            transport: 'none',
            latencyMs: null,
            heartbeatOk: false,
          });
          if (!this.manualDisconnect && !this.attemptingConnect) {
            this.scheduleReconnect('LAN connection lost.');
          }
        }
      };
    });
  }

  private async connectBluetooth(payload: PairingPayload): Promise<void> {
    const bridge = window.AirKeyCapacitorBt;
    if (!bridge) {
      const msg =
        'Bluetooth RFCOMM requires Capacitor Android native runtime (use LAN in web preview).';
      this.updateStatus({ connecting: false, lastError: msg });
      throw new Error(msg);
    }
    if (!payload.bt.addr) {
      const msg = 'Laptop QR did not include a Bluetooth MAC address.';
      this.updateStatus({ connecting: false, lastError: msg });
      throw new Error(msg);
    }

    try {
      bridge.onMessage((raw) => this.handleIncoming(raw));
      bridge.onDisconnect?.(() => {
        if (this.status.connected && this.status.transport === 'bt') {
          this.stopHeartbeat();
          this.updateStatus({
            connected: false,
            connecting: false,
            transport: 'none',
            latencyMs: null,
            heartbeatOk: false,
            lastError: 'Bluetooth connection closed by laptop.',
          });
          if (!this.manualDisconnect && !this.attemptingConnect) {
            this.scheduleReconnect('Bluetooth connection lost.');
          }
        }
      });
      await bridge.connect(payload.bt.addr, payload.bt.channel, payload.bt.uuid);
      this.channel?.resetSequences();
      this.updateStatus({
        connected: true,
        connecting: false,
        reconnecting: false,
        reconnectAttempt: 0,
        transport: 'bt',
        heartbeatOk: true,
        lastHeartbeatAt: Date.now(),
        lastError: null,
      });
      this.startHeartbeat();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.updateStatus({
        connected: false,
        connecting: false,
        transport: 'none',
        heartbeatOk: false,
        lastError: msg,
      });
      throw new Error(msg);
    }
  }

  private handleIncoming(raw: string): void {
    if (!this.channel) return;
    try {
      const data = this.channel.decrypt(raw.trim());
      const now = Date.now();
      this.lastAliveAt = now;
      if (data.type === 'pong' && typeof data.ts === 'number') {
        this.updateStatus({
          latencyMs: Math.max(0, now - data.ts),
          heartbeatOk: true,
          lastHeartbeatAt: now,
        });
      } else if (data.type === 'clipboard_data' && typeof data.text === 'string') {
        this.applyIncomingClipboard(data.text);
        this.updateStatus({
          heartbeatOk: true,
          lastHeartbeatAt: now,
        });
      } else {
        this.updateStatus({
          heartbeatOk: true,
          lastHeartbeatAt: now,
        });
      }
      this.messageListeners.forEach((fn) => fn(data));
    } catch {
      // Ignore stale/malformed packets
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.lastAliveAt = Date.now();
    this.sendEvent({ type: 'ping', ts: Date.now() });
    this.pingTimer = window.setInterval(() => {
      if (!this.status.connected) {
        this.stopHeartbeat();
        return;
      }
      const silenceMs = Date.now() - this.lastAliveAt;
      if (silenceMs >= HEARTBEAT_TIMEOUT_MS) {
        void this.handleHeartbeatTimeout();
        return;
      }
      if (silenceMs >= HEARTBEAT_STALE_MS && this.status.heartbeatOk) {
        this.updateStatus({ heartbeatOk: false });
      }
      this.sendEvent({ type: 'ping', ts: Date.now() });
    }, HEARTBEAT_INTERVAL_MS);
  }

  private async handleHeartbeatTimeout(): Promise<void> {
    this.stopHeartbeat();
    await this.closeSockets();
    this.updateStatus({
      connected: false,
      connecting: false,
      transport: 'none',
      latencyMs: null,
      heartbeatOk: false,
      lastError: 'Heartbeat timeout — laptop unreachable.',
    });
    if (!this.manualDisconnect) {
      this.scheduleReconnect('Heartbeat timeout — laptop unreachable.');
    }
  }

  private scheduleReconnect(reason: string): void {
    if (this.manualDisconnect || !this.pairing || this.reconnectTimer !== null) return;
    const delayMs = Math.min(
      RECONNECT_MAX_MS,
      Math.round(RECONNECT_BASE_MS * Math.pow(1.5, this.reconnectAttempt))
    );
    this.reconnectAttempt += 1;
    const attempt = this.reconnectAttempt;
    this.updateStatus({
      reconnecting: true,
      reconnectAttempt: attempt,
      lastError: `${reason} Reconnecting (#${attempt} in ${(delayMs / 1000).toFixed(1)}s)...`,
    });
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect || !this.pairing || this.status.connected) return;
      void this.performConnect(this.pairing, this.status.mode, true);
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private async closeSockets(): Promise<void> {
    this.stopHeartbeat();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {}
    }
    if (window.AirKeyCapacitorBt) {
      try {
        await window.AirKeyCapacitorBt.disconnect();
      } catch {}
    }
  }

  private stopHeartbeat(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  sendEvent(event: InputEvent): boolean {
    if (!this.channel || !this.status.connected) return false;
    const packet = this.channel.encrypt(event as unknown as Record<string, unknown>);
    const t: ActiveTransport = this.status.transport;

    if (t === 'lan' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(packet);
      return true;
    }
    if (t === 'bt' && window.AirKeyCapacitorBt) {
      window.AirKeyCapacitorBt.send(packet + '\n').catch((err) => {
        if (this.status.transport !== 'bt') return;
        this.stopHeartbeat();
        this.updateStatus({
          connected: false,
          transport: 'none',
          latencyMs: null,
          heartbeatOk: false,
          lastError: String(err),
        });
        if (!this.manualDisconnect && !this.attemptingConnect) {
          this.scheduleReconnect('Bluetooth send failed.');
        }
      });
      return true;
    }
    return false;
  }

  async disconnect(): Promise<void> {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.reconnectAttempt = 0;
    await this.closeSockets();
    this.updateStatus({
      connected: false,
      connecting: false,
      reconnecting: false,
      reconnectAttempt: 0,
      transport: 'none',
      latencyMs: null,
      heartbeatOk: false,
      lastHeartbeatAt: null,
      lastError: null,
    });
  }
}

export const connectionManager = new ConnectionManager();
