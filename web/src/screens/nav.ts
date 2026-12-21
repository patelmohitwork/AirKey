import { ScreenRoute } from '../types/protocol';

export function renderBottomNav(active: 'keyboard' | 'mouse' | 'connect'): string {
  const itemClass = (isActive: boolean) =>
    isActive
      ? 'nav-tab flex flex-col items-center justify-center gap-gutter-xs py-gutter-md bg-primary text-on-primary transition-colors duration-state-change ease-state-change'
      : 'nav-tab flex flex-col items-center justify-center gap-gutter-xs py-gutter-md text-on-surface-muted transition-colors duration-state-change ease-state-change hover:text-on-surface';

  return `
    <nav aria-label="Primary navigation" class="sticky bottom-0 z-20 bg-surface border-t border-outline">
      <div class="w-full">
        <div role="tablist" aria-label="Primary navigation" class="grid grid-cols-3">
          <button type="button" data-route="keyboard" role="tab" aria-selected="${active === 'keyboard'}" class="${itemClass(active === 'keyboard')}">
            <span class="material-symbols-outlined text-title-sm" aria-hidden="true">keyboard</span>
            <span class="font-label text-label-sm">Keyboard</span>
          </button>
          <button type="button" data-route="mouse" role="tab" aria-selected="${active === 'mouse'}" class="${itemClass(active === 'mouse')}">
            <span class="material-symbols-outlined text-title-sm" aria-hidden="true">mouse</span>
            <span class="font-label text-label-sm">Mouse</span>
          </button>
          <button type="button" data-route="connect" role="tab" aria-selected="${active === 'connect'}" class="${itemClass(active === 'connect')}">
            <span class="material-symbols-outlined text-title-sm" aria-hidden="true">qr_code_2</span>
            <span class="font-label text-label-sm">Connect</span>
          </button>
        </div>
      </div>
    </nav>
  `;
}

export function bindBottomNav(container: HTMLElement, navigate: (route: ScreenRoute) => void): void {
  container.querySelectorAll<HTMLButtonElement>('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const route = btn.dataset.route as ScreenRoute | undefined;
      if (route) navigate(route);
    });
  });
}
