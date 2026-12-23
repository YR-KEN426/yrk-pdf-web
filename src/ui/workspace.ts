import type { TranslationKey } from '../i18n';
import type { OpenedPdf } from '../pdf/open';
import { createAsk } from './ask';
import { createPageGrid, type PageGrid } from './page-grid';
import { createSave } from './save-flow';
import { Unsaved } from './unsaved';

export interface Workspace {
  /** Shows the file. Asks first when that would drop work, and closes the new file if the user keeps the old one. */
  open(pdf: OpenedPdf): Promise<void>;
  /** Updates text that depends on the open file. */
  refresh(): void;
}

export function setupWorkspace(translate: (key: TranslationKey) => string): Workspace {
  const home = document.querySelector<HTMLElement>('#home')!;
  const workspace = document.querySelector<HTMLElement>('#workspace')!;
  const name = document.querySelector<HTMLElement>('#file-name')!;
  const count = document.querySelector<HTMLElement>('#page-count')!;
  const saveButton = document.querySelector<HTMLButtonElement>('#save-file')!;
  const saveStatus = document.querySelector<HTMLElement>('#save-status')!;
  const largeImage = document.querySelector<HTMLElement>('#large-image')!;
  const ask = createAsk(translate);
  const save = createSave(ask, translate);
  // Step 4 sets `changed` when a tool edits the pages.
  const unsaved = new Unsaved(document.querySelector<HTMLElement>('#unsaved')!);
  let current: OpenedPdf | undefined;
  let grid: PageGrid | undefined;
  let saving: AbortController | undefined;

  function refresh(): void {
    const pages = current?.document.numPages;
    count.textContent = pages === undefined ? '' : translate(pages === 1 ? 'pageCountOne' : 'pageCount').replace('{n}', String(pages));
    grid?.refresh();
  }

  function setStatus(key: TranslationKey | undefined): void {
    if (key) saveStatus.dataset.i18n = key; // Lets a language change translate it again.
    else delete saveStatus.dataset.i18n;
    saveStatus.textContent = key ? translate(key) : '';
  }

  function show(pdf: OpenedPdf | undefined): void {
    saving?.abort();
    saving = undefined;
    saveButton.removeAttribute('aria-disabled');
    setStatus(undefined);
    unsaved.changed = false;
    grid?.dispose();
    grid = undefined;
    const previous = current;
    current = pdf;
    home.hidden = pdf !== undefined;
    workspace.hidden = pdf === undefined;
    document.body.classList.toggle('working', pdf !== undefined);
    // Never put the name in the address or the page title: the browser history keeps both.
    name.textContent = pdf?.file.name ?? '';
    largeImage.hidden = true;
    void pdf?.oversizedImage.then(() => { if (current === pdf) largeImage.hidden = false; });
    if (pdf) grid = createPageGrid(pdf, translate);
    refresh();
    void previous?.close();
    window.scrollTo(0, 0);
  }

  async function mayDrop(): Promise<boolean> {
    return !unsaved.changed || ask({ title: 'discardTitle', details: ['discardDetail'], confirm: 'discard' });
  }

  saveButton.addEventListener('click', async () => {
    if (!current || saving) return;
    const controller = saving = new AbortController();
    saveButton.setAttribute('aria-disabled', 'true'); // Unlike `disabled`, this keeps the focus.
    setStatus('saving');
    const saved = await save(current, { signal: controller.signal });
    if (saving !== controller) return; // The file was closed or replaced meanwhile.
    saving = undefined;
    saveButton.removeAttribute('aria-disabled');
    setStatus(saved ? 'saved' : undefined);
    if (saved) unsaved.changed = false;
  });

  document.querySelector('#close-file')!.addEventListener('click', async () => {
    if (!await mayDrop()) return;
    show(undefined);
    document.querySelector<HTMLElement>('#choose-files')!.focus();
  });

  return {
    async open(pdf) {
      if (!await mayDrop()) return void pdf.close();
      show(pdf);
      name.focus();
    },
    refresh,
  };
}
