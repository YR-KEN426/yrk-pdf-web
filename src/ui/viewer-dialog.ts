import type { PageViewport, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import type { OptionalContentConfig } from 'pdfjs-dist/types/src/display/optional_content_config';
import { distance, readable, scaleFor, type Point, type Scale } from '../cad/measure';
import type { TranslationKey } from '../i18n';
import type { OpenedPdf } from '../pdf/open';
import { drawOverlays } from '../pdf/overlays';
import { allOverlays } from './all-overlays';
import { drawingNotice } from './drawing-notice';
import type { PageEntry, Pages } from './page-list';

/** Pixels of one canvas. Some phones draw nothing on one with more than 16 million. */
const maxPixels = 12_000_000;
/** Pixels of the screen for a point on paper, at most. A hair line of a plan is far apart from the next one then. */
const maxScale = 60;

/** What the user set for a file stays while it is open. It never goes into a saved file. */
const layersOf = new WeakMap<OpenedPdf, Promise<OptionalContentConfig>>();
const scalesOfFile = new WeakMap<OpenedPdf, Promise<Scale[][]>>();
/** Reading the scales takes a while in a large file. There it waits until the ruler is wanted. */
const readAheadBytes = 10_000_000;

function readScales({ file, password }: OpenedPdf): Promise<Scale[][]> {
  const read = async (): Promise<Scale[][]> => {
    const [{ PDFDocument }, { scalesOf }] = await Promise.all([import('@cantoo/pdf-lib'), import('../cad/measure')]);
    const document = await PDFDocument.load(await file.arrayBuffer(), { password: password ?? '', updateMetadata: false });
    return document.getPages().map((_, index) => scalesOf(document, index));
  };
  return read().catch(() => []);
}

/** A drawn part of the page, in units of the page as it is on screen. */
interface Picture { canvas: HTMLCanvasElement; left: number; top: number; width: number; height: number; scale: number }

/** Shows pages large, with zoom, layers and a ruler. Changes nothing in the file. Resolves when the user closes it. */
export async function viewPages(pages: Pages, start: number, translate: (key: TranslationKey) => string, measure = false): Promise<void> {
  const dialog = document.querySelector<HTMLDialogElement>('#viewer-dialog')!;
  const find = <T extends Element>(selector: string): T => dialog.querySelector<T>(selector)!;
  const area = find<HTMLElement>('#viewer-area');
  const paper = find<HTMLElement>('#viewer-paper');
  const sheet = find<HTMLSelectElement>('#viewer-sheet');
  const alert = find<HTMLElement>('#viewer-alert');
  const notes = find<HTMLElement>('#viewer-notes');
  const busy = find<HTMLElement>('#viewer-busy');
  const layersButton = find<HTMLButtonElement>('#viewer-layers');
  const layerPanel = find<HTMLElement>('#layer-panel');
  const layerList = find<HTMLElement>('#layer-list');
  const rulerButton = find<HTMLButtonElement>('#viewer-ruler');
  const rulerBar = find<HTMLElement>('#ruler-bar');
  const result = find<HTMLElement>('#ruler-result');
  const drawing = find<SVGSVGElement>('#ruler-line');
  const label = find<HTMLElement>('#ruler-label');
  const ends = [...dialog.querySelectorAll<HTMLButtonElement>('.ruler-end')];
  const listeners = new AbortController();
  const { signal } = listeners;

  let entry: PageEntry = pages[start]!;
  let page: PDFPageProxy | undefined;
  /** The page at one pixel for a point, turned as the user sees it. */
  let base: PageViewport | undefined;
  /** Pixels of the screen for a point, and where the corner of the page is in the area. */
  let view = { scale: 1, x: 0, y: 0 };
  /** The view still shows the whole page, so it follows the size of the window. */
  let whole = true;
  let layers: OptionalContentConfig | undefined;
  let layersOpen = false;
  let scales: Scale[] | undefined;
  let points: Point[] = [];

  // The whole page stays under the sharp part, so moving never shows an empty page.
  let back: Picture | undefined;
  let detail: Picture | undefined;
  let backStale = false;
  let detailStale = false;
  let running = false;
  let task: { render: RenderTask; back: boolean } | undefined;
  /** Another page or a closed dialog makes this another object, and late work for the old one is dropped. */
  let visit = {};

  const size = (): [number, number] => [area.clientWidth, area.clientHeight];
  const fitScale = (): number => { const [width, height] = size(); return Math.max(0.001, Math.min((width - 16) / base!.width, (height - 16) / base!.height)); };
  const isOn = (button: HTMLElement): boolean => button.getAttribute('aria-pressed') === 'true';

  function drop(picture: Picture | undefined): void {
    if (!picture) return;
    picture.canvas.width = picture.canvas.height = 0; // Frees the pixels now.
    picture.canvas.remove();
  }

  /** Puts everything where the view has it. */
  function place(): void {
    if (!base) return;
    const [width, height] = size();
    // The middle of the area is always on the page, so the page cannot get lost.
    view.x = Math.min(width / 2, Math.max(width / 2 - base.width * view.scale, view.x));
    view.y = Math.min(height / 2, Math.max(height / 2 - base.height * view.scale, view.y));
    const put = ({ style }: HTMLElement, left: number, top: number, wide: number, high: number): void => {
      style.left = `${view.x + left * view.scale}px`;
      style.top = `${view.y + top * view.scale}px`;
      style.width = `${wide * view.scale}px`;
      style.height = `${high * view.scale}px`;
    };
    put(paper, 0, 0, base.width, base.height);
    for (const picture of [back, detail]) if (picture) put(picture.canvas, picture.left, picture.top, picture.width, picture.height);
    showRuler();
  }

  let timer = 0;
  function moved(): void {
    place();
    detailStale = true;
    if (task && !task.back) task.render.cancel();
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void draw(), 120); // Drawing at every step of a move would only slow it down.
  }

  function fit(): void {
    if (!base) return;
    const [width, height] = size();
    const scale = fitScale();
    view = { scale, x: (width - base.width * scale) / 2, y: (height - base.height * scale) / 2 };
    whole = true;
    moved();
  }

  /** Zooms, with the page under a point of the area staying there. */
  function zoom(factor: number, x = area.clientWidth / 2, y = area.clientHeight / 2): void {
    if (!base) return;
    const least = fitScale();
    const scale = Math.min(Math.max(maxScale, least), Math.max(least, view.scale * factor));
    if (scale === least && factor < 1) return fit();
    const own = scale / view.scale;
    view = { scale, x: x - (x - view.x) * own, y: y - (y - view.y) * own };
    whole = false;
    moved();
  }

  function pan(x: number, y: number): void {
    view.x += x;
    view.y += y;
    whole = false;
    moved();
  }

  async function picture(own: object, isBack: boolean): Promise<Picture | undefined> {
    const [width, height] = size();
    const { scale: shown, x, y } = view;
    const fitted = fitScale();
    const scale = isBack ? fitted : shown;
    // Only what is in the area, however large the page is at this zoom.
    const left = isBack ? 0 : Math.max(0, -x / shown);
    const top = isBack ? 0 : Math.max(0, -y / shown);
    const right = isBack ? base!.width : Math.min(base!.width, (width - x) / shown);
    const bottom = isBack ? base!.height : Math.min(base!.height, (height - y) / shown);
    const [wide, high] = [right - left, bottom - top];
    if (!(wide > 0 && high > 0)) return undefined;
    const sharp = Math.min(Math.min(window.devicePixelRatio, 2) * scale, Math.sqrt(maxPixels / (wide * high)));
    const viewport = page!.getViewport({ scale: sharp, rotation: base!.rotation, offsetX: -left * sharp, offsetY: -top * sharp });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(wide * sharp));
    canvas.height = Math.max(1, Math.round(high * sharp));
    const { source } = entry;
    const position = pages.indexOf(entry);
    const render = page!.render({ canvas, viewport, ...layers && { optionalContentConfigPromise: Promise.resolve(layers) } });
    task = { render, back: isBack };
    try {
      await Promise.race([render.promise, source.workerFailed]);
      const overlays = await allOverlays(entry, position, pages.length);
      if (visit !== own) throw new Error('left');
      drawOverlays(canvas.getContext('2d')!, viewport.transform, overlays);
      return { canvas, left, top, width: wide, height: high, scale: sharp };
    } catch (error) {
      canvas.width = canvas.height = 0;
      if (visit !== own || error instanceof Error && error.name === 'RenderingCancelledException') return undefined;
      throw error;
    } finally {
      task = undefined;
    }
  }

  /** Draws what is out of date, one picture at a time. */
  async function draw(): Promise<void> {
    if (running || !base) return;
    running = true;
    const slow = window.setTimeout(() => { busy.hidden = false; }, 400);
    try {
      while (base && (backStale || detailStale)) {
        const own = visit;
        // At the size of the whole page, the picture of it is enough. Drawing the other one too would keep both in memory.
        const isBack = backStale && (!back || !detailStale || whole);
        if (isBack) backStale = false;
        else {
          detailStale = false;
          // The picture of the whole page can be sharp enough.
          if (!backStale && back && (whole || back.scale >= Math.min(window.devicePixelRatio, 2) * view.scale * 0.99)) {
            drop(detail);
            detail = undefined;
            continue;
          }
        }
        const made = await picture(own, isBack);
        if (!made) continue;
        if (visit !== own) { drop(made); continue; }
        drop(isBack ? back : detail);
        if (isBack) back = made;
        else detail = made;
        made.canvas.setAttribute('aria-hidden', 'true');
        if (isBack) paper.after(made.canvas);
        else drawing.before(made.canvas);
        place();
      }
    } catch {
      backStale = detailStale = false;
      if (dialog.open) alert.textContent = translate('pageFailed');
    } finally {
      running = false;
      window.clearTimeout(slow);
      busy.hidden = true;
    }
  }

  const toPage = (x: number, y: number): Point => {
    const [pageX, pageY] = base!.convertToPdfPoint((x - view.x) / view.scale, (y - view.y) / view.scale) as [number, number];
    return [pageX, pageY];
  };
  const toArea = ([x, y]: Point): Point => {
    const [left, top] = base!.convertToViewportPoint(x, y) as [number, number];
    return [left * view.scale + view.x, top * view.scale + view.y];
  };

  /** The part of the page the line is in, when it has a scale. */
  function measured(): Scale & { mm: number } | 'across' | 'none' | undefined {
    const [from, to] = points;
    if (!from || !to || !scales) return undefined;
    const part = scaleFor(scales, from, to);
    if (part === 'across') return part;
    return part?.mm === undefined ? 'none' : { ...part, mm: part.mm };
  }

  function showRuler(): void {
    const on = isOn(rulerButton);
    const placed = on && base ? points.map(toArea) : [];
    ends.forEach((end, index) => {
      const at = placed[index];
      end.hidden = !at;
      if (at) [end.style.left, end.style.top] = [`${at[0]}px`, `${at[1]}px`];
    });
    const [from, to] = placed;
    drawing.toggleAttribute('hidden', !to);
    label.hidden = true;
    if (!from || !to) return;
    for (const line of drawing.querySelectorAll('line')) {
      [['x1', from[0]], ['y1', from[1]], ['x2', to[0]], ['y2', to[1]]].forEach(([name, value]) => line.setAttribute(name as string, String(value)));
    }
    const found = measured();
    if (!found || typeof found === 'string') return;
    label.hidden = false;
    label.textContent = lengthText(found.mm);
    [label.style.left, label.style.top] = [`${(from[0] + to[0]) / 2}px`, `${(from[1] + to[1]) / 2}px`];
  }

  function lengthText(mm: number): string {
    const { value, unit } = readable(distance(points[0]!, points[1]!) * mm);
    return `${Number(value).toLocaleString('en-US', { minimumFractionDigits: unit === 'm' ? 3 : 1 })} ${translate(unit === 'm' ? 'unitM' : 'unitMm')}`;
  }

  /** Says what the ruler found, after a point was put down or moved. */
  function showResult(): void {
    showRuler();
    const found = measured();
    if (!found) result.textContent = translate(points.length === 2 ? 'loading' : points.length ? 'rulerSecond' : 'rulerFirst');
    else if (found === 'across') result.textContent = translate('rulerAcross');
    else if (found === 'none') result.textContent = translate('rulerNoScaleHere');
    else {
      const source = [found.name, found.ratio].filter(Boolean).join(' ');
      result.textContent = translate('rulerLength').replace('{length}', lengthText(found.mm)) + (source ? ` (${source})` : '');
    }
  }

  function addPoint(x: number, y: number): void {
    if (!base) return;
    const [left, top] = [(x - view.x) / view.scale, (y - view.y) / view.scale];
    if (left < 0 || top < 0 || left > base.width || top > base.height) return;
    points = points.length === 1 ? [points[0]!, toPage(x, y)] : [toPage(x, y)];
    showResult();
  }

  /** Why nothing on this page can be measured. Empty when it can, or while that is not known yet. */
  function noRuler(): string {
    if (entry.source.drawing?.unitsKnown === false) return translate('rulerNoUnit'); // The converter guesses a scale then.
    return scales && !scales.some(({ mm }) => mm !== undefined) ? translate('rulerNoScale') : '';
  }

  /** The button stays, so people see that there is a ruler, and learn why it does not work here. */
  function showRulerButton(): void {
    const reason = noRuler();
    rulerButton.title = reason;
    if (reason) rulerButton.setAttribute('aria-disabled', 'true');
    else rulerButton.removeAttribute('aria-disabled');
    if (!reason || !isOn(rulerButton)) return;
    points = [];
    setRuler(false);
    rulerBar.hidden = false;
    result.textContent = reason;
  }

  function setRuler(on: boolean): void {
    rulerButton.setAttribute('aria-pressed', String(on));
    area.classList.toggle('measuring', on);
    rulerBar.hidden = !on;
    if (!on) return showRuler();
    showResult();
    showRulerButton();
    if (isOn(rulerButton)) void loadScales();
  }

  async function loadScales(): Promise<void> {
    if (scales) return;
    const own = visit;
    const { source, index } = entry;
    let reading = scalesOfFile.get(source);
    if (!reading) scalesOfFile.set(source, reading = readScales(source));
    const all = await reading;
    if (visit !== own) return;
    scales = all[index] ?? [];
    if (isOn(rulerButton)) showResult();
    showRulerButton();
  }

  function showLayers(): void {
    const groups = layers ? [...layers as unknown as Iterable<[string, { name: string | null; visible: boolean }]>] : [];
    layersButton.hidden = !groups.length;
    layerPanel.hidden = !groups.length || !layersOpen;
    layersButton.setAttribute('aria-expanded', String(!layerPanel.hidden));
    layerList.replaceChildren(...groups.sort((one, other) => (one[1].name ?? '').localeCompare(other[1].name ?? '', undefined, { numeric: true })).map(([id, group]) => {
      const row = document.createElement('label');
      row.className = 'check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = group.visible;
      box.addEventListener('change', () => { layers!.setVisibility(id, box.checked, false); layersChanged(); });
      const text = document.createElement('span');
      text.textContent = group.name || '–';
      row.append(box, text);
      return row;
    }));
  }

  function layersChanged(): void {
    backStale = detailStale = true;
    task?.render.cancel();
    void draw();
  }

  function setAllLayers(visible: boolean): void {
    for (const [id] of layers as unknown as Iterable<[string, unknown]>) layers!.setVisibility(id, visible, false);
    for (const box of layerList.querySelectorAll('input')) box.checked = visible;
    layersChanged();
  }

  /** Stops the work for the page on screen, and frees what it holds. */
  function leave(): void {
    visit = {};
    window.clearTimeout(timer);
    task?.render.cancel();
    backStale = detailStale = false;
    drop(back);
    drop(detail);
    back = detail = base = undefined;
    page?.cleanup();
    page = undefined;
    scales = undefined;
    points = [];
  }

  async function open(next: PageEntry): Promise<void> {
    leave();
    const own = visit;
    entry = next;
    const { source, index, rotation } = entry;
    alert.textContent = '';
    notes.textContent = drawingNotice([source], translate);
    notes.hidden = !notes.textContent;
    paper.hidden = true;
    layers = undefined; // Until the ones of this file are there, nothing may change those of the last one.
    showLayers();
    setRuler(isOn(rulerButton));
    showRulerButton();
    try {
      let reading = layersOf.get(source);
      if (!reading) layersOf.set(source, reading = source.document.getOptionalContentConfig());
      const [loaded, config] = await Promise.race([Promise.all([source.document.getPage(index + 1), reading]), source.workerFailed]);
      if (visit !== own) return;
      page = loaded;
      layers = config;
      base = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
      paper.hidden = false;
      showLayers();
      backStale = true;
      fit();
      if (source.file.size < readAheadBytes) void loadScales();
    } catch {
      if (visit === own) alert.textContent = translate('pageFailed');
    }
  }

  // One finger moves the page, two fingers zoom. A short touch puts a point of the ruler down.
  const fingers = new Map<number, Point>();
  let tap: Point | undefined;
  let pressed: EventTarget | null = null;
  let releasedAt = -Infinity;
  const at = (event: MouseEvent): Point => { const box = area.getBoundingClientRect(); return [event.clientX - box.left - area.clientLeft, event.clientY - box.top - area.clientTop]; };
  area.addEventListener('pointerdown', event => {
    pressed = event.target;
    if (event.button || event.target instanceof Element && event.target.closest('button, #layer-panel')) return;
    area.setPointerCapture(event.pointerId);
    fingers.set(event.pointerId, at(event));
    tap = fingers.size === 1 ? at(event) : undefined;
  }, { signal });
  area.addEventListener('pointermove', event => {
    const before = fingers.get(event.pointerId);
    if (!before) return;
    const now = at(event);
    if (tap) {
      if (distance(tap, now) < 6) return; // A finger is never quite still.
      tap = undefined;
    }
    fingers.set(event.pointerId, now);
    const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
    if (!other) return pan(now[0] - before[0], now[1] - before[1]);
    const middle = (one: Point): Point => [(one[0] + other[0]) / 2, (one[1] + other[1]) / 2];
    const [from, to] = [middle(before), middle(now)];
    view.x += to[0] - from[0];
    view.y += to[1] - from[1];
    zoom(Math.max(1, distance(now, other)) / Math.max(1, distance(before, other)), ...to);
  }, { signal });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) area.addEventListener(end, event => {
    if (!fingers.delete(event.pointerId)) return;
    if (end === 'pointerup' && tap && isOn(rulerButton)) { addPoint(...tap); releasedAt = event.timeStamp; }
    tap = undefined;
  }, { signal });
  area.addEventListener('wheel', event => {
    if (event.target instanceof Element && event.target.closest('#layer-panel')) return;
    event.preventDefault();
    // Lines or pages instead of pixels in some browsers. A pinch on a touch pad comes with Ctrl, in small steps.
    const step = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
    zoom(Math.exp(-Math.max(-300, Math.min(300, step)) * (event.ctrlKey ? 0.01 : 0.002)), ...at(event));
  }, { signal, passive: false });
  area.addEventListener('keydown', event => {
    if (event.target !== area || event.ctrlKey || event.altKey || event.metaKey) return;
    const [x, y] = ({ ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] } as Record<string, [number, number]>)[event.key] ?? [0, 0];
    if (x || y) pan(x, y);
    else if (event.key === '+' || event.key === '=') zoom(1.25);
    else if (event.key === '-') zoom(1 / 1.25);
    else if (event.key === '0') fit();
    else if (event.key === 'Enter' && isOn(rulerButton)) addPoint(area.clientWidth / 2, area.clientHeight / 2);
    else return;
    event.preventDefault();
  }, { signal });

  ends.forEach((end, index) => {
    const move = (x: number, y: number): void => {
      if (!base || !points[index]) return;
      const inside = (value: number, offset: number, length: number): number => Math.min(offset + length * view.scale, Math.max(offset, value));
      points[index] = toPage(inside(x, view.x, base.width), inside(y, view.y, base.height));
      showResult();
    };
    let dragged = false;
    end.setAttribute('aria-label', translate('rulerEnd').replace('{n}', String(index + 1)));
    end.addEventListener('pointerdown', event => {
      if (event.button || !points[index]) return;
      end.setPointerCapture(event.pointerId);
      const from = at(event);
      const old = toArea(points[index]!);
      const drag = new AbortController();
      dragged = false;
      end.addEventListener('pointermove', next => {
        if (next.pointerId !== event.pointerId) return;
        const now = at(next);
        if (!dragged && distance(from, now) < 4) return;
        dragged = true;
        move(old[0] + now[0] - from[0], old[1] + now[1] - from[1]);
      }, { signal: drag.signal });
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) end.addEventListener(name, ({ pointerId, timeStamp }) => { if (pointerId !== event.pointerId) return; if (dragged) releasedAt = timeStamp; drag.abort(); }, { signal: drag.signal });
    }, { signal });
    // The next distance often starts where the last one ended.
    end.addEventListener('click', event => {
      // The click right after moving an end, or after a touch that puts one down, is not a wish to start there.
      // Screen readers click without a press, but later.
      if (event.detail && (dragged || pressed !== end) && event.timeStamp - releasedAt < 300 || points.length !== 2) return;
      points = [points[index]!];
      showResult();
      ends[0]!.focus();
    }, { signal });
    end.addEventListener('keydown', event => {
      const step = event.shiftKey ? 10 : 1;
      const [x, y] = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[event.key] ?? [0, 0];
      if (!x && !y || !points[index]) return;
      event.preventDefault();
      const old = toArea(points[index]!);
      move(old[0] + x, old[1] + y);
    }, { signal });
  });

  find('#viewer-in').addEventListener('click', () => zoom(1.5), { signal });
  find('#viewer-out').addEventListener('click', () => zoom(1 / 1.5), { signal });
  find('#viewer-fit').addEventListener('click', fit, { signal });
  rulerButton.addEventListener('click', () => { points = []; setRuler(!isOn(rulerButton)); }, { signal });
  layersButton.addEventListener('click', () => {
    layersOpen = !layersOpen;
    layerPanel.hidden = !layersOpen;
    layersButton.setAttribute('aria-expanded', String(!layerPanel.hidden));
  }, { signal });
  find('#layers-show').addEventListener('click', () => setAllLayers(true), { signal });
  find('#layers-hide').addEventListener('click', () => setAllLayers(false), { signal });
  sheet.addEventListener('change', () => void open(pages[Number(sheet.value)]!), { signal });
  find('#viewer-close').addEventListener('click', () => dialog.close(), { signal });
  let corner = { left: 0, top: 0 };
  let windowSize = [window.innerWidth, window.innerHeight];
  let [wide, high] = size();
  const watcher = new ResizeObserver(() => {
    const { left, top } = area.getBoundingClientRect();
    const [right, down] = [corner.left - left, corner.top - top];
    corner = { left, top };
    const [width, height] = size();
    const [wider, higher] = [width - wide, height - high];
    [wide, high] = [width, height];
    if (!base) return;
    backStale = true;
    const { innerWidth, innerHeight } = window;
    const sameWindow = innerWidth === windowSize[0] && innerHeight === windowSize[1];
    windowSize = [innerWidth, innerHeight];
    // The answer of the ruler can take more room. The page must not move away from under the finger then.
    if (points.length && sameWindow) { view.x += right; view.y += down; moved(); }
    else if (whole) fit();
    else { view.x += wider / 2; view.y += higher / 2; moved(); } // What is in the middle stays there.
  });

  sheet.replaceChildren(...pages.map(({ source, index }, position) => {
    const name = source.drawing?.pages[index];
    return new Option(name ? `${position + 1} · ${name}` : translate('pageLabel').replace('{n}', String(position + 1)), String(position), false, position === start);
  }));
  sheet.parentElement!.hidden = pages.length < 2;
  layerPanel.hidden = true;
  layersButton.hidden = true;
  layers = undefined;
  setRuler(measure);
  const closed = new Promise<void>(resolve => { dialog.addEventListener('close', () => { if (!dialog.open) resolve(); }, { signal }); });
  dialog.showModal();
  find<HTMLElement>('#viewer-title').focus();
  watcher.observe(area);
  try {
    void open(entry);
    await closed;
  } finally {
    watcher.disconnect();
    listeners.abort();
    leave();
    layerList.replaceChildren();
    sheet.replaceChildren();
  }
}
