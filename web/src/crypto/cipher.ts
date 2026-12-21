import { gcm } from '@noble/ciphers/aes.js';
import { EncryptedPacket, PROTOCOL_VERSION } from '../types/protocol';

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += BASE64_CHARS[b0 >> 2];
    out += BASE64_CHARS[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? BASE64_CHARS[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? BASE64_CHARS[b2 & 0x3f] : '=';
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  if (clean.length % 4 !== 0) {
    throw new Error('Invalid base64 string');
  }
  let padding = 0;
  if (clean.endsWith('==')) padding = 2;
  else if (clean.endsWith('=')) padding = 1;

  const bytes = new Uint8Array((clean.length / 4) * 3 - padding);
  let idx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_CHARS.indexOf(clean[i]);
    const c1 = BASE64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 3]);
    bytes[idx++] = (c0 << 2) | (c1 >> 4);
    if (clean[i + 2] !== '=') bytes[idx++] = ((c1 & 0x0f) << 4) | (c2 >> 2);
    if (clean[i + 3] !== '=') bytes[idx++] = ((c2 & 0x03) << 6) | c3;
  }
  return bytes;
}

export class EncryptedChannel {
  private readonly sessionId: string;
  private readonly key: Uint8Array;
  private txSeq = 0;
  private rxHighestSeq = 0;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(sessionId: string, keyBase64: string) {
    const keyBytes = base64ToBytes(keyBase64);
    if (keyBytes.length !== 32) {
      throw new Error('AES-256 key must be 32 bytes');
    }
    this.sessionId = sessionId;
    this.key = keyBytes;
  }

  resetSequences(): void {
    this.txSeq = 0;
    this.rxHighestSeq = 0;
  }

  encrypt(payload: Record<string, unknown>): string {
    this.txSeq += 1;
    const seq = this.txSeq;
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const aad = this.encoder.encode(`${PROTOCOL_VERSION}:${this.sessionId}:${seq}`);
    const plaintext = this.encoder.encode(JSON.stringify(payload));
    const ct = gcm(this.key, iv, aad).encrypt(plaintext);

    const packet: EncryptedPacket = {
      v: PROTOCOL_VERSION,
      sid: this.sessionId,
      seq,
      iv: bytesToBase64(iv),
      ct: bytesToBase64(ct),
    };
    return JSON.stringify(packet);
  }

  decrypt(rawPacket: string): Record<string, unknown> {
    const packet = JSON.parse(rawPacket) as EncryptedPacket;
    if (packet.v !== PROTOCOL_VERSION) {
      throw new Error(`Unsupported protocol version: ${packet.v}`);
    }
    if (packet.sid !== this.sessionId) {
      throw new Error('Session ID mismatch');
    }
    if (typeof packet.seq !== 'number' || packet.seq <= this.rxHighestSeq) {
      throw new Error('Replayed or invalid sequence number');
    }

    const iv = base64ToBytes(packet.iv);
    const ct = base64ToBytes(packet.ct);
    const aad = this.encoder.encode(`${PROTOCOL_VERSION}:${this.sessionId}:${packet.seq}`);
    const plaintext = gcm(this.key, iv, aad).decrypt(ct);
    this.rxHighestSeq = packet.seq;
    return JSON.parse(this.decoder.decode(plaintext)) as Record<string, unknown>;
  }
}
