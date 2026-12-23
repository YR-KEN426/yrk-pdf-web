import type { TranslationKey } from '../i18n';
import type { OpenedPdf } from '../pdf/open';
import { createAsk } from './ask';
import { createPageGrid, type PageGrid } from './page-grid';
import { History, insert, move, pagesOf, rotate, type Pages } from './page-list';
import { createSave } from './save-flow';
import { askSplit } from './split-dialog';
import { Unsaved } from './unsaved';

export type Tool = 'merge' | 'split' | 'organize';

export interface Workspace {
  /** Shows the files as one list of pages. Asks first when that would drop work, and closes the new files if the user keeps the old ones. */
  open(pdfs: OpenedPdf[], tool?: Tool): Promise<void>;
  /** Puts the pages of more files after the selected ones, or at the end. */
  add(pdfs: OpenedPdf[]): void;
  /** Bytes of the files that are open now. */
  readonly size: number;
  /** Updates text that depends on the open files. */
  refresh(): void;
}

export function setupWorkspace(translate: (key: TranslationKey) => string): Workspace {
  const find = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
  const home = find('#home');
  const workspace = find('#workspace');
  const name = find('#file-name');
  const count = find('#page-count');
  const saveButton = find<HTMLButtonElement>('#save-file');
  const saveStatus = find('#save-status');
  const largeImage = find('#large-image');
  const undoButton = find<HTMLButtonElement>('#undo');
  const redoButton = find<HTMLButtonElement>('#redo');
  const tools = [...document.querySelectorAll<HTMLButtonElement>('[data-page-tool]')];
  const ask = createAsk(translate);
  const save = createSave(ask, translate);
  const unsaved = new Unsaved(find('#unsaved'));
  /** Every open file, also when undo may bring its pages back. */
  let files: OpenedPdf[] = [];
  let history: History | undefined;
  let grid: PageGrid | undefined;
  let saving: AbortController | undefined;

  function refresh(): void {
    const pages = history?.current.length;
    count.textContent = pages === undefined ? '' : translate(pages === 1 ? 'pageCountOne' : 'pageCount').replace('{n}', String(pages));
    // Never put the name in the address or the page title: the browser history keeps both.
    const others = files.length - 1;
    name.textContent = !files.length ? '' : others
      ? translate(others === 1 ? 'fileAndOther' : 'fileAndOthers').replace('{n}', String(others)).replace('{name}', files[0]!.file.name)
      : files[0]!.file.name;
    grid?.refresh();
  }

  function setStatus(key: TranslationKey | undefined, detail = ''): void {
    if (key) saveStatus.dataset.i18n = key; // Lets a language change translate it again.
    else delete saveStatus.dataset.i18n;
    saveStatus.textContent = key ? translate(key) + detail : '';
  }

  function updateTools(): void {
    if (!history || !grid) return;
    const chosen = grid.selected.size;
    const all = chosen === history.current.length;
    for (const button of tools) {
      const tool = button.dataset.pageTool;
      // A PDF needs at least one page.
      setDisabled(button, !chosen || (all && tool !== 'left' && tool !== 'right'));
    }
    setDisabled(undoButton, !history.canUndo);
    setDisabled(redoButton, !history.canRedo);
  }

  /** Unlike `disabled`, this keeps the focus on the button that was just used. */
  function setDisabled(button: HTMLButtonElement, disabled: boolean): void {
    button.setAttribute('aria-disabled', String(disabled));
  }

  function showPages(): void {
    if (!history || !grid) return;
    grid.show(history.current);
    unsaved.changed = history.changed;
    setStatus(undefined);
    refresh();
    updateTools();
  }

  /** Files whose pages can never come back only take memory. A file being saved still needs them. */
  function closeUnused(): void {
    if (!history || saving) return;
    const used = history.sources();
    for (const pdf of files) if (!used.has(pdf)) void pdf.close();
    files = files.filter(pdf => used.has(pdf));
  }

  function change(pages: Pages): void {
    if (!history || pages.every((page, index) => page === history!.current[index]) && pages.length === history.current.length) return;
    history.set(pages);
    closeUnused();
    showPages();
  }

  function watchImages(pdfs: OpenedPdf[]): void {
    for (const pdf of pdfs) void pdf.oversizedImage.then(() => { if (files.includes(pdf)) largeImage.hidden = false; });
  }

  function show(pdfs: OpenedPdf[]): void {
    saving?.abort();
    saving = undefined;
    saveButton.removeAttribute('aria-disabled');
    setStatus(undefined);
    unsaved.changed = false;
    grid?.dispose();
    grid = undefined;
    history = undefined;
    const previous = files;
    files = pdfs;
    home.hidden = pdfs.length > 0;
    workspace.hidden = !pdfs.length;
    document.body.classList.toggle('working', pdfs.length > 0);
    largeImage.hidden = true;
    if (pdfs.length) {
      watchImages(pdfs);
      // One file as it is needs no download. Several files are joined, and that is new work.
      history = new History(pdfs.flatMap(pagesOf), pdfs.length === 1);
      grid = createPageGrid({
        translate,
        onSelect: updateTools,
        onReorder(ids) {
          const pages = new Map(history!.current.map(page => [page.id, page]));
          change(ids.map(id => pages.get(id)!));
        },
      });
      showPages();
    } else {
      refresh();
    }
    for (const pdf of previous) void pdf.close();
    window.scrollTo(0, 0);
  }

  async function mayDrop(): Promise<boolean> {
    return !unsaved.changed || ask({ title: 'discardTitle', details: ['discardDetail'], confirm: 'discard' });
  }

  async function write(parts?: number[][]): Promise<void> {
    if (!history || saving) return;
    const { current: pages } = history;
    const saved = history;
    const controller = saving = new AbortController();
    saveButton.setAttribute('aria-disabled', 'true');
    setStatus('saving');
    const done = await save(pages, { signal: controller.signal, parts, onProgress: (part, total) => setStatus('saving', ` ${part}/${total}`) });
    if (saving !== controller) return; // The file was closed or replaced meanwhile.
    saving = undefined;
    saveButton.removeAttribute('aria-disabled');
    // Parts can leave pages out. Then the work is not all in the user's hands yet.
    if (done && (!parts || new Set(parts.flat()).size === pages.length)) saved.markSaved(pages);
    unsaved.changed = saved.changed;
    closeUnused();
    setStatus(done ? 'saved' : undefined);
  }

  async function split(): Promise<void> {
    if (!history || saving) return;
    const pages = history.current;
    const parts = await askSplit(pages.length, translate);
    if (parts && history?.current === pages) await write(parts);
  }

  for (const button of tools) {
    button.addEventListener('click', () => {
      if (!history || !grid || grid.dragging || button.getAttribute('aria-disabled') === 'true') return;
      const { selected } = grid;
      const pages = history.current;
      switch (button.dataset.pageTool) {
        case 'left': return change(rotate(pages, selected, -90));
        case 'right': return change(rotate(pages, selected, 90));
        case 'earlier': return change(move(pages, selected, -1));
        case 'later': return change(move(pages, selected, 1));
        case 'delete': return change(pages.filter(page => !selected.has(page.id)));
        case 'keep': return change(pages.filter(page => selected.has(page.id)));
      }
    });
  }
  function step(direction: 'undo' | 'redo'): void {
    if (!history || grid?.dragging || (direction === 'undo' ? !history.canUndo : !history.canRedo)) return;
    history[direction]();
    showPages();
  }
  undoButton.addEventListener('click', () => step('undo'));
  redoButton.addEventListener('click', () => step('redo'));
  document.addEventListener('keydown', event => {
    if (!history || document.querySelector('dialog[open]') || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const pressed = event.key.toLowerCase();
    const direction = event.code === 'KeyZ' || pressed === 'z' ? event.shiftKey ? 'redo' : 'undo'
      : (event.code === 'KeyY' || pressed === 'y') && !event.shiftKey ? 'redo' : undefined;
    if (!direction) return;
    event.preventDefault();
    step(direction);
  });
  saveButton.addEventListener('click', () => void write());
  find('#split-file').addEventListener('click', () => void split());

  find('#close-file').addEventListener('click', async () => {
    if (!await mayDrop()) return;
    show([]);
    find('#choose-files').focus();
  });

  return {
    async open(pdfs, tool) {
      if (!await mayDrop()) {
        for (const pdf of pdfs) void pdf.close();
        return;
      }
      show(pdfs);
      name.focus();
      if (tool === 'split') await split();
    },
    add(pdfs) {
      if (!history || !grid) return;
      files = [...files, ...pdfs];
      watchImages(pdfs);
      const added = pdfs.flatMap(pagesOf);
      change(insert(history.current, grid.selected, added));
      grid.select(added.map(page => page.id));
      grid.focus(added[0]!.id);
    },
    get size() { return files.reduce((sum, pdf) => sum + pdf.file.size, 0); },
    refresh,
  };
}
