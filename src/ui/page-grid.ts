import type { RenderTask } from 'pdfjs-dist';
import Sortable from 'sortablejs';
import type { TranslationKey } from '../i18n';
import { drawOverlays } from '../pdf/overlays';
import { RenderQueue } from '../pdf/render-queue';
import { allOverlays } from './all-overlays';
import type { PageEntry, Pages } from './page-list';

/** Share of the frame a page may fill, so its shadow and the check mark have room. */
const fill = 0.84;

interface Cell {
  entry: PageEntry;
  button: HTMLButtonElement;
  frame: HTMLElement;
  paper: HTMLElement;
  /** The place that the page was drawn for, when it shows its number. */
  place: string;
  /** Set while the page is near the screen. A new object each time, so late work for an old visit is dropped. */
  visit?: { task?: RenderTask };
}

export interface PageGrid {
  readonly selected: ReadonlySet<number>;
  /** The user is moving a page. Its place is not known yet, so nothing else may change the pages. */
  readonly dragging: boolean;
  show(pages: Pages): void;
  select(ids: Iterable<number>): void;
  /** Puts the focus on a page, to go on from there with the keyboard. */
  focus(id?: number): void;
  refresh(): void;
  dispose(): void;
}

export interface PageGridOptions {
  translate(key: TranslationKey): string;
  onSelect(): void;
  /** The user dragged a page to another place. */
  onReorder(ids: number[]): void;
}

/** Shows every page as a button. Only pages near the screen hold a drawing. */
export function createPageGrid({ translate, onSelect, onReorder }: PageGridOptions): PageGrid {
  const grid = document.querySelector<HTMLElement>('#page-grid')!;
  const status = document.querySelector<HTMLElement>('#selection-status')!;
  const selectAll = document.querySelector<HTMLButtonElement>('#select-all')!;
  const clearSelection = document.querySelector<HTMLButtonElement>('#clear-selection')!;
  const template = document.querySelector<HTMLTemplateElement>('#page-template')!;
  const queue = new RenderQueue(2);
  const selected = new Set<number>();
  const listeners = new AbortController();
  const cells = new Map<number, Cell>();
  let order: Cell[] = [];
  /** Where a range starts: the id of a page, because places change. */
  let anchor: number | undefined;
  let dragged = false;
  let dragging = false;
  let current = 0;

  const cellOf = (element: Element): Cell => cells.get(Number((element as HTMLElement).dataset.id))!;

  function create(entry: PageEntry): Cell {
    const button = (template.content.cloneNode(true) as DocumentFragment).querySelector('button')!;
    button.dataset.id = String(entry.id);
    button.tabIndex = -1;
    const cell: Cell = { entry, button, frame: button.querySelector<HTMLElement>('.page-frame')!, paper: button.querySelector<HTMLElement>('.paper')!, place: '' };
    cells.set(entry.id, cell);
    return cell;
  }

  function release(cell: Cell): void {
    queue.delete(cell.entry.id);
    cell.visit?.task?.cancel();
    cell.visit = undefined;
    // A page that failed is tried again when it comes back or changes.
    const failed = cell.button.classList.contains('failed');
    cell.button.classList.remove('drawn', 'failed');
    if (failed) label(cell);
    const canvas = cell.paper.querySelector('canvas');
    if (canvas) {
      canvas.width = canvas.height = 0; // Frees the pixels now, without waiting for garbage collection.
      canvas.remove();
    }
  }

  function start(cell: Cell): void {
    if (cell.visit || cell.button.classList.contains('failed')) return;
    const visit = cell.visit = {};
    queue.add(cell.entry.id, () => draw(cell, visit));
  }

  async function draw(cell: Cell, visit: NonNullable<Cell['visit']>): Promise<void> {
    const left = (): boolean => cell.visit !== visit;
    if (left()) return;
    const { entry } = cell;
    const { source, index, rotation } = entry;
    const [position, total] = [order.indexOf(cell), order.length];
    try {
      const page = await Promise.race([source.document.getPage(index + 1), source.workerFailed]);
      if (left()) return;
      const turn = (page.rotate + rotation) % 360;
      const { clientWidth, clientHeight } = cell.frame;
      const size = page.getViewport({ scale: 1, rotation: turn });
      const scale = Math.min(clientWidth / size.width, clientHeight / size.height) * fill;
      cell.paper.style.width = `${size.width * scale / clientWidth * 100}%`;
      cell.paper.style.height = `${size.height * scale / clientHeight * 100}%`;
      const viewport = page.getViewport({ scale: scale * Math.min(window.devicePixelRatio, 2), rotation: turn });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      visit.task = page.render({ canvas, viewport });
      try {
        await Promise.race([visit.task.promise, source.workerFailed]);
        const overlays = left() ? [] : await allOverlays(entry, position, total);
        if (!left()) drawOverlays(canvas.getContext('2d')!, viewport.transform, overlays);
      } finally {
        page.cleanup();
        if (left()) canvas.width = canvas.height = 0;
      }
      if (left()) return;
      cell.paper.replaceChildren(canvas);
      cell.button.classList.add('drawn');
    } catch {
      if (left()) return;
      cell.button.classList.add('failed');
      label(cell);
    }
  }

  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const cell = cellOf(entry.target);
      if (!cell) continue;
      if (entry.isIntersecting) start(cell);
      else release(cell);
    }
  }, { rootMargin: '600px 0px' });

  function label(cell: Cell): void {
    const number = String(order.indexOf(cell) + 1);
    setLabel(cell, number);
  }

  function setLabel({ button }: Cell, number: string): void {
    button.querySelector('.page-number')!.textContent = number;
    button.querySelector('.page-failed')!.textContent = translate('pageFailed');
    const name = translate('pageLabel').replace('{n}', number);
    button.setAttribute('aria-label', button.classList.contains('failed') ? `${name} ${translate('pageFailed')}` : name);
  }

  function showSelection(): void {
    for (const cell of order) cell.button.setAttribute('aria-pressed', String(selected.has(cell.entry.id)));
    const count = selected.size;
    status.textContent = count
      ? translate(count === 1 ? 'selectedOne' : 'selected').replace('{n}', String(count))
      : translate('selectHint');
    selectAll.disabled = count === order.length;
    clearSelection.disabled = count === 0;
    onSelect();
  }

  function moveFocus(index: number): void {
    if (order[current]) order[current]!.button.tabIndex = -1;
    current = Math.max(0, Math.min(order.length - 1, index));
    order[current]!.button.tabIndex = 0;
  }

  function columns(): number {
    const top = order[0]!.button.offsetTop;
    const next = order.findIndex(({ button }) => button.offsetTop !== top);
    return next === -1 ? order.length : next;
  }

  const { signal } = listeners;
  grid.addEventListener('pointerdown', () => { dragged = false; }, { signal, capture: true });
  grid.addEventListener('click', event => {
    if (dragged && event.detail) return; // Firefox sends a click when a drag ends. Keys have no click count.
    const button = (event.target as Element).closest('button');
    if (!button) return;
    const cell = cellOf(button);
    const index = order.indexOf(cell);
    const from = order.findIndex(({ entry }) => entry.id === anchor);
    if (event.shiftKey && from !== -1) {
      for (let page = Math.min(from, index); page <= Math.max(from, index); page++) selected.add(order[page]!.entry.id);
    } else {
      if (!selected.delete(cell.entry.id)) selected.add(cell.entry.id);
      anchor = cell.entry.id;
    }
    moveFocus(index);
    showSelection();
  }, { signal });
  grid.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const target = {
      ArrowLeft: () => current - 1, ArrowRight: () => current + 1,
      ArrowUp: () => current - columns() < 0 ? current : current - columns(),
      ArrowDown: () => current + columns() >= order.length ? current : current + columns(),
      Home: () => 0, End: () => order.length - 1,
    }[event.key];
    if (!target) return;
    event.preventDefault();
    moveFocus(target());
    order[current]!.button.focus();
  }, { signal });
  // Assistive tools can focus a page without a click or an arrow key.
  grid.addEventListener('focusin', event => {
    const button = (event.target as Element).closest('button');
    if (button) moveFocus(order.indexOf(cellOf(button)));
  }, { signal });
  selectAll.addEventListener('click', () => {
    for (const { entry } of order) selected.add(entry.id);
    showSelection();
    clearSelection.focus(); // This button is now disabled and would drop the focus.
  }, { signal });
  clearSelection.addEventListener('click', () => {
    selected.clear();
    showSelection();
    selectAll.focus();
  }, { signal });

  const sortable = Sortable.create(grid, {
    animation: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150,
    // The browser's own dragging does not work on buttons in Firefox, nor by touch.
    forceFallback: true,
    fallbackTolerance: 5,
    // By touch, hold first, so a swipe still scrolls.
    delay: 300,
    delayOnTouchOnly: true,
    touchStartThreshold: 5,
    onStart({ item }) {
      dragged = dragging = true;
      // The copy under the pointer has an empty canvas: draw the page on it.
      requestAnimationFrame(() => {
        const from = item.querySelector('canvas');
        const to = Sortable.ghost?.querySelector('canvas');
        if (from?.width && to) to.getContext('2d')!.drawImage(from, 0, 0);
      });
    },
    onEnd({ oldIndex, newIndex }) {
      dragging = false;
      if (oldIndex !== newIndex) onReorder([...grid.querySelectorAll<HTMLElement>('.page')].map(button => Number(button.dataset.id)));
    },
  });

  function show(pages: Pages): void {
    const focused = grid.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
    const ids = new Set(pages.map(page => page.id));
    for (const [id, cell] of cells) {
      if (ids.has(id)) continue;
      observer.unobserve(cell.button);
      release(cell);
      cell.button.remove();
      cells.delete(id);
      selected.delete(id);
    }
    const restart: Cell[] = [];
    order = pages.map((entry, position) => {
      const place = entry.marks ? `${position}/${pages.length}` : '';
      const cell = cells.get(entry.id);
      if (!cell) return Object.assign(create(entry), { place });
      const changed = cell.entry.source !== entry.source || cell.entry.rotation !== entry.rotation || cell.entry.overlays !== entry.overlays || cell.entry.marks !== entry.marks || cell.place !== place;
      cell.place = place;
      const visible = cell.visit !== undefined;
      if (changed) release(cell);
      cell.entry = entry;
      if (changed && visible) restart.push(cell);
      return cell;
    });
    for (const cell of restart) start(cell); // Now that every page has its new place.
    // Only move what is out of place: moving a button drops its focus and starts its drawing again.
    let next = grid.firstElementChild;
    for (const [index, cell] of order.entries()) {
      if (cell.button === next) next = next.nextElementSibling;
      else grid.insertBefore(cell.button, next);
      setLabel(cell, String(index + 1));
      cell.button.tabIndex = -1;
      observer.observe(cell.button);
    }
    moveFocus(current);
    if (focused?.isConnected) focused.focus();
    showSelection();
  }

  return {
    selected,
    get dragging() { return dragging; },
    show,
    select(ids) {
      selected.clear();
      for (const id of ids) if (cells.has(id)) selected.add(id);
      showSelection();
    },
    focus(id) {
      const index = id === undefined ? current : order.findIndex(cell => cell.entry.id === id);
      moveFocus(index);
      order[current]!.button.focus();
    },
    refresh() {
      order.forEach((cell, index) => setLabel(cell, String(index + 1)));
      showSelection();
    },
    dispose() {
      sortable.destroy();
      observer.disconnect();
      listeners.abort();
      queue.clear();
      for (const cell of cells.values()) release(cell);
      grid.replaceChildren();
    },
  };
}
