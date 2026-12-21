export function renderLogoMark(sizePx = 28): string {
  return `
    <img
      src="/logo.png"
      alt="Air Key"
      width="${sizePx}"
      height="${sizePx}"
      style="width:${sizePx}px;height:${sizePx}px;"
      class="shrink-0 rounded-sm border border-outline object-cover"
    />
  `;
}

export function renderBrandLockup(sizePx = 30): string {
  return `
    <div class="inline-flex items-center gap-gutter-sm shrink-0">
      ${renderLogoMark(sizePx)}
      <div class="flex flex-col leading-none">
        <span class="font-display text-title-sm uppercase tracking-wider text-on-ground">Air Key</span>
        <span class="font-mono text-[10px] tracking-widest uppercase text-primary">REMOTE</span>
      </div>
    </div>
  `;
}
