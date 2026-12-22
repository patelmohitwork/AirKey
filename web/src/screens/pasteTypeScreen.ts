import { renderLogoMark } from '../components/logo';
import { connectionManager } from '../transport/connectionManager';
import { ScreenRoute } from '../types/protocol';

const STORAGE_KEY = 'airkey_recent_payloads';
const DEFAULT_SNIPPETS = [
  'git status -sb',
  'sudo systemctl restart nginx',
  'ssh dev@192.168.1.42',
];

function loadSnippets(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed.slice(0, 5);
    }
  } catch {}
  return DEFAULT_SNIPPETS;
}

function saveSnippet(text: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const current = loadSnippets().filter((s) => s !== trimmed);
  current.unshift(trimmed);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current.slice(0, 5)));
  } catch {}
}

export function mountPasteTypeScreen(
  root: HTMLElement,
  navigate: (route: ScreenRoute) => void
): () => void {
  const snippets = loadSnippets();

  root.innerHTML = `
    <div class="min-h-screen w-full md:max-w-[430px] md:mx-auto flex flex-col bg-ground">
      <!-- Contextual Task Header -->
      <header class="sticky top-0 z-20 bg-surface border-b border-outline px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-sm">
        <button type="button" id="back-to-keyboard" class="inline-flex items-center gap-gutter-xs text-on-surface-muted hover:text-on-surface font-label text-label-sm">
          <span class="material-symbols-outlined text-title-sm" aria-hidden="true">arrow_back</span>
          <span>Keyboard</span>
        </button>

        <div class="inline-flex items-center gap-gutter-sm">
          ${renderLogoMark(24)}
          <h1 class="font-display text-headline-md uppercase text-on-ground">Paste &amp; Type</h1>
        </div>

        <button type="button" id="clear-buffer-btn" class="font-mono text-mono-sm text-on-surface-muted hover:text-on-surface uppercase">
          <span>Clear</span>
        </button>
      </header>

      <!-- Main Text Buffer & Quick Snippets -->
      <main class="flex-1 px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
        <!-- Text Buffer Card with HUD Corner Reticles -->
        <section class="relative bg-surface border border-outline rounded-sm p-gutter-lg flex flex-col gap-gutter-md">
          <span aria-hidden="true" class="pointer-events-none absolute top-0 left-0 w-2 h-2 border-t-2 border-l-2 border-primary"></span>
          <span aria-hidden="true" class="pointer-events-none absolute top-0 right-0 w-2 h-2 border-t-2 border-r-2 border-primary"></span>
          <span aria-hidden="true" class="pointer-events-none absolute bottom-0 left-0 w-2 h-2 border-b-2 border-l-2 border-primary"></span>
          <span aria-hidden="true" class="pointer-events-none absolute bottom-0 right-0 w-2 h-2 border-b-2 border-r-2 border-primary"></span>

          <div class="flex items-center justify-between gap-gutter-sm">
            <span class="font-mono text-mono-sm text-on-surface-muted uppercase">TEXT BUFFER</span>
            <span role="status" class="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs bg-success-surface text-on-success-surface border border-outline rounded-xs font-mono text-mono-sm uppercase">
              <span class="material-symbols-outlined text-label-sm" aria-hidden="true">lock</span>
              <span>AES-256-GCM</span>
            </span>
          </div>

          <textarea id="paste-buffer-input" rows="5" placeholder="Type or paste text, commands, or URLs to send directly to your laptop..." class="w-full bg-ground text-on-ground border border-outline-strong rounded-sm p-gutter-md font-mono text-mono-md placeholder:text-on-surface-muted focus:border-primary focus:ring-0"></textarea>

          <div class="flex items-center justify-between gap-gutter-sm">
            <span id="char-count" class="font-mono text-mono-sm text-on-surface-muted tabular-nums">0 CHARS</span>
            <label class="inline-flex items-center gap-gutter-sm cursor-pointer">
              <input id="append-enter" type="checkbox" checked class="rounded-xs bg-ground border-outline-strong text-primary focus:ring-0" />
              <span class="font-label text-label-sm text-on-surface">Append Enter (↵)</span>
            </label>
          </div>

          <div class="flex flex-col gap-gutter-sm pt-gutter-xs">
            <button type="button" id="send-text-btn" class="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md bg-primary text-on-primary rounded-sm font-label text-label-lg transition-colors duration-key-press hover:bg-on-primary-tint active:scale-95">
              <span class="material-symbols-outlined text-title-sm" aria-hidden="true">send</span>
              <span>Send Text to Laptop</span>
            </button>

            <button type="button" id="paste-send-btn" class="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md bg-surface-raised text-on-surface-raised border border-outline-strong rounded-sm font-label text-label-lg transition-colors duration-key-press hover:bg-surface-muted active:scale-95">
              <span class="material-symbols-outlined text-title-sm" aria-hidden="true">content_paste_go</span>
              <span>Paste Clipboard &amp; Send</span>
            </button>

            <div class="flex items-center justify-center gap-gutter-xs pt-gutter-xs border-t border-outline">
              <span class="inline-block w-1.5 h-1.5 rounded-full bg-success shrink-0"></span>
              <span id="clip-status" class="font-mono text-mono-sm text-on-surface-muted uppercase">Auto Clipboard Sync Active</span>
            </div>
          </div>
        </section>

        <!-- Quick Command Snippets -->
        <section class="flex flex-col gap-gutter-sm">
          <h2 class="font-mono text-mono-sm text-on-surface-muted uppercase">Recent Payloads</h2>
          <div id="snippets-list" class="flex flex-col gap-gutter-xs">
            ${snippets
              .map(
                (s) => `
              <button type="button" data-snippet="${s.replace(/"/g, '&quot;')}" class="snippet-btn w-full bg-surface border border-outline rounded-sm px-gutter-md py-gutter-md flex items-center justify-between gap-gutter-sm text-left hover:bg-surface-raised transition-colors duration-key-press">
                <span class="font-mono text-mono-sm text-on-surface truncate">${s.replace(/</g, '&lt;')}</span>
                <span class="material-symbols-outlined text-label-lg text-on-surface-muted shrink-0" aria-hidden="true">north_west</span>
              </button>
            `
              )
              .join('')}
          </div>
        </section>
      </main>
    </div>
  `;

  const input = root.querySelector<HTMLTextAreaElement>('#paste-buffer-input')!;
  const charCount = root.querySelector<HTMLSpanElement>('#char-count')!;
  const appendEnter = root.querySelector<HTMLInputElement>('#append-enter')!;
  const clipStatus = root.querySelector<HTMLParagraphElement>('#clip-status')!;

  const showClipStatus = (msg: string, isError = false) => {
    clipStatus.textContent = msg;
    clipStatus.className = `font-mono text-mono-sm uppercase ${isError ? 'text-error' : 'text-success'}`;
  };

  const updateCount = () => {
    charCount.textContent = `${input.value.length} CHARS`;
  };

  const sendPayload = (text: string) => {
    if (!text) return;
    connectionManager.sendEvent({ type: 'text', text });
    if (appendEnter.checked) {
      connectionManager.sendEvent({ type: 'key_press', key: 'enter' });
    }
    saveSnippet(text);
  };

  root.querySelector('#back-to-keyboard')?.addEventListener('click', () => navigate('keyboard'));
  root.querySelector('#clear-buffer-btn')?.addEventListener('click', () => {
    input.value = '';
    updateCount();
  });

  input.addEventListener('input', updateCount);

  root.querySelector('#send-text-btn')?.addEventListener('click', () => {
    sendPayload(input.value);
    input.value = '';
    updateCount();
  });

  root.querySelector('#paste-send-btn')?.addEventListener('click', async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        input.value = clip;
        updateCount();
        sendPayload(clip);
      }
    } catch {
      input.focus();
    }
  });

  const unsubMsgs = connectionManager.subscribeMessages((data) => {
    if (data.type === 'clipboard_data') {
      const text = typeof data.text === 'string' ? data.text : '';
      if (text) {
        showClipStatus(`Synced ${text.length} chars from laptop`);
      }
    } else if (data.type === 'clipboard_ack') {
      if (data.ok) {
        showClipStatus('Synced phone clipboard to laptop');
      }
    }
  });

  root.querySelectorAll<HTMLButtonElement>('.snippet-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const snippet = btn.dataset.snippet ?? '';
      input.value = snippet;
      updateCount();
      sendPayload(snippet);
    });
  });

  return () => {
    unsubMsgs();
  };
}
