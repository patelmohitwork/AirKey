import { Capacitor, registerPlugin } from '@capacitor/core';

interface BluetoothRfcommNativePlugin {
  ensureCameraPermission(): Promise<{ granted: boolean }>;
  scanQr(): Promise<{ value?: string; cancelled?: boolean }>;
  connect(opts: { addr: string; channel: number; uuid: string }): Promise<void>;
  send(opts: { packet: string }): Promise<void>;
  disconnect(): Promise<void>;
  vibrate(opts: { durationMs?: number }): Promise<void>;
  setClipboard(opts: { text: string }): Promise<void>;
  checkClipboard(): Promise<void>;
  addListener(
    eventName: 'btMessage',
    listenerFunc: (event: { data: string }) => void
  ): Promise<{ remove: () => void }>;
  addListener(
    eventName: 'btDisconnected',
    listenerFunc: () => void
  ): Promise<{ remove: () => void }>;
  addListener(
    eventName: 'clipboardChanged',
    listenerFunc: (event: { text: string }) => void
  ): Promise<{ remove: () => void }>;
}

const BluetoothRfcomm = registerPlugin<BluetoothRfcommNativePlugin>('BluetoothRfcomm');

export function isNativeCapacitor(): boolean {
  return Capacitor.isNativePlatform();
}

export function initCapacitorBridge(): void {
  if (!Capacitor.isNativePlatform()) return;

  let msgCb: ((raw: string) => void) | null = null;
  let disconnectCb: (() => void) | null = null;
  let clipCb: ((text: string) => void) | null = null;
  BluetoothRfcomm.addListener('btMessage', (evt) => {
    if (evt?.data && msgCb) msgCb(evt.data);
  }).catch(() => {});
  BluetoothRfcomm.addListener('btDisconnected', () => {
    if (disconnectCb) disconnectCb();
  }).catch(() => {});
  BluetoothRfcomm.addListener('clipboardChanged', (evt) => {
    if (evt?.text && clipCb) clipCb(evt.text);
  }).catch(() => {});

  window.AirKeyCapacitorBt = {
    connect: (addr: string, channel: number, uuid: string) =>
      BluetoothRfcomm.connect({ addr, channel, uuid }),
    send: (packet: string) => BluetoothRfcomm.send({ packet }),
    disconnect: () => BluetoothRfcomm.disconnect(),
    onMessage: (cb: (raw: string) => void) => {
      msgCb = cb;
    },
    onDisconnect: (cb: () => void) => {
      disconnectCb = cb;
    },
    setClipboard: (text: string) => BluetoothRfcomm.setClipboard({ text }),
    checkClipboard: () => BluetoothRfcomm.checkClipboard(),
    onClipboardChanged: (cb: (text: string) => void) => {
      clipCb = cb;
    },
  };
}

export async function ensureNativeCameraPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const res = await BluetoothRfcomm.ensureCameraPermission();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function scanNativeQr(): Promise<{ value?: string; cancelled?: boolean }> {
  return BluetoothRfcomm.scanQr();
}

export function triggerHaptic(durationMs = 18): void {
  if (Capacitor.isNativePlatform()) {
    BluetoothRfcomm.vibrate({ durationMs }).catch(() => {
      try {
        navigator.vibrate?.(durationMs);
      } catch {}
    });
    return;
  }
  try {
    navigator.vibrate?.(durationMs);
  } catch {}
}
