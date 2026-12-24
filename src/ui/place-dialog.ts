import type { PageViewport } from 'pdfjs-dist';
import type { TranslationKey } from '../i18n';
import { parseAmount } from '../thai/amount-in-words';
import { OpenProblem, maxFileBytes, problemKind } from '../pdf/open';
import { drawContent, lineHeight, missingIn, recolored, type Overlay, type SymbolContent, type SymbolName, type TextContent } from '../pdf/overlays';
import { readPicture } from '../pdf/pictures';
import { askAmount } from './amount-dialog';
import { whenCancelled, type Ask } from './ask';
import { colors } from './colors';
import type { PageEntry } from './page-list';
import { problems } from './problems';
import { askSignature, type Signature } from './signature-dialog';
import { askStamp } from './stamp-dialog';

/** Larger pictures are only made smaller for the screen. The file gets the whole picture. */
const screenPixels = 2000;
/** Points, for a new text. */
const textSize = 16;
const [minTextSize, maxTextSize] = [4, 300];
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
  /** Goes on every page, not only on the chosen ones. */
  everyPage?: boolean;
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
  context.scale(density, -density);
  drawContent(context, content, width, height);
}

export type PlaceStart = 'text' | 'signature' | 'amount' | 'stamp';

export interface PlaceOptions {
  /** The number of the page, for the title. */
  number: number;
  /** New things go on these pages too. */
  others: PageEntry[];
  /** Every page of the file. */
  all: readonly PageEntry[];
  /** What to add first. */
  start?: PlaceStart;
}

/**
 * Lets the user put text, pictures and symbols on a page, and move, size or remove those already there. New ones also go on the
 * other pages, at the same place. Resolves to the overlays of each page that changed, or undefined when the user cancels.
 */
export async function placeOnPage(entry: PageEntry, { number, others, all, start }: PlaceOptions, translate: (key: TranslationKey) => string, ask: Ask): Promise<Map<number, Overlay[]> | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>('#place-dialog')!;
  const find = <T extends HTMLElement>(selector: string): T => dialog.querySelector<T>(selector)!;
  const area = find('#place-area');
  const stage = find('#place-stage');
  const alert = find('#place-alert');
  const input = find<HTMLInputElement>('#picture-input');
  const removeButton = find<HTMLButtonElement>('#place-remove');
  const [smaller, larger] = [find<HTMLButtonElement>('#place-smaller'), find<HTMLButtonElement>('#place-larger')];
  const confirm = find<HTMLButtonElement>('#place-confirm');
  const textTools = find('#text-tools');
  const textInput = find<HTMLTextAreaElement>('#text-input');
  const sizeInput = find<HTMLInputElement>('#text-size');
  const boldInput = find<HTMLInputElement>('#text-bold');
  const alignInput = find<HTMLSelectElement>('#text-align');
  const widthInput = find<HTMLInputElement>('#text-width');
  const listeners = new AbortController();
  const { signal } = listeners;
  const items: Item[] = [];
  let current: Item | undefined;
  let viewport: PageViewport | undefined;
  let edited = false;
  /** What the user is dragging, and whether that is by its handle. */
  const dragged = new Map<Item, boolean>();
  /** The tools for text take room on the screen. */
  let textRoom = start === 'text' || start === 'amount' || entry.overlays.some(({ content }) => 'lines' in content);
  /** Pictures and fonts still being read. Confirming now would leave them out. */
  let reading = 0;
  /** Things the user chose that are not on the page yet. */
  let coming = 0;
  /** Units of the screen for a point on paper. */
  let scale = 1;
  let text: typeof import('../thai/text-box') | undefined;
  let fonts: import('../thai/text-box').Fonts | undefined;

  const colorOf = (): SymbolContent['color'] => colors[find<HTMLInputElement>('[name="symbol-color"]:checked').value]!;

  function select(item: Item | undefined): void {
    current = item;
    for (const other of items) other.element.classList.toggle('current', other === item);
    for (const button of [removeButton, smaller, larger]) button.disabled = !item;
    showTextTools();
  }

  /** The font size of a text on the screen. */
  const letterSize = (item: Item): number => 'lines' in item.content ? item.width / item.content.width : 0;

  function showTextTools(): void {
    const content = current?.content;
    const isText = !!content && 'lines' in content;
    // Once there, they stay: the page below must not move under the pointer.
    textRoom ||= isText;
    textTools.hidden = !textRoom;
    textTools.inert = !isText;
    if (!isText) textInput.value = '';
    if (!content || 'bitmap' in content) return;
    const color = Object.keys(colors).find(name => colors[name]!.every((part, index) => part === content.color[index]));
    if (color) find<HTMLInputElement>(`[name="symbol-color"][value="${color}"]`).checked = true;
    if (!('lines' in content)) return;
    // What the user is typing in stays as it is.
    if (textInput.value !== content.text) textInput.value = content.text;
    if (document.activeElement !== sizeInput) sizeInput.value = String(Math.round(letterSize(current!) / scale * 10) / 10);
    boldInput.checked = content.weight === 'bold';
    alignInput.value = content.align;
    widthInput.value = String(Math.round(current!.width / viewport!.width * 100));
  }

  /** Breaks the lines of a text again after a change. Its top left corner stays where it is. */
  function changeText(item: Item, change: Partial<Pick<TextContent, 'text' | 'weight' | 'align' | 'color'>> & { size?: number; width?: number }): void {
    if (!('lines' in item.content) || !text || !fonts) return;
    edited = true;
    const { size: wanted, width = item.width, ...style } = change;
    const size = Math.max(minTextSize * scale, Math.min(maxTextSize * scale, wanted ?? letterSize(item)));
    const before = [item.width, item.height] as const;
    // Room for one letter at least.
    item.width = Math.max(size, Math.min(2 * Math.max(viewport!.width, viewport!.height), width));
    const content = text.layText(fonts, { ...item.content, ...style }, item.width / size);
    item.content = content;
    item.height = content.lines.length * lineHeight(content.font) * size;
    const [right, down] = [(item.width - before[0]) / 2, (item.height - before[1]) / 2];
    const angle = item.turned * Math.PI / 180;
    item.x += right * Math.cos(angle) - down * Math.sin(angle);
    item.y += right * Math.sin(angle) + down * Math.cos(angle);
    settle(item);
    drawItem(item.element.querySelector('canvas')!, item);
    item.element.classList.toggle('empty', !content.text.trim());
    item.element.setAttribute('aria-label', content.text.trim() || translate('textBox'));
    showTextTools();
    const missing = missingIn(content);
    alert.textContent = missing.length ? translate('textMissing').replace('{text}', missing.join(' ')) : '';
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
    // The handle stays under the pointer: it takes its new place once the user lets go.
    if (dragged.get(item)) return;
    // How far the handle reaches in. On something small it would cover all of it, and leave nothing to move it by.
    const grip = Math.min(14, Math.max(width, height) / 4);
    element.style.setProperty('--grip', `${grip}px`);
    // The page cuts off what is outside it: there the handle goes to the other side. The width of a text only follows its right side.
    const out = 28 - grip;
    const [outRight, outBottom] = [item.x + width / 2 + out > viewport!.width, item.y + height / 2 + out > viewport!.height];
    const canTurn = !('lines' in item.content);
    element.classList.toggle('handle-left', canTurn && outRight && item.x - width / 2 - out >= 0);
    element.classList.toggle('handle-top', canTurn && outBottom && item.y - height / 2 - out >= 0);
  }

  function resize(item: Item, factor: number): void {
    if ('lines' in item.content) {
      const size = letterSize(item);
      // The box grows along, so the lines stay as they are.
      const own = Math.max(minTextSize * scale / size, Math.min(maxTextSize * scale / size, factor));
      changeText(item, { size: size * own, width: item.width * own });
      return;
    }
    edited = true;
    const most = 2 * Math.max(viewport!.width, viewport!.height);
    const least = Math.max(6 / Math.min(item.width, item.height), 6 / Math.max(item.width, item.height));
    const own = Math.min(most / Math.max(item.width, item.height), Math.max(least, factor));
    item.width *= own;
    item.height *= own;
    settle(item);
    drawItem(item.element.querySelector('canvas')!, item);
  }

  const isBlank = ({ content }: Item): boolean => 'lines' in content && !content.text.trim();

  /** What was there before, as it was. */
  let before: Item[] = [];
  function hasChanges(): boolean {
    const old = items.filter(item => !item.added);
    return coming > 0 || items.some(item => item.added && !isBlank(item)) || old.length !== before.length
      || old.some((item, index) => (['content', 'x', 'y', 'width', 'height'] as const).some(name => item[name] !== before[index]![name]));
  }

  function remove(item: Item): void {
    if (!item.added || !isBlank(item)) edited = true;
    const index = items.indexOf(item);
    items.splice(index, 1);
    dragged.delete(item);
    item.element.remove();
    const next = items[Math.min(index, items.length - 1)];
    select(next);
    (next?.element ?? find('#place-picture')).focus();
    showOthers();
  }

  function add(content: Overlay['content'], place: Pick<Item, 'x' | 'y' | 'width' | 'height' | 'turned' | 'added'>): Item {
    const element = document.createElement('div');
    element.className = 'placed';
    element.tabIndex = 0;
    element.setAttribute('role', 'group');
    element.setAttribute('aria-label', 'picture' in content ? content.picture.name : 'parts' in content ? content.name
      : 'lines' in content ? content.text.trim() || translate('textBox') : translate('symbol' in content ? symbolKeys[content.symbol] : 'signature'));
    if ('lines' in content) element.classList.add('text', ...content.text.trim() ? [] : ['empty']);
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
      if (event.button || dragged.has(item)) return; // One finger at a time on each thing.
      event.preventDefault();
      element.focus({ preventScroll: true });
      element.setPointerCapture(event.pointerId);
      const start = { x: event.clientX, y: event.clientY, itemX: item.x, itemY: item.y, width: item.width };
      const sizing = event.target === handle;
      dragged.set(item, sizing);
      // The corner follows the pointer, wherever on the handle that is.
      const cornerX = element.offsetWidth / (element.classList.contains('handle-left') ? -2 : 2);
      const cornerY = element.offsetHeight / (element.classList.contains('handle-top') ? -2 : 2);
      const distance = (at: PointerEvent): number => Math.max(1, Math.hypot(cornerX + at.clientX - start.x, cornerY + at.clientY - start.y));
      let before = distance(event);
      const drag = new AbortController();
      element.addEventListener('pointermove', move => {
        if (move.pointerId !== event.pointerId) return;
        if (sizing) {
          const now = distance(move);
          // The corner of a text sets its width. A text on its side has no corner to follow.
          if ('lines' in item.content) changeText(item, { width: item.turned ? item.width * now / before : start.width + move.clientX - start.x });
          else resize(item, now / before);
          before = now;
        } else {
          edited = true;
          item.x = start.itemX + move.clientX - start.x;
          item.y = start.itemY + move.clientY - start.y;
          settle(item);
        }
      }, { signal: drag.signal });
      for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) element.addEventListener(end, ({ pointerId }) => {
        if (pointerId !== event.pointerId) return; // Another finger.
        drag.abort();
        dragged.delete(item);
        settle(item);
      }, { signal: drag.signal });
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
      else if (event.key === 'Enter' && 'lines' in item.content) textInput.focus();
      else if (event.key === 'Delete' || event.key === 'Backspace') remove(item);
      else return;
      event.preventDefault();
    }, { signal });
    return item;
  }

  /** Puts something new in the part of the page that shows, a little lower each time. */
  function addNew(content: Overlay['content'], width: number, height: number): Item {
    edited ||= !('lines' in content) || Boolean(content.text); // An empty text is nothing yet.
    const shown = Math.min(viewport!.height, area.clientHeight);
    const offset = items.filter(item => item.added).length % 8 * 14;
    const item = add(content, { x: viewport!.width / 2 + offset, y: Math.min(viewport!.height, area.scrollTop + shown / 2 + offset), width, height, turned: 0, added: true });
    item.element.focus({ preventScroll: true });
    return item;
  }

  async function loadText(): Promise<void> {
    if (fonts) return;
    const module = await import('../thai/text-box');
    [text, fonts] = [module, await module.loadFonts()];
  }

  async function addText(written = ''): Promise<void> {
    alert.textContent = '';
    reading++;
    if (written) coming++;
    confirm.disabled = true;
    textRoom = true;
    showTextTools();
    try {
      await loadText();
      if (signal.aborted) return;
      const size = textSize * scale;
      const width = Math.max(viewport!.width * 0.6, Math.min(viewport!.width * 0.9, (text!.naturalWidth(fonts!.regular, written) + 0.1) * size));
      const content = text!.layText(fonts!, { text: written, weight: 'regular', align: 'left', color: colorOf() }, width / size);
      addNew(content, width, content.lines.length * lineHeight(content.font) * size);
      textInput.focus();
    } catch (error) {
      if (!signal.aborted) alert.textContent = translate(problems[problemKind(error)][0]);
    } finally {
      reading--;
      if (written) coming--;
      if (!signal.aborted) confirm.disabled = reading > 0;
    }
  }

  async function addAmount(): Promise<void> {
    const item = current;
    const typed = item && 'lines' in item.content ? item.content.text : '';
    const words = await askAmount(typed, translate);
    if (!words || signal.aborted) return;
    // The words take the place of the amount they came from. Anything else the user wrote stays.
    if (item && item === current && (!typed.trim() || parseAmount(typed) !== undefined) && 'lines' in item.content) changeText(item, { text: words });
    else await addText(words);
  }

  async function addSignature(): Promise<void> {
    const signature: Signature | undefined = await askSignature(translate);
    if (!signature || signal.aborted) return;
    const ratio = 'shapes' in signature ? signature.height : signature.height / signature.width;
    const width = Math.min(viewport!.width * 0.35, viewport!.height * 0.35 / ratio);
    if ('shapes' in signature) {
      addNew(signature, width, width * ratio);
      return;
    }
    await addPicture(new File([signature.bytes], translate('signature'), { type: 'image/png' }), width);
  }

  async function addStamp(): Promise<void> {
    const stamp = await askStamp(all.length, translate);
    if (!stamp || signal.aborted) return;
    const { content, everyPage } = stamp;
    const size = Math.min(scale, viewport!.width * 0.7 / content.width, viewport!.height * 0.7 / content.height);
    addNew(content, content.width * size, content.height * size).everyPage = everyPage;
    showOthers();
  }

  async function addPicture(file: File, wanted?: number): Promise<void> {
    alert.textContent = '';
    reading++;
    coming++;
    confirm.disabled = true;
    try {
      if (file.size > maxFileBytes) throw new OpenProblem('tooLarge');
      const picture = await readPicture(file);
      const scale = Math.min(1, screenPixels / Math.max(picture.width, picture.height));
      const blob = new Blob([picture.bytes as Uint8Array<ArrayBuffer>], { type: `image/${picture.kind}` });
      const bitmap = await createImageBitmap(blob, scale < 1
        ? { resizeWidth: Math.max(1, Math.round(picture.width * scale)), resizeHeight: Math.max(1, Math.round(picture.height * scale)), resizeQuality: 'high' } : {});
      if (signal.aborted) return bitmap.close();
      const fit = wanted ? wanted / picture.width : Math.min(viewport!.width * 0.4 / picture.width, viewport!.height * 0.4 / picture.height);
      addNew({ picture, bitmap }, picture.width * fit, picture.height * fit);
    } catch (error) {
      if (signal.aborted) return;
      const kind = problemKind(error);
      alert.textContent = translate(kind === 'unsupported' || kind === 'corrupt' ? 'pictureUnreadable' : problems[kind][0]);
    } finally {
      reading--;
      coming--;
      if (!signal.aborted) confirm.disabled = reading > 0;
    }
  }

  function overlay(item: Item, view: PageViewport, turn: number, x: number, y: number, unit: number): Overlay {
    const [pageX, pageY] = view.convertToPdfPoint(x, y) as [number, number];
    return { content: item.content, x: pageX, y: pageY, width: item.width / unit, height: item.height / unit, turn: mod(turn - item.turned) };
  }

  async function result(): Promise<Map<number, Overlay[]>> {
    const view = viewport!;
    const unit = scaleOf(view);
    const used = items.filter(item => !isBlank(item));
    const changed = new Map([[entry.id, used.map(item => overlay(item, view, view.rotation, item.x, item.y, unit))]]);
    const added = used.filter(item => item.added);
    for (const other of all) {
      const chosen = others.includes(other);
      const own = added.filter(item => chosen || item.everyPage);
      if (!own.length || other.id === entry.id) continue;
      const { viewport: otherView } = await viewOf(other);
      const [width, height] = [otherView.width / view.width, otherView.height / view.height];
      // The same size on paper, at the same place of the page. Pages can have units of their own.
      changed.set(other.id, [...other.overlays, ...own.map(item => {
        const [wide, high] = item.turned % 180 ? [item.height, item.width] : [item.width, item.height];
        let [x, y, smaller] = [item.x * width, item.y * height, 1];
        // What is whole on this page stays whole on a smaller one.
        if (item.x >= wide / 2 - 1 && item.x <= view.width - wide / 2 + 1 && item.y >= high / 2 - 1 && item.y <= view.height - high / 2 + 1) {
          const [across, down] = [wide / view.scale, high / view.scale];
          if (across > otherView.width || down > otherView.height) smaller = 0.95 * Math.min(otherView.width / across, otherView.height / down);
          const [halfWide, halfHigh] = [across * smaller / 2, down * smaller / 2];
          x = Math.max(halfWide, Math.min(otherView.width - halfWide, x));
          y = Math.max(halfHigh, Math.min(otherView.height - halfHigh, y));
        }
        return overlay(item, otherView, otherView.rotation, x, y, view.scale * scaleOf(otherView) / smaller);
      })]);
    }
    return changed;
  }

  find('#place-title').textContent = translate('placeTitle').replace('{n}', String(number));
  const more = find('#place-others');
  /** Says where else new things go. */
  function showOthers(): void {
    const every = items.some(item => item.everyPage) && others.length < all.length - 1;
    more.hidden = !others.length && !every;
    more.textContent = [
      ...others.length ? [translate(others.length === 1 ? 'placeOther' : 'placeOthers').replace('{n}', String(others.length))] : [],
      ...every ? [translate('stampEveryPageNote').replace('{n}', String(all.length))] : [],
    ].join(' ');
  }
  showOthers();
  alert.textContent = '';
  confirm.disabled = true;
  select(undefined);
  dialog.showModal();
  find('#place-title').focus();

  // Works at any time, also while a page is being read.
  const { cancelled, dropped } = whenCancelled(dialog, find('#place-cancel'), hasChanges, ask, signal);
  const confirmed = new Promise<true>(resolve => { confirm.addEventListener('click', () => resolve(true), { signal }); });
  const parts = [area, find('.editor-tools'), textTools];
  const canvas = document.createElement('canvas');
  let stopDrawing: (() => Promise<void>) | undefined;
  try {
    const view = await Promise.race([viewOf(entry), cancelled]);
    if (!view) return undefined;
    const { page, viewport: natural } = view;
    const [width, height] = [area.clientWidth - 24, area.clientHeight - 24];
    // Fits the page in the window, but a low window scrolls rather than making it too small to work on.
    scale = Math.min(width / natural.width, Math.max(height, 480) / natural.height, 4);
    viewport = natural.clone({ scale: scaleOf(natural) ? scale : 1 });
    stage.style.width = `${viewport.width}px`;
    stage.style.height = `${viewport.height}px`;
    stage.replaceChildren(canvas);
    const sharp = natural.clone({ scale: scale * Math.min(window.devicePixelRatio, 2) });
    canvas.width = Math.max(1, Math.round(sharp.width));
    canvas.height = Math.max(1, Math.round(sharp.height));
    const drawing = page.render({ canvas, viewport: sharp });
    const drawn = Promise.race([drawing.promise, entry.source.workerFailed]).catch(() => { if (!signal.aborted) alert.textContent = translate('pageFailed'); });
    stopDrawing = async () => {
      drawing.cancel();
      await drawn;
      page.cleanup();
    };
    if (entry.overlays.some(({ content }) => 'lines' in content)) {
      const loaded = await Promise.race([loadText().then(() => true), cancelled]);
      if (!loaded) return undefined;
    }
    const size = scaleOf(viewport);
    for (const old of entry.overlays) {
      const [x, y] = viewport.convertToViewportPoint(old.x, old.y) as [number, number];
      add(old.content, { x, y, width: old.width * size, height: old.height * size, turned: mod(viewport.rotation - old.turn), added: false });
    }
    before = items.map(item => ({ ...item }));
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
        if (!current || 'bitmap' in current.content) return;
        if ('lines' in current.content) {
          changeText(current, { color: colorOf() });
          return;
        }
        edited = true;
        current.content = recolored(current.content, colorOf());
        drawItem(current.element.querySelector('canvas')!, current);
      }, { signal });
    }
    find('#place-text').addEventListener('click', () => void addText(), { signal });
    find('#place-signature').addEventListener('click', () => void addSignature(), { signal });
    find('#place-stamp').addEventListener('click', () => void addStamp(), { signal });
    find('#place-amount').addEventListener('click', () => void addAmount(), { signal });
    textInput.addEventListener('input', () => { if (current) changeText(current, { text: textInput.value }); }, { signal });
    sizeInput.addEventListener('input', () => {
      const wanted = Number(sizeInput.value);
      if (current && wanted >= minTextSize && wanted <= maxTextSize) changeText(current, { size: wanted * scale });
    }, { signal });
    sizeInput.addEventListener('blur', showTextTools, { signal });
    boldInput.addEventListener('change', () => { if (current) changeText(current, { weight: boldInput.checked ? 'bold' : 'regular' }); }, { signal });
    alignInput.addEventListener('change', () => { if (current) changeText(current, { align: alignInput.value as TextContent['align'] }); }, { signal });
    widthInput.addEventListener('input', () => { if (current) changeText(current, { width: viewport!.width * Number(widthInput.value) / 100 }); }, { signal });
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
    if (start) void { text: addText, signature: addSignature, amount: addAmount, stamp: addStamp }[start]();
    const accepted = await Promise.race([confirmed, cancelled]);
    for (const part of parts) part.inert = true;
    confirm.disabled = true;
    if (!accepted || !edited) return undefined;
    const changed = await Promise.race([result(), cancelled]);
    // The pages can be ready while the question is still open.
    return await dropped() ? undefined : changed;
  } finally {
    listeners.abort();
    await stopDrawing?.();
    for (const part of parts) part.inert = false;
    canvas.width = canvas.height = 0;
    stage.replaceChildren();
    textInput.value = alert.textContent = '';
    dialog.close();
  }
}
