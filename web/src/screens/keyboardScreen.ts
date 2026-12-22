import { renderLogoMark } from '../components/logo';
import { triggerHaptic } from '../transport/capacitorBt';
import { connectionManager } from '../transport/connectionManager';
import { ScreenRoute } from '../types/protocol';
import { getAppSettings } from '../utils/settings';
import { bindBottomNav, renderBottomNav } from './nav';

const MODIFIER_KEYS = new Set(['CTRL', 'SHIFT', 'ALT']);
const MACROS_STORAGE_KEY = 'airkey_custom_macros';

interface CustomMacro {
  id: string;
  label: string;
  kind: 'combo' | 'text';
  value: string;
  appendEnter?: boolean;
}

const DEFAULT_MACROS: CustomMacro[] = [
  { id: 'def-copy', label: 'Ctrl + C', kind: 'combo', value: 'CTRL+C' },
  { id: 'def-paste', label: 'Ctrl + V', kind: 'combo', value: 'CTRL+V' },
  { id: 'def-undo', label: 'Ctrl + Z', kind: 'combo', value: 'CTRL+Z' },
  { id: 'def-alttab', label: 'Alt + Tab', kind: 'combo', value: 'ALT+TAB' },
  { id: 'def-wind', label: 'Win + D', kind: 'combo', value: 'WIN+D' },
  { id: 'def-prtsc', label: 'PrtSc', kind: 'combo', value: 'PRTSC' },
  { id: 'def-select', label: 'Ctrl + A', kind: 'combo', value: 'CTRL+A' },
  { id: 'def-cut', label: 'Ctrl + X', kind: 'combo', value: 'CTRL+X' },
];

function loadCustomMacros(): CustomMacro[] {
  try {
    const raw = localStorage.getItem(MACROS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomMacros(macros: CustomMacro[]): void {
  try {
    localStorage.setItem(MACROS_STORAGE_KEY, JSON.stringify(macros));
  } catch {}
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function mapDataKeyToProtocol(raw: string): string {
  const upper = raw.toUpperCase();
  const map: Record<string, string> = {
    ESC: 'esc',
    TAB: 'tab',
    CAPS: 'caps_lock',
    BACKSPACE: 'backspace',
    ENTER: 'enter',
    SHIFT: 'shift',
    CTRL: 'ctrl',
    WIN: 'win',
    ALT: 'alt',
    SPACE: 'space',
    MENU: 'menu',
    PRTSC: 'print_screen',
    INS: 'insert',
    HOME: 'home',
    PGUP: 'page_up',
    DEL: 'delete',
    END: 'end',
    PGDN: 'page_down',
    UP: 'up',
    DOWN: 'down',
    LEFT: 'left',
    RIGHT: 'right',
  };
  if (map[upper]) return map[upper];
  if (/^F\d{1,2}$/.test(upper)) return upper.toLowerCase();
  return raw.toLowerCase();
}

export function mountKeyboardScreen(
  root: HTMLElement,
  landscape: boolean,
  navigate: (route: ScreenRoute) => void
): () => void {
  const latched: Record<string, boolean> = {
    CTRL: false,
    SHIFT: false,
    ALT: false,
    WIN: false,
  };
  let capsOn = false;

  if (landscape) {
    root.innerHTML = `
      <div class="h-screen w-screen bg-ground flex flex-col p-gutter-xs overflow-hidden">
        <main class="w-full h-full flex flex-col gap-gutter-xs">
          <!-- Top Utility Bar -->
          <header class="flex items-center justify-between gap-gutter-sm">
            <button type="button" id="fs-paste-btn" class="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-sm hover:bg-surface-muted active:scale-95">
              <span class="material-symbols-outlined text-label-lg" aria-hidden="true">content_paste</span>
              <span>Paste / Type</span>
            </button>

            <div class="bg-surface border border-outline rounded-sm px-gutter-sm py-gutter-xs flex items-center gap-gutter-sm">
              ${renderLogoMark(20)}
              <div class="inline-flex items-center gap-gutter-xs bg-ground border border-outline rounded-xs p-0.5">
                <button type="button" id="fs-tab-kb" class="px-gutter-sm py-0.5 bg-primary text-on-primary rounded-xs font-label text-[11px] font-semibold">Keyboard</button>
                <button type="button" id="fs-tab-mouse" class="px-gutter-sm py-0.5 bg-transparent text-on-surface-muted hover:text-on-surface rounded-xs font-label text-[11px] font-semibold">Mouse</button>
              </div>
            </div>

            <button type="button" id="fs-exit-btn" class="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-sm hover:bg-surface-muted active:scale-95">
              <span class="material-symbols-outlined text-label-lg" aria-hidden="true">close_fullscreen</span>
              <span>Exit Fullscreen</span>
            </button>
          </header>

          <!-- Full TKL Landscape Keyboard Deck -->
          <section aria-label="Full landscape keyboard" class="relative flex-1 bg-surface border border-outline rounded-sm p-gutter-xs select-none flex flex-col">
            <span aria-hidden="true" class="pointer-events-none absolute top-0 left-0 w-2.5 h-2.5 border-t-2 border-l-2 border-primary"></span>
            <span aria-hidden="true" class="pointer-events-none absolute top-0 right-0 w-2.5 h-2.5 border-t-2 border-r-2 border-primary"></span>
            <span aria-hidden="true" class="pointer-events-none absolute bottom-0 left-0 w-2.5 h-2.5 border-b-2 border-l-2 border-primary"></span>
            <span aria-hidden="true" class="pointer-events-none absolute bottom-0 right-0 w-2.5 h-2.5 border-b-2 border-r-2 border-primary"></span>

            <div class="flex-1 grid grid-cols-[1fr_144px] gap-gutter-xs h-full">
              <!-- Left: Main 6-Row Keyboard Block -->
              <div class="flex flex-col gap-gutter-xs h-full">
                <div class="flex-1 grid gap-gutter-xs" style="grid-template-columns: repeat(15, minmax(0, 1fr));">
                  <button type="button" data-key="ESC" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Esc</button>
                  <button type="button" data-key="F1" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F1</button>
                  <button type="button" data-key="F2" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F2</button>
                  <button type="button" data-key="F3" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F3</button>
                  <button type="button" data-key="F4" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F4</button>
                  <button type="button" data-key="F5" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F5</button>
                  <button type="button" data-key="F6" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F6</button>
                  <button type="button" data-key="F7" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F7</button>
                  <button type="button" data-key="F8" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F8</button>
                  <button type="button" data-key="F9" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F9</button>
                  <button type="button" data-key="F10" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F10</button>
                  <button type="button" data-key="F11" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F11</button>
                  <button type="button" data-key="F12" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F12</button>
                  <button type="button" data-key="PRTSC" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Prt</button>
                  <button type="button" data-key="DEL" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Del</button>
                </div>

                <div class="flex-1 grid gap-gutter-xs" style="grid-template-columns: repeat(13, minmax(0, 1fr)) 1.8fr;">
                  <button type="button" data-key="\`" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">\`</button>
                  <button type="button" data-key="1" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">1</button>
                  <button type="button" data-key="2" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">2</button>
                  <button type="button" data-key="3" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">3</button>
                  <button type="button" data-key="4" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">4</button>
                  <button type="button" data-key="5" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">5</button>
                  <button type="button" data-key="6" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">6</button>
                  <button type="button" data-key="7" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">7</button>
                  <button type="button" data-key="8" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">8</button>
                  <button type="button" data-key="9" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">9</button>
                  <button type="button" data-key="0" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">0</button>
                  <button type="button" data-key="-" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">-</button>
                  <button type="button" data-key="=" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">=</button>
                  <button type="button" data-key="BACKSPACE" aria-label="Backspace" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm flex items-center justify-center">
                    <span class="material-symbols-outlined text-label-lg" aria-hidden="true">backspace</span>
                  </button>
                </div>

                <div class="flex-1 grid gap-gutter-xs" style="grid-template-columns: 1.4fr repeat(12, minmax(0, 1fr)) 1.4fr;">
                  <button type="button" data-key="TAB" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Tab</button>
                  <button type="button" data-key="Q" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">Q</button>
                  <button type="button" data-key="W" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">W</button>
                  <button type="button" data-key="E" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">E</button>
                  <button type="button" data-key="R" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">R</button>
                  <button type="button" data-key="T" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">T</button>
                  <button type="button" data-key="Y" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">Y</button>
                  <button type="button" data-key="U" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">U</button>
                  <button type="button" data-key="I" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">I</button>
                  <button type="button" data-key="O" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">O</button>
                  <button type="button" data-key="P" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">P</button>
                  <button type="button" data-key="[" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">[</button>
                  <button type="button" data-key="]" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">]</button>
                  <button type="button" data-key="\\" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">\\</button>
                </div>

                <div class="flex-1 grid gap-gutter-xs" style="grid-template-columns: 1.7fr repeat(11, minmax(0, 1fr)) 2.1fr;">
                  <button type="button" data-key="CAPS" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Caps</button>
                  <button type="button" data-key="A" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">A</button>
                  <button type="button" data-key="S" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">S</button>
                  <button type="button" data-key="D" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">D</button>
                  <button type="button" data-key="F" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">F</button>
                  <button type="button" data-key="G" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">G</button>
                  <button type="button" data-key="H" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">H</button>
                  <button type="button" data-key="J" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">J</button>
                  <button type="button" data-key="K" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">K</button>
                  <button type="button" data-key="L" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">L</button>
                  <button type="button" data-key=";" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">;</button>
                  <button type="button" data-key="'" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">'</button>
                  <button type="button" data-key="ENTER" class="keycap h-full bg-primary text-on-primary rounded-sm font-label text-label-sm">Enter</button>
                </div>

                <div class="flex-1 grid gap-gutter-xs" style="grid-template-columns: 2.1fr repeat(10, minmax(0, 1fr)) 2.1fr;">
                  <button type="button" data-key="SHIFT" class="keycap mod-key h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Shift</button>
                  <button type="button" data-key="Z" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">Z</button>
                  <button type="button" data-key="X" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">X</button>
                  <button type="button" data-key="C" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">C</button>
                  <button type="button" data-key="V" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">V</button>
                  <button type="button" data-key="B" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">B</button>
                  <button type="button" data-key="N" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">N</button>
                  <button type="button" data-key="M" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">M</button>
                  <button type="button" data-key="," class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">,</button>
                  <button type="button" data-key="." class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">.</button>
                  <button type="button" data-key="/" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">/</button>
                  <button type="button" data-key="SHIFT" class="keycap mod-key h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Shift</button>
                </div>

                <div class="flex-1 grid gap-gutter-xs" style="grid-template-columns: 1.2fr 1.2fr 1.2fr 5fr 1.2fr 1.2fr 1.2fr;">
                  <button type="button" data-key="CTRL" class="keycap mod-key h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Ctrl</button>
                  <button type="button" data-key="WIN" class="keycap mod-key h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Win</button>
                  <button type="button" data-key="ALT" class="keycap mod-key h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Alt</button>
                  <button type="button" data-key="SPACE" class="keycap h-full bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-sm">Space</button>
                  <button type="button" data-key="ALT" class="keycap mod-key h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Alt</button>
                  <button type="button" data-key="MENU" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Menu</button>
                  <button type="button" data-key="CTRL" class="keycap mod-key h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Ctrl</button>
                </div>
              </div>

              <!-- Right: Nav Cluster + Arrow Keys -->
              <div class="flex flex-col justify-between gap-gutter-xs h-full">
                <div class="flex-1 flex flex-col gap-gutter-xs">
                  <div class="flex-1 grid grid-cols-3 gap-gutter-xs">
                    <button type="button" data-key="INS" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Ins</button>
                    <button type="button" data-key="HOME" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Hom</button>
                    <button type="button" data-key="PGUP" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">PgU</button>
                  </div>
                  <div class="flex-1 grid grid-cols-3 gap-gutter-xs">
                    <button type="button" data-key="DEL" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Del</button>
                    <button type="button" data-key="END" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">End</button>
                    <button type="button" data-key="PGDN" class="keycap h-full bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">PgD</button>
                  </div>
                </div>

                <div class="bg-ground border border-outline rounded-sm px-gutter-sm py-gutter-xs flex items-center justify-between">
                  <span class="font-mono text-mono-sm text-on-surface-muted uppercase">CAPS</span>
                  <span id="caps-led" class="w-2 h-2 rounded-full bg-surface-muted border border-outline-strong"></span>
                </div>

                <div class="flex-1 flex flex-col gap-gutter-xs">
                  <div class="flex-1 grid grid-cols-3 gap-gutter-xs">
                    <span></span>
                    <button type="button" data-key="UP" aria-label="Arrow Up" class="keycap h-full bg-primary text-on-primary rounded-sm flex items-center justify-center">
                      <span class="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_upward</span>
                    </button>
                    <span></span>
                  </div>
                  <div class="flex-1 grid grid-cols-3 gap-gutter-xs">
                    <button type="button" data-key="LEFT" aria-label="Arrow Left" class="keycap h-full bg-primary text-on-primary rounded-sm flex items-center justify-center">
                      <span class="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_back</span>
                    </button>
                    <button type="button" data-key="DOWN" aria-label="Arrow Down" class="keycap h-full bg-primary text-on-primary rounded-sm flex items-center justify-center">
                      <span class="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_downward</span>
                    </button>
                    <button type="button" data-key="RIGHT" aria-label="Arrow Right" class="keycap h-full bg-primary text-on-primary rounded-sm flex items-center justify-center">
                      <span class="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_forward</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
    `;

    root.querySelector('#fs-paste-btn')?.addEventListener('click', () => navigate('paste-type'));
    root.querySelector('#fs-tab-mouse')?.addEventListener('click', () => navigate('mouse-landscape'));
    root.querySelector('#fs-exit-btn')?.addEventListener('click', () => {
      try {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      } catch {}
      navigate('keyboard');
    });

    // Swipe left in fullscreen Keyboard -> switch to Mouse fullscreen
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeTracking = false;
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        swipeStartX = e.touches[0].clientX;
        swipeStartY = e.touches[0].clientY;
        swipeTracking = true;
      } else {
        swipeTracking = false;
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!swipeTracking || e.changedTouches.length === 0) return;
      swipeTracking = false;
      const dx = e.changedTouches[0].clientX - swipeStartX;
      const dy = e.changedTouches[0].clientY - swipeStartY;
      if (dx < -70 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        navigate('mouse-landscape');
      }
    };
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchend', onTouchEnd, { passive: true });
    const prevCleanup = () => {
      root.removeEventListener('touchstart', onTouchStart);
      root.removeEventListener('touchend', onTouchEnd);
    };
    // Store cleanup on root dataset hook via return below
    (root as HTMLElement & { __kbSwipeCleanup?: () => void }).__kbSwipeCleanup = prevCleanup;
  } else {
    root.innerHTML = `
      <div class="min-h-screen w-full md:max-w-[430px] md:mx-auto flex flex-col justify-between bg-ground">
        <main class="flex-1 px-gutter-md py-gutter-md flex flex-col justify-between gap-gutter-md">
          <!-- Top Action Bar -->
          <section class="flex items-center justify-between gap-gutter-sm">
            <button type="button" id="open-paste-btn" class="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-sm hover:bg-surface-muted active:scale-95">
              <span class="material-symbols-outlined text-label-lg" aria-hidden="true">content_paste</span>
              <span>Paste / Type</span>
            </button>

            <button type="button" id="open-fullscreen-btn" class="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-sm hover:bg-surface-muted active:scale-95">
              <span class="material-symbols-outlined text-label-lg" aria-hidden="true">screen_rotation</span>
              <span>Fullscreen Rotate</span>
            </button>
          </section>

          <!-- Layer Switcher -->
          <section class="flex flex-col gap-gutter-sm">
            <div role="tablist" aria-label="Keyboard layer" class="grid grid-cols-3 gap-gutter-xs p-gutter-xs bg-surface border border-outline rounded-sm">
              <button role="tab" type="button" id="layer-abc" aria-selected="true" class="layer-tab px-gutter-xs py-gutter-sm bg-primary text-on-primary rounded-xs font-label text-label-sm">ABC / QWERTY</button>
              <button role="tab" type="button" id="layer-fn" aria-selected="false" class="layer-tab px-gutter-xs py-gutter-sm bg-transparent text-on-surface-muted rounded-xs font-label text-label-sm hover:text-on-surface">F1–F12 &amp; Nav</button>
              <button role="tab" type="button" id="layer-macros" aria-selected="false" class="layer-tab px-gutter-xs py-gutter-sm bg-transparent text-on-surface-muted rounded-xs font-label text-label-sm hover:text-on-surface">Shortcuts</button>
            </div>
          </section>

          <!-- Layer 1: Portrait QWERTY -->
          <section role="tabpanel" id="panel-abc" class="relative bg-surface border border-outline rounded-sm p-gutter-sm flex flex-col gap-gutter-xs select-none">
            <span aria-hidden="true" class="pointer-events-none absolute top-0 left-0 w-2 h-2 border-t-2 border-l-2 border-primary"></span>
            <span aria-hidden="true" class="pointer-events-none absolute top-0 right-0 w-2 h-2 border-t-2 border-r-2 border-primary"></span>
            <span aria-hidden="true" class="pointer-events-none absolute bottom-0 left-0 w-2 h-2 border-b-2 border-l-2 border-primary"></span>
            <span aria-hidden="true" class="pointer-events-none absolute bottom-0 right-0 w-2 h-2 border-b-2 border-r-2 border-primary"></span>

            <div class="grid grid-cols-6 gap-gutter-xs">
              <button type="button" data-key="ESC" class="keycap h-10 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Esc</button>
              <button type="button" data-key="TAB" class="keycap h-10 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Tab</button>
              <button type="button" data-key="CAPS" class="keycap h-10 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Caps</button>
              <button type="button" data-key="\`" class="keycap h-10 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">\`</button>
              <button type="button" data-key="-" class="keycap h-10 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">-</button>
              <button type="button" data-key="=" class="keycap h-10 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">=</button>
            </div>

            <div class="grid grid-cols-11 gap-gutter-xs">
              <button type="button" data-key="1" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">1</button>
              <button type="button" data-key="2" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">2</button>
              <button type="button" data-key="3" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">3</button>
              <button type="button" data-key="4" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">4</button>
              <button type="button" data-key="5" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">5</button>
              <button type="button" data-key="6" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">6</button>
              <button type="button" data-key="7" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">7</button>
              <button type="button" data-key="8" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">8</button>
              <button type="button" data-key="9" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">9</button>
              <button type="button" data-key="0" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">0</button>
              <button type="button" data-key="BACKSPACE" aria-label="Backspace" class="keycap h-11 bg-surface-muted text-on-surface border border-outline-strong rounded-sm flex items-center justify-center">
                <span class="material-symbols-outlined text-label-lg" aria-hidden="true">backspace</span>
              </button>
            </div>

            <div class="grid grid-cols-10 gap-gutter-xs">
              <button type="button" data-key="Q" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">Q</button>
              <button type="button" data-key="W" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">W</button>
              <button type="button" data-key="E" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">E</button>
              <button type="button" data-key="R" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">R</button>
              <button type="button" data-key="T" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">T</button>
              <button type="button" data-key="Y" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">Y</button>
              <button type="button" data-key="U" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">U</button>
              <button type="button" data-key="I" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">I</button>
              <button type="button" data-key="O" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">O</button>
              <button type="button" data-key="P" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">P</button>
            </div>

            <div class="grid grid-cols-10 gap-gutter-xs">
              <button type="button" data-key="A" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">A</button>
              <button type="button" data-key="S" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">S</button>
              <button type="button" data-key="D" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">D</button>
              <button type="button" data-key="F" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">F</button>
              <button type="button" data-key="G" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">G</button>
              <button type="button" data-key="H" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">H</button>
              <button type="button" data-key="J" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">J</button>
              <button type="button" data-key="K" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">K</button>
              <button type="button" data-key="L" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">L</button>
              <button type="button" data-key="ENTER" aria-label="Enter" class="keycap h-12 bg-primary text-on-primary rounded-sm flex items-center justify-center font-label text-label-sm">
                <span class="material-symbols-outlined text-title-sm" aria-hidden="true">keyboard_return</span>
              </button>
            </div>

            <div class="grid grid-cols-10 gap-gutter-xs">
              <button type="button" data-key="SHIFT" aria-label="Shift" class="keycap mod-key h-12 bg-surface-muted text-on-surface border border-outline-strong rounded-sm flex items-center justify-center">
                <span class="material-symbols-outlined text-label-lg" aria-hidden="true">shift</span>
              </button>
              <button type="button" data-key="Z" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">Z</button>
              <button type="button" data-key="X" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">X</button>
              <button type="button" data-key="C" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">C</button>
              <button type="button" data-key="V" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">V</button>
              <button type="button" data-key="B" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">B</button>
              <button type="button" data-key="N" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">N</button>
              <button type="button" data-key="M" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-label text-label-lg">M</button>
              <button type="button" data-key="," class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">,</button>
              <button type="button" data-key="." class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">.</button>
            </div>

            <div class="grid grid-cols-[1fr_1fr_1fr_3fr_1fr] gap-gutter-xs">
              <button type="button" data-key="CTRL" class="keycap mod-key h-12 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Ctrl</button>
              <button type="button" data-key="WIN" class="keycap mod-key h-12 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Win</button>
              <button type="button" data-key="ALT" class="keycap mod-key h-12 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Alt</button>
              <button type="button" data-key="SPACE" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-sm">Space</button>
              <button type="button" data-key="/" class="keycap h-12 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-md">/</button>
            </div>
          </section>

          <!-- Layer 2: F1-F12 & Nav -->
          <section role="tabpanel" id="panel-fn" hidden class="bg-surface border border-outline rounded-sm p-gutter-sm flex flex-col gap-gutter-sm select-none">
            <div class="grid grid-cols-4 gap-gutter-xs">
              ${Array.from({ length: 12 }, (_, i) => `<button type="button" data-key="F${i + 1}" class="keycap h-11 bg-surface-raised text-on-surface-raised border border-outline rounded-sm font-mono text-mono-sm">F${i + 1}</button>`).join('')}
            </div>

            <div class="grid grid-cols-3 gap-gutter-xs pt-gutter-xs border-t border-outline">
              <button type="button" data-key="INS" class="keycap h-11 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Ins</button>
              <button type="button" data-key="HOME" class="keycap h-11 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Home</button>
              <button type="button" data-key="PGUP" class="keycap h-11 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">PgUp</button>
              <button type="button" data-key="DEL" class="keycap h-11 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">Del</button>
              <button type="button" data-key="END" class="keycap h-11 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">End</button>
              <button type="button" data-key="PGDN" class="keycap h-11 bg-surface-muted text-on-surface border border-outline-strong rounded-sm font-mono text-mono-sm">PgDn</button>
            </div>

            <div class="grid grid-cols-3 gap-gutter-xs pt-gutter-xs border-t border-outline">
              <span></span>
              <button type="button" data-key="UP" aria-label="Arrow Up" class="keycap h-12 bg-primary text-on-primary rounded-sm flex items-center justify-center">
                <span class="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_upward</span>
              </button>
              <span></span>
              <button type="button" data-key="LEFT" aria-label="Arrow Left" class="keycap h-12 bg-primary text-on-primary rounded-sm flex items-center justify-center">
                <span class="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_back</span>
              </button>
              <button type="button" data-key="DOWN" aria-label="Arrow Down" class="keycap h-12 bg-primary text-on-primary rounded-sm flex items-center justify-center">
                <span class="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_downward</span>
              </button>
              <button type="button" data-key="RIGHT" aria-label="Arrow Right" class="keycap h-12 bg-primary text-on-primary rounded-sm flex items-center justify-center">
                <span class="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_forward</span>
              </button>
            </div>
          </section>

          <!-- Layer 3: Shortcuts & Custom Macro Deck (no audio buttons) -->
          <section role="tabpanel" id="panel-macros" hidden class="bg-surface border border-outline rounded-sm p-gutter-sm flex flex-col gap-gutter-sm select-none">
            <div class="flex items-center justify-between gap-gutter-sm">
              <span class="font-mono text-mono-sm text-on-surface-muted uppercase">Shortcuts &amp; Custom Macros</span>
              <button type="button" id="toggle-add-macro-btn" class="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs bg-primary text-on-primary rounded-xs font-label text-label-sm font-semibold">
                <span class="material-symbols-outlined text-label-sm" aria-hidden="true">add</span>
                <span>Add</span>
              </button>
            </div>

            <form id="add-macro-form" hidden class="bg-ground border border-outline-strong rounded-sm p-gutter-sm flex flex-col gap-gutter-xs">
              <div class="grid grid-cols-[1fr_104px] gap-gutter-xs">
                <input id="macro-label-input" type="text" placeholder="Label (e.g. Task Mgr)" class="bg-surface text-on-ground border border-outline rounded-xs px-gutter-sm py-gutter-xs font-body text-label-sm placeholder:text-on-surface-muted focus:border-primary focus:ring-0" />
                <select id="macro-kind-select" class="bg-surface text-on-ground border border-outline rounded-xs px-gutter-xs py-gutter-xs font-mono text-mono-sm focus:border-primary focus:ring-0">
                  <option value="combo">Combo</option>
                  <option value="text">Command</option>
                </select>
              </div>
              <input id="macro-value-input" type="text" placeholder="e.g. ctrl+shift+esc or git pull" class="bg-surface text-on-ground border border-outline rounded-xs px-gutter-sm py-gutter-xs font-mono text-mono-sm placeholder:text-on-surface-muted focus:border-primary focus:ring-0" />
              <div class="flex items-center justify-between gap-gutter-sm pt-0.5">
                <label id="macro-enter-wrap" hidden class="inline-flex items-center gap-gutter-xs cursor-pointer">
                  <input id="macro-enter-chk" type="checkbox" checked class="rounded-xs bg-surface border-outline-strong text-primary focus:ring-0" />
                  <span class="font-mono text-mono-sm text-on-surface-muted">Press Enter</span>
                </label>
                <div class="flex items-center gap-gutter-xs ml-auto">
                  <button type="button" id="cancel-macro-btn" class="px-gutter-sm py-gutter-xs bg-surface-raised text-on-surface-muted border border-outline rounded-xs font-label text-label-sm">Cancel</button>
                  <button type="submit" class="px-gutter-md py-gutter-xs bg-primary text-on-primary rounded-xs font-label text-label-sm font-semibold">Save</button>
                </div>
              </div>
            </form>

            <div id="macros-grid" class="grid grid-cols-2 gap-gutter-sm"></div>
          </section>
        </main>

        ${renderBottomNav('keyboard')}
      </div>
    `;

    bindBottomNav(root, navigate);

    root.querySelector('#open-paste-btn')?.addEventListener('click', () => navigate('paste-type'));
    root.querySelector('#open-fullscreen-btn')?.addEventListener('click', () => {
      try {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } catch {}
      navigate('keyboard-landscape');
    });

    const layerTabs = root.querySelectorAll<HTMLButtonElement>('.layer-tab');
    const panels: Record<string, HTMLElement | null> = {
      'layer-abc': root.querySelector('#panel-abc'),
      'layer-fn': root.querySelector('#panel-fn'),
      'layer-macros': root.querySelector('#panel-macros'),
    };
    layerTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        layerTabs.forEach((t) => {
          t.setAttribute('aria-selected', 'false');
          t.classList.remove('bg-primary', 'text-on-primary');
          t.classList.add('bg-transparent', 'text-on-surface-muted');
          const p = panels[t.id];
          if (p) p.hidden = true;
        });
        tab.setAttribute('aria-selected', 'true');
        tab.classList.remove('bg-transparent', 'text-on-surface-muted');
        tab.classList.add('bg-primary', 'text-on-primary');
        const p = panels[tab.id];
        if (p) p.hidden = false;
      });
    });

    // Custom Macro / Command Deck wiring
    const macrosGrid = root.querySelector<HTMLDivElement>('#macros-grid')!;
    const addMacroForm = root.querySelector<HTMLFormElement>('#add-macro-form')!;
    const macroLabelInput = root.querySelector<HTMLInputElement>('#macro-label-input')!;
    const macroKindSelect = root.querySelector<HTMLSelectElement>('#macro-kind-select')!;
    const macroValueInput = root.querySelector<HTMLInputElement>('#macro-value-input')!;
    const macroEnterWrap = root.querySelector<HTMLLabelElement>('#macro-enter-wrap')!;
    const macroEnterChk = root.querySelector<HTMLInputElement>('#macro-enter-chk')!;

    let customMacros = loadCustomMacros();

    const runMacro = (macro: CustomMacro) => {
      if (macro.kind === 'text') {
        connectionManager.sendEvent({ type: 'text', text: macro.value });
        if (macro.appendEnter) {
          connectionManager.sendEvent({ type: 'key_press', key: 'enter' });
        }
        return;
      }
      const keys = macro.value
        .split('+')
        .map((k) => k.trim())
        .filter(Boolean)
        .map(mapDataKeyToProtocol);
      if (keys.length === 1) {
        connectionManager.sendEvent({ type: 'key_press', key: keys[0] });
      } else if (keys.length > 1) {
        connectionManager.sendEvent({ type: 'key_combo', keys });
      }
    };

    const renderMacros = () => {
      const all = [
        ...DEFAULT_MACROS.map((m) => ({ macro: m, custom: false })),
        ...customMacros.map((m) => ({ macro: m, custom: true })),
      ];
      macrosGrid.innerHTML = all
        .map(({ macro, custom }) =>
          custom
            ? `<div class="relative flex">
                <button type="button" data-macro-id="${escapeHtml(macro.id)}" class="macro-btn keycap flex-1 h-12 px-2 bg-ground text-on-surface border border-primary/50 rounded-sm font-mono text-mono-sm truncate pr-8">${escapeHtml(macro.label)}</button>
                <button type="button" data-del-macro-id="${escapeHtml(macro.id)}" aria-label="Delete macro ${escapeHtml(macro.label)}" class="del-macro-btn absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 rounded-xs text-on-surface-muted hover:text-error flex items-center justify-center">
                  <span class="material-symbols-outlined text-label-sm" aria-hidden="true">close</span>
                </button>
              </div>`
            : `<button type="button" data-macro-id="${escapeHtml(macro.id)}" class="macro-btn keycap h-12 bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-mono text-mono-sm truncate px-2">${escapeHtml(macro.label)}</button>`
        )
        .join('');

      macrosGrid.querySelectorAll<HTMLButtonElement>('.macro-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.macroId;
          const found = [...DEFAULT_MACROS, ...customMacros].find((m) => m.id === id);
          if (found) runMacro(found);
        });
      });

      macrosGrid.querySelectorAll<HTMLButtonElement>('.del-macro-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.dataset.delMacroId;
          customMacros = customMacros.filter((m) => m.id !== id);
          saveCustomMacros(customMacros);
          renderMacros();
        });
      });
    };

    macroKindSelect.addEventListener('change', () => {
      const isText = macroKindSelect.value === 'text';
      macroEnterWrap.hidden = !isText;
      macroValueInput.placeholder = isText ? 'e.g. git pull or ipconfig' : 'e.g. ctrl+shift+esc or win+r';
    });

    root.querySelector('#toggle-add-macro-btn')?.addEventListener('click', () => {
      addMacroForm.hidden = !addMacroForm.hidden;
      if (!addMacroForm.hidden) macroLabelInput.focus();
    });
    root.querySelector('#cancel-macro-btn')?.addEventListener('click', () => {
      addMacroForm.hidden = true;
    });

    addMacroForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const label = macroLabelInput.value.trim();
      const value = macroValueInput.value.trim();
      if (!label || !value) return;
      const kind = macroKindSelect.value === 'text' ? 'text' : 'combo';
      customMacros.push({
        id: `custom-${Date.now()}`,
        label,
        kind,
        value,
        appendEnter: kind === 'text' ? macroEnterChk.checked : undefined,
      });
      saveCustomMacros(customMacros);
      macroLabelInput.value = '';
      macroValueInput.value = '';
      addMacroForm.hidden = true;
      renderMacros();
    });

    renderMacros();
  }

  // Wire all keycaps (both portrait and landscape)
  const capsLed = root.querySelector<HTMLElement>('#caps-led');

  const refreshModifierVisuals = () => {
    root.querySelectorAll<HTMLButtonElement>('.mod-key').forEach((btn) => {
      const k = btn.dataset.key ?? '';
      const active = Boolean(latched[k]);
      btn.classList.toggle('bg-primary', active);
      btn.classList.toggle('text-on-primary', active);
      btn.classList.toggle('border-primary', active);
      btn.classList.toggle('bg-surface-muted', !active);
      btn.classList.toggle('text-on-surface', !active);
      btn.classList.toggle('border-outline-strong', !active);
    });
  };

  const WIN_LONG_PRESS_MS = 350;
  const activeHoldStoppers = new Set<() => void>();

  const stopAllHolds = () => {
    activeHoldStoppers.forEach((fn) => fn());
  };

  window.addEventListener('blur', stopAllHolds);
  const onVisibilityChange = () => {
    if (document.hidden) stopAllHolds();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  root.querySelectorAll<HTMLButtonElement>('.keycap').forEach((btn) => {
    const rawKey = btn.dataset.key;
    if (!rawKey) return;

    const isModifier = MODIFIER_KEYS.has(rawKey);
    const isWinKey = rawKey === 'WIN';
    const isRepeatable = !isModifier && !isWinKey && rawKey !== 'CAPS' && !rawKey.includes('+');

    let releaseTimer: number | null = null;
    let holdDelayTimer: number | null = null;
    let holdRepeatTimer: number | null = null;
    let winLongPressTimer: number | null = null;
    let activePointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let downAt = 0;
    let didRepeat = false;
    let didWinLatch = false;
    let cancelledByMove = false;
    let modsUsedDuringHold = false;

    const showPressed = () => {
      if (releaseTimer !== null) {
        window.clearTimeout(releaseTimer);
        releaseTimer = null;
      }
      downAt = Date.now();
      btn.classList.add('key-pressed');
    };

    const clearPressed = () => {
      const elapsed = Date.now() - downAt;
      const wait = Math.max(0, 95 - elapsed);
      if (wait === 0) {
        btn.classList.remove('key-pressed');
      } else {
        if (releaseTimer !== null) window.clearTimeout(releaseTimer);
        releaseTimer = window.setTimeout(() => {
          btn.classList.remove('key-pressed');
          releaseTimer = null;
        }, wait);
      }
    };

    const clearHoldTimers = () => {
      if (holdDelayTimer !== null) {
        window.clearTimeout(holdDelayTimer);
        holdDelayTimer = null;
      }
      if (holdRepeatTimer !== null) {
        window.clearInterval(holdRepeatTimer);
        holdRepeatTimer = null;
      }
      if (winLongPressTimer !== null) {
        window.clearTimeout(winLongPressTimer);
        winLongPressTimer = null;
      }
    };

    const unlatchAllMods = () => {
      Object.keys(latched).forEach((k) => (latched[k] = false));
      refreshModifierVisuals();
    };

    const fireKey = (keepModsLatched: boolean): boolean => {
      if (isModifier) {
        latched[rawKey] = !latched[rawKey];
        refreshModifierVisuals();
        return true;
      }

      if (isWinKey && latched.WIN) {
        latched.WIN = false;
        refreshModifierVisuals();
        return true;
      }

      if (rawKey === 'CAPS' && capsLed) {
        capsOn = !capsOn;
        capsLed.classList.toggle('bg-primary', capsOn);
        capsLed.classList.toggle('bg-surface-muted', !capsOn);
      }

      if (rawKey.includes('+')) {
        const combo = rawKey.split('+').map(mapDataKeyToProtocol);
        return connectionManager.sendEvent({ type: 'key_combo', keys: combo });
      }

      const activeMods = Object.entries(latched)
        .filter(([, on]) => on)
        .map(([k]) => mapDataKeyToProtocol(k));

      const protoKey = mapDataKeyToProtocol(rawKey);
      if (activeMods.length > 0) {
        const ok = connectionManager.sendEvent({
          type: 'key_combo',
          keys: [...activeMods, protoKey],
        });
        if (keepModsLatched) {
          modsUsedDuringHold = true;
        } else {
          unlatchAllMods();
        }
        return ok;
      }
      return connectionManager.sendEvent({ type: 'key_press', key: protoKey });
    };

    const cancelHold = () => {
      clearHoldTimers();
      btn.classList.remove('key-pressed');
      if (modsUsedDuringHold) {
        modsUsedDuringHold = false;
        unlatchAllMods();
      }
      activePointerId = null;
      didRepeat = false;
      didWinLatch = false;
      cancelledByMove = true;
    };
    activeHoldStoppers.add(cancelHold);

    btn.addEventListener('pointerdown', (e) => {
      if (activePointerId !== null) return;
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      didRepeat = false;
      didWinLatch = false;
      cancelledByMove = false;
      modsUsedDuringHold = false;
      showPressed();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {}

      if (isWinKey) {
        // Short tap sends normal Win key (Start Menu); long press latches Win for combinations
        if (!latched.WIN) {
          winLongPressTimer = window.setTimeout(() => {
            winLongPressTimer = null;
            if (cancelledByMove || activePointerId === null) return;
            didWinLatch = true;
            latched.WIN = true;
            refreshModifierVisuals();
            const settings = getAppSettings();
            if (settings.hapticsEnabled) {
              triggerHaptic(Math.min(60, settings.hapticMs + 14));
            }
          }, WIN_LONG_PRESS_MS);
        }
      } else if (isRepeatable) {
        const settings = getAppSettings();
        holdDelayTimer = window.setTimeout(() => {
          holdDelayTimer = null;
          if (cancelledByMove || activePointerId === null) return;
          didRepeat = true;
          if (!fireKey(true)) {
            cancelHold();
            return;
          }
          holdRepeatTimer = window.setInterval(() => {
            if (cancelledByMove || activePointerId === null) {
              clearHoldTimers();
              return;
            }
            if (!fireKey(true)) {
              cancelHold();
            }
          }, settings.holdRepeatMs);
        }, settings.holdDelayMs);
      }
    });

    btn.addEventListener('pointermove', (e) => {
      if (e.pointerId !== activePointerId) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 20) {
        cancelHold();
      }
    });

    btn.addEventListener('pointerup', (e) => {
      if (e.pointerId !== activePointerId) return;
      clearHoldTimers();
      clearPressed();
      const shouldSendSingle = !cancelledByMove && !didRepeat && !didWinLatch;
      const shouldUnlatch = modsUsedDuringHold;
      activePointerId = null;
      didRepeat = false;
      didWinLatch = false;
      modsUsedDuringHold = false;

      if (shouldUnlatch) {
        unlatchAllMods();
      } else if (shouldSendSingle) {
        fireKey(false);
      }
    });

    btn.addEventListener('pointercancel', (e) => {
      if (e.pointerId !== activePointerId) return;
      cancelHold();
    });
  });

  return () => {
    stopAllHolds();
    window.removeEventListener('blur', stopAllHolds);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    const r = root as HTMLElement & { __kbSwipeCleanup?: () => void };
    r.__kbSwipeCleanup?.();
    delete r.__kbSwipeCleanup;
  };
}
