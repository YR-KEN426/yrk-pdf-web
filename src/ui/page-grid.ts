import type { RenderTask } from 'pdfjs-dist';
import type { TranslationKey } from '../i18n';
import type { OpenedPdf } from '../pdf/open';
import { RenderQueue } from '../pdf/render-queue';

/** Share of the frame a page may fill, so its shadow and the check mark have room. */
const fill = 0.84;

interface Cell {
  button: HTMLButtonElement;
  frame: HTMLElement;
  paper: HTMLElement;
  /** Set while the page is near the screen. A new object each time, so late work for an old visit is dropped. */
  visit?: { task?: RenderTask };
}

export interface PageGrid {
  refresh(): void;
  dispose(): void;
}

/** Shows every page as a button. Only pages near the screen hold a drawing. */
export function createPageGrid({ document: pdf, workerFailed }: OpenedPdf, translate: (key: TranslationKey) => string): PageGrid {
  const grid = document.querySelector<HTMLElement>('#page-grid')!;
  const status = document.querySelector<HTMLElement>('#selection-status')!;
  const selectAll = document.querySelector<HTMLButtonElement>('#select-all')!;
  const clearSelection = document.querySelector<HTMLButtonElement>('#clear-selection')!;
  const template = document.querySelector<HTMLTemplateElement>('#page-template')!;
  const queue = new RenderQueue(2);
  const selected = new Set<number>();
  const listeners = new AbortController();
  let anchor = 0;
  let current = 0;

  const cells = Array.from({ length: pdf.numPages }, (_, index): Cell => {
    const button = (template.content.cloneNode(true) as DocumentFragment).querySelector('button')!;
    button.dataset.index = String(index);
    button.tabIndex = index === 0 ? 0 : -1;
    button.querySelector('.page-number')!.textContent = String(index + 1);
    return { button, frame: button.querySelector<HTMLElement>('.page-frame')!, paper: button.querySelector<HTMLElement>('.paper')! };
  });

  function release(index: number): void {
    const cell = cells[index]!;
    queue.delete(index);
    cell.visit?.task?.cancel();
    cell.visit = undefined;
    const canvas = cell.paper.querySelector('canvas');
    if (canvas) {
      canvas.width = canvas.height = 0; // Frees the pixels now, without waiting for garbage collection.
      canvas.remove();
    }
  }

  async function draw(index: number, visit: NonNullable<Cell['visit']>): Promise<void> {
    const cell = cells[index]!;
    const left = (): boolean => cell.visit !== visit;
    try {
      const page = await Promise.race([pdf.getPage(index + 1), workerFailed]);
      if (left()) return;
      const { clientWidth, clientHeight } = cell.frame;
      const size = page.getViewport({ scale: 1 });
      const scale = Math.min(clientWidth / size.width, clientHeight / size.height) * fill;
      cell.paper.style.width = `${size.width * scale / clientWidth * 100}%`;
      cell.paper.style.height = `${size.height * scale / clientHeight * 100}%`;
      const viewport = page.getViewport({ scale: scale * Math.min(window.devicePixelRatio, 2) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      visit.task = page.render({ canvas, viewport });
      try {
        await Promise.race([visit.task.promise, workerFailed]);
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
      label(index);
    }
  }

  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const index = Number((entry.target as HTMLElement).dataset.index);
      const cell = cells[index]!;
      if (!entry.isIntersecting) {
        release(index);
        cell.button.classList.remove('drawn');
      } else if (!cell.visit && !cell.button.classList.contains('failed')) {
        const visit = cell.visit = {};
        queue.add(index, () => draw(index, visit));
      }
    }
  }, { rootMargin: '600px 0px' });

  function label(index: number): void {
    const { button } = cells[index]!;
    button.querySelector('.page-failed')!.textContent = translate('pageFailed');
    const name = translate('pageLabel').replace('{n}', String(index + 1));
    button.setAttribute('aria-label', button.classList.contains('failed') ? `${name} ${translate('pageFailed')}` : name);
  }

  function showSelection(): void {
    cells.forEach(({ button }, index) => button.setAttribute('aria-pressed', String(selected.has(index))));
    const count = selected.size;
    status.textContent = count
      ? translate(count === 1 ? 'selectedOne' : 'selected').replace('{n}', String(count))
      : translate('selectHint');
    selectAll.disabled = count === cells.length;
    clearSelection.disabled = count === 0;
  }

  function moveFocus(index: number): void {
    cells[current]!.button.tabIndex = -1;
    current = Math.max(0, Math.min(cells.length - 1, index));
    cells[current]!.button.tabIndex = 0;
  }

  function columns(): number {
    const top = cells[0]!.button.offsetTop;
    const next = cells.findIndex(({ button }) => button.offsetTop !== top);
    return next === -1 ? cells.length : next;
  }

  const { signal } = listeners;
  grid.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    const index = Number(button.dataset.index);
    if (event.shiftKey) {
      for (let page = Math.min(anchor, index); page <= Math.max(anchor, index); page++) selected.add(page);
    } else {
      if (!selected.delete(index)) selected.add(index);
      anchor = index;
    }
    moveFocus(index);
    showSelection();
  }, { signal });
  grid.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const target = {
      ArrowLeft: () => current - 1, ArrowRight: () => current + 1,
      ArrowUp: () => current - columns() < 0 ? current : current - columns(),
      ArrowDown: () => current + columns() >= cells.length ? current : current + columns(),
      Home: () => 0, End: () => cells.length - 1,
    }[event.key];
    if (!target) return;
    event.preventDefault();
    moveFocus(target());
    cells[current]!.button.focus();
  }, { signal });
  // Assistive tools can focus a page without a click or an arrow key.
  grid.addEventListener('focusin', event => {
    const button = (event.target as Element).closest('button');
    if (button) moveFocus(Number(button.dataset.index));
  }, { signal });
  selectAll.addEventListener('click', () => {
    cells.forEach((_, index) => selected.add(index));
    showSelection();
    clearSelection.focus(); // This button is now disabled and would drop the focus.
  }, { signal });
  clearSelection.addEventListener('click', () => {
    selected.clear();
    showSelection();
    selectAll.focus();
  }, { signal });

  function refresh(): void {
    cells.forEach((_, index) => label(index));
    showSelection();
  }

  refresh();
  grid.replaceChildren(...cells.map(cell => cell.button));
  for (const { button } of cells) observer.observe(button);

  return {
    refresh,
    dispose() {
      observer.disconnect();
      listeners.abort();
      queue.clear();
      cells.forEach((_, index) => release(index));
      grid.replaceChildren();
    },
  };
}
