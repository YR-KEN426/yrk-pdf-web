import type { OpenedPdf } from '../pdf/open';
import type { Overlay } from '../pdf/overlays';
import type { PageMarks } from '../pdf/page-marks';

export interface PageEntry {
  readonly id: number;
  readonly source: OpenedPdf;
  /** Zero-based page number in the source file. */
  readonly index: number;
  /** Clockwise turn added by the user: 0, 90, 180 or 270. */
  readonly rotation: number;
  /** Text, pictures and symbols put on top of the page. */
  readonly overlays: readonly Overlay[];
  /** Watermark, header and footer. */
  readonly marks?: PageMarks;
}

export type Pages = readonly PageEntry[];

let nextId = 0;

export function pagesOf(source: OpenedPdf): PageEntry[] {
  return Array.from({ length: source.document.numPages }, (_, index) => ({ id: nextId++, source, index, rotation: 0, overlays: [] }));
}

export function rotate(pages: Pages, selected: ReadonlySet<number>, angle: number): Pages {
  return pages.map(page => selected.has(page.id) ? { ...page, rotation: (page.rotation + angle + 360) % 360 } : page);
}

/** Moves the selected pages one place. Pages already at the end stay, and the ones behind them close up. */
export function move(pages: Pages, selected: ReadonlySet<number>, step: -1 | 1): Pages {
  const result = step < 0 ? [...pages] : [...pages].reverse();
  for (let index = 1; index < result.length; index++) {
    const page = result[index]!;
    const before = result[index - 1]!;
    if (selected.has(page.id) && !selected.has(before.id)) [result[index - 1], result[index]] = [page, before];
  }
  return step < 0 ? result : result.reverse();
}

/** Puts pages after the last selected one, or at the end. */
export function insert(pages: Pages, selected: ReadonlySet<number>, added: Pages): Pages {
  const last = pages.reduce((found, page, index) => selected.has(page.id) ? index + 1 : found, 0) || pages.length;
  return [...pages.slice(0, last), ...added, ...pages.slice(last)];
}

const maxSteps = 200;

/** The current pages, with the steps to undo and redo. */
export class History {
  #past: Pages[] = [];
  #future: Pages[] = [];
  #saved: Pages | undefined;

  constructor(public current: Pages, saved: boolean) {
    if (saved) this.#saved = current;
  }

  get canUndo(): boolean { return this.#past.length > 0; }
  get canRedo(): boolean { return this.#future.length > 0; }
  /** The pages differ from the last file the user has. */
  get changed(): boolean { return this.current !== this.#saved; }

  set(pages: Pages): void {
    this.#past.push(this.current);
    if (this.#past.length > maxSteps) this.#past.shift();
    this.#future = [];
    this.current = pages;
  }

  /** Lets go of the oldest step. Returns false when there is none. */
  forget(): boolean {
    return !!this.#past.shift();
  }

  undo(): void {
    const pages = this.#past.pop();
    if (!pages) return;
    this.#future.push(this.current);
    this.current = pages;
  }

  redo(): void {
    const pages = this.#future.pop();
    if (!pages) return;
    this.#past.push(this.current);
    this.current = pages;
  }

  /** Every file with a page here or in a step that can come back. */
  sources(): Set<OpenedPdf> {
    return new Set([this.current, ...this.#past, ...this.#future].flatMap(pages => pages.map(page => page.source)));
  }

  /** Without pages: the user may have no good file any more. */
  markSaved(pages: Pages | undefined): void {
    this.#saved = pages;
  }
}
