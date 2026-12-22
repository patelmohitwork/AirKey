import { initCapacitorBridge, triggerHaptic } from './transport/capacitorBt';
import { getAppSettings } from './utils/settings';
import { mountConnectScreen } from './screens/connectScreen';
import { mountKeyboardScreen } from './screens/keyboardScreen';
import { mountMouseScreen } from './screens/mouseScreen';
import { mountPasteTypeScreen } from './screens/pasteTypeScreen';
import { ScreenRoute } from './types/protocol';

initCapacitorBridge();

// Global tactile vibration on every button/tab press
document.addEventListener(
  'pointerdown',
  (e) => {
    const target = e.target as HTMLElement | null;
    const btn = target?.closest<HTMLButtonElement>('button, [role="tab"]');
    if (!btn || btn.disabled) return;
    const settings = getAppSettings();
    if (!settings.hapticsEnabled) return;
    triggerHaptic(btn.classList.contains('keycap') ? settings.hapticMs : Math.min(60, settings.hapticMs + 6));
  },
  { capture: true, passive: true }
);

const appRoot = document.getElementById('app')!;
let currentRoute: ScreenRoute = 'connect';
let cleanupCurrent: (() => void) | null = null;

function isLandscapeViewport(): boolean {
  return window.matchMedia('(orientation: landscape)').matches || window.innerWidth > window.innerHeight;
}

function renderRoute(route: ScreenRoute): void {
  currentRoute = route;
  if (cleanupCurrent) {
    cleanupCurrent();
    cleanupCurrent = null;
  }

  const isFsRoute = route === 'keyboard-landscape' || route === 'mouse-landscape';
  try {
    const orient = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
      unlock?: () => void;
    };
    if (isFsRoute) {
      orient.lock?.('landscape').catch(() => {});
    } else {
      orient.unlock?.();
    }
  } catch {}

  switch (route) {
    case 'connect':
      cleanupCurrent = mountConnectScreen(appRoot, renderRoute);
      break;
    case 'keyboard':
      cleanupCurrent = mountKeyboardScreen(appRoot, false, renderRoute);
      break;
    case 'keyboard-landscape':
      cleanupCurrent = mountKeyboardScreen(appRoot, true, renderRoute);
      break;
    case 'paste-type':
      cleanupCurrent = mountPasteTypeScreen(appRoot, renderRoute);
      break;
    case 'mouse':
      cleanupCurrent = mountMouseScreen(appRoot, false, renderRoute);
      break;
    case 'mouse-landscape':
      cleanupCurrent = mountMouseScreen(appRoot, true, renderRoute);
      break;
  }
}

let lastLandscape = isLandscapeViewport();

function handleOrientationCheck(): void {
  const nowLandscape = isLandscapeViewport();
  if (nowLandscape === lastLandscape) return;
  lastLandscape = nowLandscape;

  if (nowLandscape) {
    // Whenever rotated to landscape from ANY page, open fullscreen keyboard automatically
    renderRoute('keyboard-landscape');
  } else {
    if (currentRoute === 'keyboard-landscape') renderRoute('keyboard');
    else if (currentRoute === 'mouse-landscape') renderRoute('mouse');
  }
}

window.matchMedia('(orientation: landscape)').addEventListener('change', handleOrientationCheck);
window.addEventListener('orientationchange', handleOrientationCheck);
window.addEventListener('resize', handleOrientationCheck);

// If launched already in landscape, open fullscreen keyboard right away
renderRoute(lastLandscape ? 'keyboard-landscape' : 'connect');
