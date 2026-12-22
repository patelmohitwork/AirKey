export interface AppSettings {
  hapticsEnabled: boolean;
  hapticMs: number;
  holdDelayMs: number;
  holdRepeatMs: number;
}

const STORAGE_KEY = 'airkey_settings';

export const DEFAULT_SETTINGS: AppSettings = {
  hapticsEnabled: true,
  hapticMs: 16,
  holdDelayMs: 380,
  holdRepeatMs: 55,
};

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function getAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      hapticsEnabled:
        typeof parsed.hapticsEnabled === 'boolean'
          ? parsed.hapticsEnabled
          : DEFAULT_SETTINGS.hapticsEnabled,
      hapticMs: clamp(parsed.hapticMs, 5, 50, DEFAULT_SETTINGS.hapticMs),
      holdDelayMs: clamp(parsed.holdDelayMs, 180, 800, DEFAULT_SETTINGS.holdDelayMs),
      holdRepeatMs: clamp(parsed.holdRepeatMs, 25, 150, DEFAULT_SETTINGS.holdRepeatMs),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveAppSettings(patch: Partial<AppSettings>): AppSettings {
  const next: AppSettings = {
    ...getAppSettings(),
    ...patch,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export function resetAppSettings(): AppSettings {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_SETTINGS));
  } catch {}
  return { ...DEFAULT_SETTINGS };
}
