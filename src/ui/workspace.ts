import type { TranslationKey } from '../i18n';
import { maxFileBytes, type OpenedPdf } from '../pdf/open';
import { createAsk } from './ask';
import { createPageGrid, type PageGrid } from './page-grid';
import { History, insert, move, pagesOf, rotate, type Pages } from './page-list';
import { exportImages } from './export-images';
import { editTextOf } from './edit-text-dialog';
import { askImages } from './images-dialog';
import { askMark } from './marks-dialog';
import { drawingNotice } from './drawing-notice';
import { placeOnPage, type PlaceStart } from './place-dialog';
import { canSaveAs, saveAs, type Saved } from './save-as';
import { createSave, type SaveOptions } from './save-flow';
import { askSheets } from './sheets-dialog';
import { askSplit } from './split-dialog';
import { Unsaved } from './unsaved';
import { viewPages } from './viewer-dialog';

export type Tool = 'merge' | 'split' | 'organize' | 'images' | 'export' | 'sheets' | 'place' | 'edit' | PlaceStart | 'watermark' | 'edges' | 'view' | 'measure';

export interface Workspace {
  /** Shows the files as one list of pages. Asks first when that would drop work, and closes the new files if the user keeps the old ones. */
  open(pdfs: OpenedPdf[], tool?: Tool): Promise<void>;
  /** Puts the pages of more files after the selected ones, or at the end. */
  add(pdfs: OpenedPdf[]): void;
  /** Bytes of the files that are open now. */
  readonly size: number;
  /** A file that the user chooses is being made and written. Nothing may change until that is done. */
  readonly locked: boolean;
  /** Updates text that depends on the open files. */
  refresh(): void;
}

/** Each change of text keeps a copy of the whole file for undo. More than this lets go of the oldest steps. */
const [maxCopies, maxCopyBytes] = [8, 3 * maxFileBytes];

export function setupWorkspace(translate: (key: TranslationKey) => string): Workspace {
  const find = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
  const home = find('#home');
  const workspace = find('#workspace');
  const name = find('#file-name');
  const count = find('#page-count');
  const saveButton = find<HTMLButtonElement>('#save-file');
  const saveAsButton = find<HTMLButtonElement>('#save-as');
  const saveButtons = [saveButton, saveAsButton];
  const saveStatus = find('#save-status');
  const largeImage = find('#large-image');
  const undoButton = find<HTMLButtonElement>('#undo');
  const redoButton = find<HTMLButtonElement>('#redo');
  const tools = [...document.querySelectorAll<HTMLButtonElement>('[data-page-tool]')];
  const ask = createAsk(translate);
  const save = createSave(ask, translate);
  const drawingNote = find('#drawing-note');
  const unsaved = new Unsaved(find('#unsaved'));
  /** Every open file, also when undo may bring its pages back. */
  let files: OpenedPdf[] = [];
  let history: History | undefined;
  let grid: PageGrid | undefined;
  let saving: AbortController | undefined;
  let locked = false;
  /** Copies with other text count as the file they come from. */
  const originalOf = (pdf: OpenedPdf): File => pdf.original ?? pdf.file;

  function refresh(): void {
    const pages = history?.current.length;
    count.textContent = pages === undefined ? '' : translate(pages === 1 ? 'pageCountOne' : 'pageCount').replace('{n}', String(pages));
    // Never put the name in the address or the page title: the browser history keeps both.
    const own = new Set(files.map(originalOf));
    const others = own.size - 1;
    name.textContent = !files.length ? '' : others
      ? translate(others === 1 ? 'fileAndOther' : 'fileAndOthers').replace('{n}', String(others)).replace('{name}', files[0]!.file.name)
      : files[0]!.file.name;
    // Whoever gets the saved PDF cannot see that something of the drawing is missing.
    drawingNote.textContent = drawingNotice(files, translate);
    drawingNote.hidden = !drawingNote.textContent;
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
    unsaved.changed = locked || history.changed;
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

  /** Edits of text make copies of a file. The oldest steps go when these take too much memory. */
  function forgetCopies(): void {
    const heavy = (): boolean => files.length - new Set(files.map(originalOf)).size > maxCopies || files.reduce((sum, { file }) => sum + file.size, 0) > maxCopyBytes;
    if (!history || saving || files.every(pdf => !pdf.original) || !heavy()) return;
    while (heavy() && history.forget()) closeUnused();
    refresh();
    updateTools();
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
    for (const button of saveButtons) button.removeAttribute('aria-disabled');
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
      history = new History(pdfs.flatMap(pagesOf), pdfs.length === 1 && !pdfs[0]!.made);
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

  /** Makes and downloads files. Everything else on the page keeps working meanwhile. */
  async function run(work: (pages: Pages, options: Required<Pick<SaveOptions, 'signal' | 'onProgress'>>) => Promise<boolean>, covers: (pages: Pages) => boolean, message: () => TranslationKey = () => 'saved'): Promise<void> {
    if (!history || saving) return;
    const { current: pages } = history;
    const saved = history;
    const controller = saving = new AbortController();
    for (const button of saveButtons) button.setAttribute('aria-disabled', 'true');
    setStatus('saving');
    const done = await work(pages, { signal: controller.signal, onProgress: (part, total) => { if (saving === controller) setStatus('saving', ` ${part}/${total}`); } });
    if (saving !== controller) return; // The file was closed or replaced meanwhile.
    saving = undefined;
    for (const button of saveButtons) button.removeAttribute('aria-disabled');
    if (done && covers(pages)) saved.markSaved(pages);
    unsaved.changed = saved.changed;
    closeUnused();
    forgetCopies();
    setStatus(done ? message() : undefined);
  }

  // Parts can leave pages out, and sheets or pictures are no copy of the file. Then the work is not all in the user's hands yet.
  const write = (options: Pick<SaveOptions, 'parts' | 'sheets'> = {}): Promise<void> => run(
    (pages, own) => save(pages, { ...own, ...options }),
    pages => !options.sheets && (!options.parts || new Set(options.parts.flat()).size === pages.length),
  );

  /** This can replace the file the user opened, so it must be just what the page shows. */
  async function writeAs(): Promise<void> {
    if (!history || saving || grid?.dragging) return;
    let saved: Saved;
    locked = workspace.inert = true;
    await run(
      (pages, own) => save(pages, {
        ...own,
        async deliver(file, name) {
          unsaved.changed = true; // Closing the tab now could leave the chosen file empty.
          saved = await saveAs(file, name, files.map(pdf => pdf.file), ask, own.signal);
          if (saved === 'lost') history?.markSaved(undefined);
          return saved === 'chosen' || saved === 'downloaded';
        },
      }),
      () => true,
      () => saved === 'chosen' ? 'savedAs' : 'saved',
    ).finally(() => { locked = workspace.inert = false; });
    if (document.activeElement === document.body) saveAsButton.focus();
  }

  async function split(): Promise<void> {
    if (!history || saving) return;
    const pages = history.current;
    const parts = await askSplit(pages.length, translate);
    if (parts && history?.current === pages) await write({ parts });
  }

  async function sheets(): Promise<void> {
    if (!history || saving) return;
    const pages = history.current;
    const options = await askSheets(pages.length, translate);
    if (options && history?.current === pages) await write({ sheets: options });
  }

  async function images(): Promise<void> {
    if (!history || !grid || saving) return;
    const pages = history.current;
    const { selected } = grid;
    const options = await askImages(selected.size, pages.length, translate);
    if (!options || history?.current !== pages) return;
    const positions = pages.flatMap((page, position) => !options.selected || selected.has(page.id) ? [position] : []);
    await run((_, own) => exportImages(pages, { ...own, ...options, positions }, ask, translate), () => false);
  }

  async function place(start?: PlaceStart): Promise<void> {
    if (!history || !grid || grid.dragging) return;
    const pages = history.current;
    const { selected } = grid;
    const chosen = selected.size ? pages.filter(page => selected.has(page.id)) : pages.slice(0, 1);
    const [first, ...others] = chosen;
    try {
      const changed = await placeOnPage(first!, { number: pages.indexOf(first!) + 1, others, all: pages, start }, translate, ask);
      if (!changed || history?.current !== pages) return;
      const same = [...changed].every(([id, overlays]) => !overlays.length && !pages.find(page => page.id === id)!.overlays.length);
      if (!same) change(pages.map(page => changed.has(page.id) ? { ...page, overlays: changed.get(page.id)! } : page));
    } catch {
      if (history?.current === pages) await ask({ title: 'pageFailed', details: ['saveFailedDetail'] });
    }
  }

  /** Shows the first selected page large, with the others to choose from. */
  async function view(measure = false): Promise<void> {
    if (!history || !grid || grid.dragging) return;
    const pages = history.current;
    await viewPages(pages, Math.max(0, pages.findIndex(page => grid!.selected.has(page.id))), translate, measure);
  }

  /** Changes text that is in the file already. A copy of the file takes its place, so every tool goes on with the new text. */
  async function editText(): Promise<void> {
    if (!history || !grid || grid.dragging) return;
    const pages = history.current;
    const position = Math.max(0, pages.findIndex(page => grid!.selected.has(page.id)));
    const { source } = pages[position]!;
    let result: Awaited<ReturnType<typeof editTextOf>>;
    try {
      result = await editTextOf(pages[position]!, { position, total: pages.length }, translate, ask);
    } catch {
      if (history?.current === pages) await ask({ title: 'pageFailed', details: ['saveFailedDetail'] });
      return;
    }
    if (!result) return;
    const { pdf, left } = result;
    if (left && !await ask({ title: 'editLeftTitle', details: ['editLeft'], confirm: 'editAnyway' }) || history?.current !== pages) {
      void pdf.close();
      return;
    }
    files = [...files, pdf];
    watchImages([pdf]);
    change(pages.map(page => page.source === source ? { ...page, source: pdf } : page));
    forgetCopies();
  }

  async function mark(kind: 'watermark' | 'edges'): Promise<void> {
    if (!history || !grid || grid.dragging) return;
    const pages = history.current;
    const answer = await askMark(kind, pages, grid.selected, translate);
    if (!answer || history?.current !== pages) return;
    const positions = new Set(answer.positions);
    change(pages.map((page, position) => {
      if (!positions.has(position) || !answer.mark && !page.marks?.[kind]) return page;
      const { [kind]: _, ...others } = page.marks ?? {};
      const marks = answer.mark ? { ...others, [kind]: answer.mark } : others;
      const { marks: __, ...rest } = page;
      return Object.keys(marks).length ? { ...rest, marks } : rest;
    }));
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
    if (!history || locked || document.querySelector('dialog[open]') || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const pressed = event.key.toLowerCase();
    const direction = event.code === 'KeyZ' || pressed === 'z' ? event.shiftKey ? 'redo' : 'undo'
      : (event.code === 'KeyY' || pressed === 'y') && !event.shiftKey ? 'redo' : undefined;
    if (!direction) return;
    event.preventDefault();
    step(direction);
  });
  saveButton.addEventListener('click', () => void write());
  saveAsButton.hidden = !canSaveAs();
  saveAsButton.addEventListener('click', () => void writeAs());
  find('#split-file').addEventListener('click', () => void split());
  find('#make-sheets').addEventListener('click', () => void sheets());
  find('#export-images').addEventListener('click', () => void images());
  find('#view-pages').addEventListener('click', () => void view());
  find('#place-content').addEventListener('click', () => void place());
  find('#add-text').addEventListener('click', () => void place('text'));
  find('#edit-text').addEventListener('click', () => void editText());
  find('#add-signature').addEventListener('click', () => void place('signature'));
  find('#add-stamp').addEventListener('click', () => void place('stamp'));
  find('#add-watermark').addEventListener('click', () => void mark('watermark'));
  find('#add-edges').addEventListener('click', () => void mark('edges'));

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
      switch (tool) {
        case 'split': return split();
        case 'sheets': return sheets();
        case 'export': return images();
        case 'place': return place();
        case 'edit': return editText();
        case 'text': case 'signature': case 'amount': case 'stamp': return place(tool);
        case 'watermark': case 'edges': return mark(tool);
        case 'view': case 'measure': return view(tool === 'measure');
        // A drawing is opened to look at it.
        case undefined: if (pdfs.every(pdf => pdf.drawing)) return view();
      }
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
    get size() { return [...new Map(files.map(pdf => [originalOf(pdf), pdf.file.size])).values()].reduce((sum, size) => sum + size, 0); },
    get locked() { return locked; },
    refresh,
  };
}
