import type { PageViewport } from 'pdfjs-dist';
import type { TranslationKey } from '../i18n';
import { OpenProblem, maxFileBytes, problemKind } from '../pdf/open';
import { drawContent, type Overlay, type SymbolContent, type SymbolName } from '../pdf/overlays';
import { readPicture } from '../pdf/pictures';
import type { PageEntry } from './page-list';
import { problems } from './problems';

/** Larger pictures are only made smaller for the screen. The file gets the whole picture. */
const screenPixels = 2000;
const colors: Record<string, SymbolContent['color']> = { black: [0, 0, 0], blue: [0.08, 0.24, 0.75], red: [0.78, 0.16, 0.16], green: [0.05, 0.45, 0.2] };
const symbolKeys: Record<SymbolName, TranslationKey> = {
  check: 'symbolCheck', cross: 'symbolCross', box: 'symbolBox', checkedBox: 'symbolCheckedBox', dot: 'symbolDot', star: 'symbolStar',
};

interface Item {
  element: HTMLElement;
  content: Overlay['content'];
  /** Middle and size on the screen. Width and height are those of the content before `turned`. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** How far it is turned on the screen, clockwise, because the page was turned after it was put there. */
  turned: number;
  added: boolean;
}

const mod = (angle: number): number => ((angle % 360) + 360) % 360;
/** How many units of the screen one point of the page takes. */
const scaleOf = ({ transform }: PageViewport): number => Math.hypot(transform[0]!, transform[1]!);

async function viewOf({ source, index, rotation }: PageEntry, scale = 1): Promise<{ page: Awaited<ReturnType<typeof source.document.getPage>>; viewport: PageViewport }> {
  const page = await Promise.race([source.document.getPage(index + 1), source.workerFailed]);
  return { page, viewport: page.getViewport({ scale, rotation: mod(page.rotate + rotation) }) };
}

function drawItem(canvas: HTMLCanvasElement, { content, width, height, turned }: Pick<Item, 'content' | 'width' | 'height' | 'turned'>): void {
  const density = Math.min(window.devicePixelRatio, 2);
  const sideways = turned % 180 !== 0;
  canvas.width = Math.max(1, Math.round((sideways ? height : width) * density));
  canvas.height = Math.max(1, Math.round((sideways ? width : height) * density));
  const context = canvas.getContext('2d')!;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(turned * Math.PI / 180);
  context.scale(width * density, -height * density);
  context.translate(-0.5, -0.5);
  drawContent(context, content);
}

/**
 * Lets the user put pictures and symbols on a page, and move, size or remove those already there. New ones also go on the
 * other pages, at the same place. Resolves to the overlays of each page that changed, or undefined when the user cancels.
 */
export async function placeOnPage(entry: PageEntry, number: number, others: PageEntry[], translate: (key: TranslationKey) => string): Promise<Map<number, Overlay[]> | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>('#place-dialog')!;
  const find = <T extends HTMLElement>(selector: string): T => dialog.querySelector<T>(selector)!;
  const area = find('#place-area');
  const stage = find('#place-stage');
  const alert = find('#place-alert');
  const input = find<HTMLInputElement>('#picture-input');
  const removeButton = find<HTMLButtonElement>('#place-remove');
  const [smaller, larger] = [find<HTMLButtonElement>('#place-smaller'), find<HTMLButtonElement>('#place-larger')];
  const confirm = find<HTMLButtonElement>('#place-confirm');
  const listeners = new AbortController();
  const { signal } = listeners;
  const items: Item[] = [];
  let current: Item | undefined;
  let viewport: PageViewport | undefined;
  let edited = false;
  /** Pictures still being read. Confirming now would leave them out. */
  let reading = 0;

  const colorOf = (): SymbolContent['color'] => colors[find<HTMLInputElement>('[name="symbol-color"]:checked').value]!;

  function select(item: Item | undefined): void {
    current = item;
    for (const other of items) other.element.classList.toggle('current', other === item);
    for (const button of [removeButton, smaller, larger]) button.disabled = !item;
  }

  /** Keeps the middle on the page, so that nothing gets lost outside it. */
  function settle(item: Item): void {
    const { element } = item;
    item.x = Math.max(0, Math.min(viewport!.width, item.x));
    item.y = Math.max(0, Math.min(viewport!.height, item.y));
    const sideways = item.turned % 180 !== 0;
    const [width, height] = sideways ? [item.height, item.width] : [item.width, item.height];
    element.style.width = `${width}px`;
    element.style.height = `${height}px`;
    element.style.left = `${item.x - width / 2}px`;
    element.style.top = `${item.y - height / 2}px`;
  }

  function resize(item: Item, factor: number): void {
    edited = true;
    const most = 2 * Math.max(viewport!.width, viewport!.height);
    const least = Math.max(6 / Math.min(item.width, item.height), 6 / Math.max(item.width, item.height));
    const own = Math.min(most / Math.max(item.width, item.height), Math.max(least, factor));
    item.width *= own;
    item.height *= own;
    settle(item);
    drawItem(item.element.querySelector('canvas')!, item);
  }

  function remove(item: Item): void {
    edited = true;
    const index = items.indexOf(item);
    items.splice(index, 1);
    item.element.remove();
    const next = items[Math.min(index, items.length - 1)];
    select(next);
    (next?.element ?? find('#place-picture')).focus();
  }

  function add(content: Overlay['content'], place: Pick<Item, 'x' | 'y' | 'width' | 'height' | 'turned' | 'added'>): Item {
    const element = document.createElement('div');
    element.className = 'placed';
    element.tabIndex = 0;
    element.setAttribute('role', 'group');
    element.setAttribute('aria-label', 'picture' in content ? content.picture.name : translate(symbolKeys[content.symbol]));
    element.setAttribute('aria-describedby', 'place-help');
    const handle = document.createElement('span');
    handle.className = 'placed-handle';
    element.append(document.createElement('canvas'), handle);
    stage.append(element);
    const item: Item = { element, content, ...place };
    items.push(item);
    settle(item);
    drawItem(element.querySelector('canvas')!, item);

    element.addEventListener('focus', () => select(item), { signal });
    element.addEventListener('pointerdown', event => {
      if (event.button) return;
      event.preventDefault();
      element.focus({ preventScroll: true });
      element.setPointerCapture(event.pointerId);
      const start = { x: event.clientX, y: event.clientY, itemX: item.x, itemY: item.y };
      const sizing = event.target === handle;
      const middle = stage.getBoundingClientRect();
      const distance = (at: PointerEvent): number => Math.max(1, Math.hypot(at.clientX - middle.left - item.x, at.clientY - middle.top - item.y));
      let before = distance(event);
      const drag = new AbortController();
      element.addEventListener('pointermove', move => {
        if (move.pointerId !== event.pointerId) return;
        if (sizing) {
          const now = distance(move);
          resize(item, now / before);
          before = now;
        } else {
          edited = true;
          item.x = start.itemX + move.clientX - start.x;
          item.y = start.itemY + move.clientY - start.y;
          settle(item);
        }
      }, { signal: drag.signal });
      for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) element.addEventListener(end, () => drag.abort(), { signal: drag.signal });
    }, { signal });
    element.addEventListener('keydown', event => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const step = event.shiftKey ? 1 : 8;
      const [x, y] = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[event.key] ?? [0, 0];
      if (x || y) {
        edited = true;
        item.x += x;
        item.y += y;
        settle(item);
      } else if (event.key === '+' || event.key === '=') resize(item, 1.1);
      else if (event.key === '-') resize(item, 1 / 1.1);
      else if (event.key === 'Delete' || event.key === 'Backspace') remove(item);
      else return;
      event.preventDefault();
    }, { signal });
    return item;
  }

  /** Puts something new in the part of the page that shows, a little lower each time. */
  function addNew(content: Overlay['content'], width: number, height: number): void {
    edited = true;
    const shown = Math.min(viewport!.height, area.clientHeight);
    const offset = items.filter(item => item.added).length % 8 * 14;
    const item = add(content, { x: viewport!.width / 2 + offset, y: Math.min(viewport!.height, area.scrollTop + shown / 2 + offset), width, height, turned: 0, added: true });
    item.element.focus({ preventScroll: true });
  }

  async function addPicture(file: File): Promise<void> {
    alert.textContent = '';
    reading++;
    confirm.disabled = true;
    try {
      if (file.size > maxFileBytes) throw new OpenProblem('tooLarge');
      const picture = await readPicture(file);
      const scale = Math.min(1, screenPixels / Math.max(picture.width, picture.height));
      const blob = new Blob([picture.bytes as Uint8Array<ArrayBuffer>], { type: `image/${picture.kind}` });
      const bitmap = await createImageBitmap(blob, scale < 1
        ? { resizeWidth: Math.max(1, Math.round(picture.width * scale)), resizeHeight: Math.max(1, Math.round(picture.height * scale)), resizeQuality: 'high' } : {});
      if (signal.aborted) return bitmap.close();
      const fit = Math.min(viewport!.width * 0.4 / picture.width, viewport!.height * 0.4 / picture.height);
      addNew({ picture, bitmap }, picture.width * fit, picture.height * fit);
    } catch (error) {
      if (signal.aborted) return;
      const kind = problemKind(error);
      alert.textContent = translate(kind === 'unsupported' || kind === 'corrupt' ? 'pictureUnreadable' : problems[kind][0]);
    } finally {
      reading--;
      if (!signal.aborted) confirm.disabled = reading > 0;
    }
  }

  function overlay(item: Item, view: PageViewport, turn: number, x: number, y: number, scale: number): Overlay {
    const [pageX, pageY] = view.convertToPdfPoint(x, y) as [number, number];
    return { content: item.content, x: pageX, y: pageY, width: item.width / scale, height: item.height / scale, turn: mod(turn - item.turned) };
  }

  async function result(): Promise<Map<number, Overlay[]>> {
    const view = viewport!;
    const own = scaleOf(view);
    const changed = new Map([[entry.id, items.map(item => overlay(item, view, view.rotation, item.x, item.y, own))]]);
    const added = items.filter(item => item.added);
    if (!added.length) return changed;
    for (const other of others) {
      const { viewport: otherView } = await viewOf(other);
      const [width, height] = [otherView.width / view.width, otherView.height / view.height];
      // The same size on paper, at the same place of the page. Pages can have units of their own.
      changed.set(other.id, [...other.overlays, ...added.map(item => overlay(item, otherView, otherView.rotation, item.x * width, item.y * height, view.scale * scaleOf(otherView)))]);
    }
    return changed;
  }

  find('#place-title').textContent = translate('placeTitle').replace('{n}', String(number));
  const more = find('#place-others');
  more.hidden = !others.length;
  more.textContent = translate(others.length === 1 ? 'placeOther' : 'placeOthers').replace('{n}', String(others.length));
  alert.textContent = '';
  confirm.disabled = true;
  select(undefined);
  dialog.showModal();
  find('#place-title').focus();

  // Works at any time, also while a page is being read.
  const cancelled = new Promise<undefined>(resolve => {
    find('#place-cancel').addEventListener('click', () => resolve(undefined), { signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); resolve(undefined); }, { signal });
  });
  const confirmed = new Promise<true>(resolve => { confirm.addEventListener('click', () => resolve(true), { signal }); });
  const parts = [area, find('.editor-tools')];
  const canvas = document.createElement('canvas');
  try {
    const view = await Promise.race([viewOf(entry), cancelled]);
    if (!view) return undefined;
    const { page, viewport: natural } = view;
    const [width, height] = [area.clientWidth - 24, area.clientHeight - 24];
    // Fits the page in the window, but a low window scrolls rather than making it too small to work on.
    const scale = Math.min(width / natural.width, Math.max(height, 480) / natural.height, 4);
    viewport = natural.clone({ scale: scaleOf(natural) ? scale : 1 });
    stage.style.width = `${viewport.width}px`;
    stage.style.height = `${viewport.height}px`;
    stage.replaceChildren(canvas);
    const sharp = natural.clone({ scale: scale * Math.min(window.devicePixelRatio, 2) });
    canvas.width = Math.max(1, Math.round(sharp.width));
    canvas.height = Math.max(1, Math.round(sharp.height));
    const drawing = page.render({ canvas, viewport: sharp });
    const drawn = Promise.race([drawing.promise, entry.source.workerFailed]).catch(() => { if (!signal.aborted) alert.textContent = translate('pageFailed'); });
    const size = scaleOf(viewport);
    for (const old of entry.overlays) {
      const [x, y] = viewport.convertToViewportPoint(old.x, old.y) as [number, number];
      add(old.content, { x, y, width: old.width * size, height: old.height * size, turned: mod(viewport.rotation - old.turn), added: false });
    }
    for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-symbol]')) {
      const symbol = button.dataset.symbol as SymbolName;
      drawItem(button.querySelector('canvas')!, { content: { symbol, color: colors.black! }, width: 24, height: 24, turned: 0 });
      button.setAttribute('aria-label', translate(symbolKeys[symbol]));
      button.addEventListener('click', () => {
        const side = Math.max(16, 24 * size);
        addNew({ symbol, color: colorOf() }, side, side);
      }, { signal });
    }
    for (const radio of dialog.querySelectorAll('[name="symbol-color"]')) {
      radio.addEventListener('change', () => {
        if (!current || !('symbol' in current.content)) return;
        edited = true;
        current.content = { ...current.content, color: colorOf() };
        drawItem(current.element.querySelector('canvas')!, current);
      }, { signal });
    }
    find('#place-picture').addEventListener('click', () => input.click(), { signal });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) void addPicture(file);
    }, { signal });
    removeButton.addEventListener('click', () => { if (current) remove(current); }, { signal });
    smaller.addEventListener('click', () => { if (current) resize(current, 1 / 1.1); }, { signal });
    larger.addEventListener('click', () => { if (current) resize(current, 1.1); }, { signal });
    confirm.disabled = false;
    const accepted = await Promise.race([confirmed, cancelled]);
    drawing.cancel();
    for (const part of parts) part.inert = true;
    confirm.disabled = true;
    const changed = accepted && edited ? await Promise.race([result(), cancelled]) : undefined;
    listeners.abort();
    await drawn;
    page.cleanup();
    return changed;
  } finally {
    listeners.abort();
    for (const part of parts) part.inert = false;
    canvas.width = canvas.height = 0;
    stage.replaceChildren();
    dialog.close();
  }
}
