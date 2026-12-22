export const PROTOCOL_VERSION = 1;

export interface PairingPayload {
  v: number;
  sid: string;
  key: string; // base64 32-byte AES-256 key
  name?: string;
  lan: {
    ip: string;
    port: number;
  };
  bt: {
    addr: string | null;
    channel: number;
    uuid: string;
  };
}

export interface EncryptedPacket {
  v: number;
  sid: string;
  seq: number;
  iv: string; // base64 12 bytes
  ct: string; // base64 ciphertext + 16-byte GCM tag
}

export type MouseButton = 'left' | 'right' | 'middle';

export type InputEvent =
  | { type: 'key_down'; key: string }
  | { type: 'key_up'; key: string }
  | { type: 'key_press'; key: string }
  | { type: 'key_combo'; keys: string[] }
  | { type: 'text'; text: string }
  | { type: 'mouse_move'; dx: number; dy: number }
  | { type: 'mouse_down'; button: MouseButton }
  | { type: 'mouse_up'; button: MouseButton }
  | { type: 'mouse_click'; button: MouseButton; count?: number }
  | { type: 'mouse_scroll'; dx: number; dy: number }
  | { type: 'clipboard_get' }
  | { type: 'clipboard_set'; text: string }
  | { type: 'ping'; ts: number };

export type TransportMode = 'auto' | 'lan' | 'bt';
export type ActiveTransport = 'none' | 'lan' | 'bt';

export interface ConnectionStatus {
  connected: boolean;
  connecting: boolean;
  reconnecting: boolean;
  reconnectAttempt: number;
  transport: ActiveTransport;
  mode: TransportMode;
  deviceName: string | null;
  lanAddress: string | null;
  btAddress: string | null;
  latencyMs: number | null;
  heartbeatOk: boolean;
  lastHeartbeatAt: number | null;
  encrypted: boolean;
  lastError: string | null;
}

export type ScreenRoute =
  | 'connect'
  | 'keyboard'
  | 'keyboard-landscape'
  | 'paste-type'
  | 'mouse'
  | 'mouse-landscape';
