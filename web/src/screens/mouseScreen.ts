import { renderLogoMark } from '../components/logo';
import { connectionManager } from '../transport/connectionManager';
import { MouseButton, ScreenRoute } from '../types/protocol';
import { bindBottomNav, renderBottomNav } from './nav';

export function mountMouseScreen(
  root: HTMLElement,
  landscape: boolean,
  navigate: (route: ScreenRoute) => void
): () => void {
  let speed = 1.8;
  let dragLock = false;

  if (landscape) {
    root.innerHTML = `
      <div class="h-screen w-screen bg-ground flex flex-col p-gutter-xs overflow-hidden">
        <main class="w-full h-full flex flex-col gap-gutter-xs">
          <!-- Top Utility & Speed Control Bar -->
          <header class="flex items-center justify-between gap-gutter-sm">
            <div class="flex items-center gap-gutter-sm">
              <div class="bg-surface border border-outline rounded-sm px-gutter-sm py-gutter-xs flex items-center gap-gutter-sm">
                <span class="font-mono text-mono-sm text-on-surface-muted uppercase">Speed</span>
                <span id="speed-readout" class="font-mono text-mono-md text-on-surface tabular-nums">1.8x</span>
                <div class="flex items-center gap-gutter-xs">
                  <button type="button" id="speed-down-btn" aria-label="Decrease pointer speed" class="inline-flex items-center justify-center w-8 h-8 bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm hover:bg-surface-muted active:scale-95">
                    <span class="material-symbols-outlined text-label-lg" aria-hidden="true">remove</span>
                  </button>
                  <button type="button" id="speed-up-btn" aria-label="Increase pointer speed" class="inline-flex items-center justify-center w-8 h-8 bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm hover:bg-surface-muted active:scale-95">
                    <span class="material-symbols-outlined text-label-lg" aria-hidden="true">add</span>
                  </button>
                </div>
              </div>

              <button type="button" id="drag-lock-btn" aria-pressed="false" class="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-sm hover:bg-surface-muted active:scale-95">
                <span class="material-symbols-outlined text-label-lg" aria-hidden="true">back_hand</span>
                <span>Drag Lock</span>
              </button>
            </div>

            <div class="bg-surface border border-outline rounded-sm px-gutter-sm py-gutter-xs flex items-center gap-gutter-sm">
              ${renderLogoMark(20)}
              <div class="inline-flex items-center gap-gutter-xs bg-ground border border-outline rounded-xs p-0.5">
                <button type="button" id="fs-tab-kb" class="px-gutter-sm py-0.5 bg-transparent text-on-surface-muted hover:text-on-surface rounded-xs font-label text-[11px] font-semibold">Keyboard</button>
                <button type="button" id="fs-tab-mouse" class="px-gutter-sm py-0.5 bg-primary text-on-primary rounded-xs font-label text-[11px] font-semibold">Mouse</button>
              </div>
            </div>

            <button type="button" id="exit-mouse-fs" class="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-sm hover:bg-surface-muted active:scale-95">
              <span class="material-symbols-outlined text-label-lg" aria-hidden="true">close_fullscreen</span>
              <span>Exit Fullscreen</span>
            </button>
          </header>

          <!-- Fullscreen Landscape Trackpad Deck -->
          <section aria-label="Full landscape trackpad" class="relative flex-1 bg-surface border border-outline rounded-sm p-gutter-xs select-none flex flex-col">
            <span aria-hidden="true" class="pointer-events-none absolute top-0 left-0 w-2.5 h-2.5 border-t-2 border-l-2 border-primary"></span>
            <span aria-hidden="true" class="pointer-events-none absolute top-0 right-0 w-2.5 h-2.5 border-t-2 border-r-2 border-primary"></span>
            <span aria-hidden="true" class="pointer-events-none absolute bottom-0 left-0 w-2.5 h-2.5 border-b-2 border-l-2 border-primary"></span>
            <span aria-hidden="true" class="pointer-events-none absolute bottom-0 right-0 w-2.5 h-2.5 border-b-2 border-r-2 border-primary"></span>

            <div class="flex-1 grid grid-cols-[1fr_56px_168px] gap-gutter-sm h-full">
              <div id="trackpad-surface" role="region" aria-label="Multi-touch trackpad" class="bg-ground border border-outline rounded-sm p-gutter-lg flex flex-col items-center justify-center text-center gap-gutter-md touch-none">
                <span class="font-mono text-mono-sm text-on-surface-muted uppercase">WIDE TRACKPAD · X/Y HID</span>
                <div class="w-14 h-14 rounded-full bg-surface-raised border border-outline flex items-center justify-center">
                  <span class="material-symbols-outlined text-display-lg-mobile text-on-surface-muted" aria-hidden="true">fingerprint</span>
                </div>
                <div class="flex flex-col gap-gutter-xs max-w-[300px]">
                  <p class="font-body text-body-md text-on-surface text-pretty">Hold Left Click + Drag Pad to Select Text</p>
                  <p class="font-mono text-mono-sm text-on-surface-muted text-pretty">1-Finger Move / Tap · 2-Finger Scroll / Right Tap</p>
                </div>
              </div>

              <!-- Vertical Scroll Rail -->
              <div class="bg-ground border border-outline rounded-sm py-gutter-sm flex flex-col items-center justify-between">
                <button type="button" id="scroll-up-btn" aria-label="Scroll up" class="w-10 h-10 inline-flex items-center justify-center bg-surface-raised text-on-surface-raised border border-outline rounded-xs hover:bg-surface-muted active:bg-primary active:text-on-primary">
                  <span class="material-symbols-outlined text-title-sm" aria-hidden="true">keyboard_arrow_up</span>
                </button>
                <div id="scroll-rail" class="flex-1 w-full flex flex-col items-center justify-center gap-gutter-sm touch-none">
                  <span class="w-4 h-px bg-outline-strong"></span>
                  <span class="font-mono text-mono-sm text-on-surface-muted uppercase">SCR</span>
                  <span class="w-4 h-px bg-outline-strong"></span>
                </div>
                <button type="button" id="scroll-down-btn" aria-label="Scroll down" class="w-10 h-10 inline-flex items-center justify-center bg-surface-raised text-on-surface-raised border border-outline rounded-xs hover:bg-surface-muted active:bg-primary active:text-on-primary">
                  <span class="material-symbols-outlined text-title-sm" aria-hidden="true">keyboard_arrow_down</span>
                </button>
              </div>

              <!-- Right-Side Hardware Click Deck -->
              <div aria-label="Mouse click buttons" class="flex flex-col gap-gutter-xs">
                <button type="button" data-btn="left" class="mouse-hw-btn flex-1 bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm flex items-center justify-center touch-none">
                  <span class="font-label text-label-lg">Left Click</span>
                </button>
                <button type="button" data-btn="middle" class="mouse-hw-btn h-12 bg-ground text-on-surface border border-outline-strong rounded-sm flex items-center justify-center touch-none">
                  <span class="font-label text-label-sm">Mid</span>
                </button>
                <button type="button" data-btn="right" class="mouse-hw-btn flex-1 bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm flex items-center justify-center touch-none">
                  <span class="font-label text-label-lg">Right Click</span>
                </button>
              </div>
            </div>
          </section>
        </main>
      </div>
    `;

    root.querySelector('#fs-tab-kb')?.addEventListener('click', () => navigate('keyboard-landscape'));
    root.querySelector('#exit-mouse-fs')?.addEventListener('click', () => {
      try {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      } catch {}
      navigate('mouse');
    });

    // Swipe right to return to Keyboard fullscreen:
    // Works via left-edge swipe, header/frame swipe, OR 3-finger swipe anywhere (so 1-finger cursor move isn't interrupted)
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeEligible = false;
    const onTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      const inTrackpad = Boolean(target?.closest('#trackpad-surface'));
      const t = e.touches[0];
      if (!t) return;
      const fromLeftEdge = t.clientX <= 64;
      if (e.touches.length >= 3 || !inTrackpad || fromLeftEdge) {
        swipeStartX = t.clientX;
        swipeStartY = t.clientY;
        swipeEligible = true;
      } else {
        swipeEligible = false;
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!swipeEligible || e.changedTouches.length === 0) return;
      swipeEligible = false;
      const dx = e.changedTouches[0].clientX - swipeStartX;
      const dy = e.changedTouches[0].clientY - swipeStartY;
      if (dx > 70 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        navigate('keyboard-landscape');
      }
    };
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchend', onTouchEnd, { passive: true });
    (root as HTMLElement & { __mouseSwipeCleanup?: () => void }).__mouseSwipeCleanup = () => {
      root.removeEventListener('touchstart', onTouchStart);
      root.removeEventListener('touchend', onTouchEnd);
    };
  } else {
    root.innerHTML = `
      <div class="min-h-screen w-full md:max-w-[430px] md:mx-auto flex flex-col justify-between bg-ground">
        <main class="flex-1 px-gutter-lg py-gutter-md flex flex-col gap-gutter-md">
          <!-- Pointer Speed & Drag Lock Bar -->
          <section class="bg-surface border border-outline rounded-sm px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm">
            <div class="flex items-center gap-gutter-sm">
              <span class="font-mono text-mono-sm text-on-surface-muted uppercase">Speed</span>
              <span id="speed-readout" class="font-mono text-mono-md text-on-surface tabular-nums">1.8x</span>
              <div class="flex items-center gap-gutter-xs">
                <button type="button" id="speed-down-btn" aria-label="Decrease pointer speed" class="inline-flex items-center justify-center w-9 h-9 bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm hover:bg-surface-muted active:scale-95">
                  <span class="material-symbols-outlined text-title-sm" aria-hidden="true">remove</span>
                </button>
                <button type="button" id="speed-up-btn" aria-label="Increase pointer speed" class="inline-flex items-center justify-center w-9 h-9 bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm hover:bg-surface-muted active:scale-95">
                  <span class="material-symbols-outlined text-title-sm" aria-hidden="true">add</span>
                </button>
              </div>
            </div>

            <div class="flex items-center gap-gutter-xs">
              <button type="button" id="drag-lock-btn" aria-pressed="false" class="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-sm hover:bg-surface-muted active:scale-95">
                <span class="material-symbols-outlined text-label-lg" aria-hidden="true">back_hand</span>
                <span>Drag Lock</span>
              </button>
              <button type="button" id="enter-mouse-fs" aria-label="Fullscreen Trackpad" class="inline-flex items-center justify-center w-9 h-9 bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm hover:bg-surface-muted active:scale-95">
                <span class="material-symbols-outlined text-title-sm" aria-hidden="true">open_in_full</span>
              </button>
            </div>
          </section>

          <!-- Trackpad + Dedicated Scroll Strip -->
          <section class="flex-1 grid grid-cols-[1fr_52px] gap-gutter-sm min-h-[420px]">
            <div id="trackpad-surface" role="region" aria-label="Multi-touch trackpad" class="relative bg-surface border border-outline rounded-sm p-gutter-lg flex flex-col items-center justify-center text-center gap-gutter-md select-none touch-none">
              <span aria-hidden="true" class="pointer-events-none absolute top-0 left-0 w-2.5 h-2.5 border-t-2 border-l-2 border-primary"></span>
              <span aria-hidden="true" class="pointer-events-none absolute top-0 right-0 w-2.5 h-2.5 border-t-2 border-r-2 border-primary"></span>
              <span aria-hidden="true" class="pointer-events-none absolute bottom-0 left-0 w-2.5 h-2.5 border-b-2 border-l-2 border-primary"></span>
              <span aria-hidden="true" class="pointer-events-none absolute bottom-0 right-0 w-2.5 h-2.5 border-b-2 border-r-2 border-primary"></span>

              <div class="inline-flex items-center gap-gutter-xs">
                ${renderLogoMark(20)}
                <span class="font-mono text-mono-sm text-on-surface-muted uppercase">TRACKPAD · X/Y HID</span>
              </div>
              <div class="w-14 h-14 rounded-full bg-surface-raised border border-outline flex items-center justify-center">
                <span class="material-symbols-outlined text-display-lg-mobile text-on-surface-muted" aria-hidden="true">fingerprint</span>
              </div>
              <div class="flex flex-col gap-gutter-xs max-w-[220px]">
                <p class="font-body text-body-md text-on-surface text-pretty">Hold Left Click + Drag Pad to Select Text</p>
                <p class="font-mono text-mono-sm text-on-surface-muted text-pretty">1-Finger Move / Tap · 2-Finger Scroll / Right Tap</p>
              </div>
            </div>

            <div class="bg-surface border border-outline rounded-sm py-gutter-sm flex flex-col items-center justify-between">
              <button type="button" id="scroll-up-btn" aria-label="Scroll up" class="w-10 h-10 inline-flex items-center justify-center bg-surface-raised text-on-surface-raised border border-outline rounded-xs hover:bg-surface-muted active:bg-primary active:text-on-primary">
                <span class="material-symbols-outlined text-title-sm" aria-hidden="true">keyboard_arrow_up</span>
              </button>
              <div id="scroll-rail" class="flex-1 w-full flex flex-col items-center justify-center gap-gutter-sm touch-none">
                <span class="w-4 h-px bg-outline-strong"></span>
                <span class="font-mono text-mono-sm text-on-surface-muted uppercase">SCR</span>
                <span class="w-4 h-px bg-outline-strong"></span>
              </div>
              <button type="button" id="scroll-down-btn" aria-label="Scroll down" class="w-10 h-10 inline-flex items-center justify-center bg-surface-raised text-on-surface-raised border border-outline rounded-xs hover:bg-surface-muted active:bg-primary active:text-on-primary">
                <span class="material-symbols-outlined text-title-sm" aria-hidden="true">keyboard_arrow_down</span>
              </button>
            </div>
          </section>

          <!-- Hardware Mouse Click Buttons -->
          <section aria-label="Mouse click buttons" class="grid grid-cols-[1fr_76px_1fr] gap-gutter-sm">
            <button type="button" data-btn="left" class="mouse-hw-btn min-h-[56px] bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm flex items-center justify-center touch-none">
              <span class="font-label text-label-lg">Left Click</span>
            </button>
            <button type="button" data-btn="middle" class="mouse-hw-btn min-h-[56px] bg-surface text-on-surface border border-outline-strong rounded-sm flex items-center justify-center touch-none">
              <span class="font-label text-label-lg">Mid</span>
            </button>
            <button type="button" data-btn="right" class="mouse-hw-btn min-h-[56px] bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm flex items-center justify-center touch-none">
              <span class="font-label text-label-lg">Right Click</span>
            </button>
          </section>
        </main>

        ${renderBottomNav('mouse')}
      </div>
    `;

    bindBottomNav(root, navigate);
    root.querySelector('#enter-mouse-fs')?.addEventListener('click', () => navigate('mouse-landscape'));
  }

  // Speed & Drag Lock
  const speedReadout = root.querySelector<HTMLElement>('#speed-readout')!;

  root.querySelector('#speed-down-btn')?.addEventListener('click', () => {
    speed = Math.max(0.4, +(speed - 0.2).toFixed(1));
    speedReadout.textContent = `${speed.toFixed(1)}x`;
  });
  root.querySelector('#speed-up-btn')?.addEventListener('click', () => {
    speed = Math.min(4.0, +(speed + 0.2).toFixed(1));
    speedReadout.textContent = `${speed.toFixed(1)}x`;
  });

  const dragLockBtn = root.querySelector<HTMLButtonElement>('#drag-lock-btn')!;
  dragLockBtn.addEventListener('click', () => {
    dragLock = !dragLock;
    dragLockBtn.setAttribute('aria-pressed', String(dragLock));
    dragLockBtn.classList.toggle('bg-primary', dragLock);
    dragLockBtn.classList.toggle('text-on-primary', dragLock);
    dragLockBtn.classList.toggle('border-primary', dragLock);
    dragLockBtn.classList.toggle('bg-surface-raised', !dragLock);
    dragLockBtn.classList.toggle('text-on-surface-raised', !dragLock);
    dragLockBtn.classList.toggle('border-outline-strong', !dragLock);
    connectionManager.sendEvent({ type: dragLock ? 'mouse_down' : 'mouse_up', button: 'left' });
  });

  // Trackpad pointer & multi-touch handling
  const trackpad = root.querySelector<HTMLDivElement>('#trackpad-surface')!;
  const activePointers = new Map<number, { x: number; y: number }>();
  let downTime = 0;
  let maxPointers = 0;
  let moved = false;
  let lastTapTime = 0;

  trackpad.addEventListener('pointerdown', (e) => {
    trackpad.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 1) {
      downTime = Date.now();
      moved = false;
      maxPointers = 1;
    } else {
      maxPointers = Math.max(maxPointers, activePointers.size);
    }
  });

  trackpad.addEventListener('pointermove', (e) => {
    const prev = activePointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    const dist = Math.hypot(dx, dy);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (dist < 0.5) return;
    if (dist > 3) moved = true;

    if (activePointers.size >= 2) {
      connectionManager.sendEvent({
        type: 'mouse_scroll',
        dx: Math.round(dx * 0.25),
        dy: Math.round(-dy * 0.25),
      });
    } else {
      connectionManager.sendEvent({
        type: 'mouse_move',
        dx: dx * speed,
        dy: dy * speed,
      });
    }
  });

  const handlePointerUp = (e: PointerEvent) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) {
      const dur = Date.now() - downTime;
      if (!moved && dur < 240) {
        if (maxPointers >= 2) {
          connectionManager.sendEvent({ type: 'mouse_click', button: 'right', count: 1 });
        } else {
          const now = Date.now();
          const isDouble = now - lastTapTime < 260;
          lastTapTime = now;
          connectionManager.sendEvent({
            type: 'mouse_click',
            button: 'left',
            count: isDouble ? 2 : 1,
          });
        }
      }
    }
  };
  trackpad.addEventListener('pointerup', handlePointerUp);
  trackpad.addEventListener('pointercancel', handlePointerUp);

  // Scroll buttons & drag rail
  root.querySelector('#scroll-up-btn')?.addEventListener('click', () => {
    connectionManager.sendEvent({ type: 'mouse_scroll', dx: 0, dy: 3 });
  });
  root.querySelector('#scroll-down-btn')?.addEventListener('click', () => {
    connectionManager.sendEvent({ type: 'mouse_scroll', dx: 0, dy: -3 });
  });

  const scrollRail = root.querySelector<HTMLDivElement>('#scroll-rail');
  if (scrollRail) {
    let railY: number | null = null;
    scrollRail.addEventListener('pointerdown', (e) => {
      scrollRail.setPointerCapture(e.pointerId);
      railY = e.clientY;
    });
    scrollRail.addEventListener('pointermove', (e) => {
      if (railY === null) return;
      const dy = e.clientY - railY;
      if (Math.abs(dy) > 4) {
        connectionManager.sendEvent({ type: 'mouse_scroll', dx: 0, dy: Math.round(-dy * 0.25) });
        railY = e.clientY;
      }
    });
    scrollRail.addEventListener('pointerup', () => (railY = null));
    scrollRail.addEventListener('pointercancel', () => (railY = null));
  }

  // Holdable hardware mouse buttons (allows holding Left Click + dragging trackpad for text selection)
  root.querySelectorAll<HTMLButtonElement>('.mouse-hw-btn').forEach((btn) => {
    const buttonName = (btn.dataset.btn as MouseButton) ?? 'left';
    const setPressed = (down: boolean) => {
      btn.classList.toggle('bg-primary', down);
      btn.classList.toggle('text-on-primary', down);
      btn.classList.toggle('bg-surface-raised', !down);
      btn.classList.toggle('text-on-surface-raised', !down);
    };

    btn.addEventListener('pointerdown', (e) => {
      btn.setPointerCapture(e.pointerId);
      setPressed(true);
      connectionManager.sendEvent({ type: 'mouse_down', button: buttonName });
    });

    const release = () => {
      setPressed(false);
      connectionManager.sendEvent({ type: 'mouse_up', button: buttonName });
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
  });

  return () => {
    const r = root as HTMLElement & { __mouseSwipeCleanup?: () => void };
    r.__mouseSwipeCleanup?.();
    delete r.__mouseSwipeCleanup;
  };
}
