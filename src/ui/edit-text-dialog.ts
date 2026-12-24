import type { PageViewport } from 'pdfjs-dist';
import type { TranslationKey } from '../i18n';
import { OpenProblem, problemKind, type OpenedPdf } from '../pdf/open';
import { drawOverlays, missingIn, type TextContent } from '../pdf/overlays';
import type { Refusal, TextLine } from '../pdf/page-text';
import type { LineChange } from '../pdf/text-edit';
import { allOverlays } from './all-overlays';
import { whenCancelled, type Ask } from './ask';
import type { PageEntry } from './page-list';
import { problems } from './problems';

const refusals: Record<Refusal, TranslationKey> = { unreadable: 'editUnreadable', hidden: 'editHidden', style: 'editStyle', shared: 'editShared' };
/** How far from a line a finger may land, in units of the screen. */
const reach = 28;

/** The four corners of a line on the screen, a little larger than its letters. */
function cornersOf(line: TextLine, viewport: PageViewport): [number, number][] {
  const [cos, sin] = [Math.cos(line.angle), Math.sin(line.angle)];
  return ([[0, -0.28], [line.length, -0.28], [line.length, 0.95], [0, 0.95]] as const).map(([along, up]) => viewport.convertToViewportPoint(
    line.x + along * cos - up * line.size * sin, line.y + along * sin + up * line.size * cos,
  ) as [number, number]);
}

function boxOf(corners: [number, number][]): { left: number; top: number; width: number; height: number } {
  const [xs, ys] = [corners.map(([x]) => x), corners.map(([, y]) => y)];
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

/** The color most of an area has, which is what lies behind its letters. */
function backgroundOf(context: CanvasRenderingContext2D, { left, top, width, height }: ReturnType<typeof boxOf>): string {
  const { data } = context.getImageData(Math.floor(left), Math.floor(top), Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
  const counts = new Map<number, number>();
  let [best, most] = [0xffffff, 0];
  for (let at = 0; at < data.length; at += 4) {
    const color = data[at]! << 16 | data[at + 1]! << 8 | data[at + 2]!;
    const count = (counts.get(color) ?? 0) + 1;
    counts.set(color, count);
    if (count > most) [best, most] = [color, count];
  }
  return `#${best.toString(16).padStart(6, '0')}`;
}

export interface EditOptions {
  /** Its place in the list of pages, from zero, and how many there are. */
  position: number;
  total: number;
}

/**
 * Lets the user change lines of text that are in the file already. Resolves to a changed copy of the file, or undefined when
 * the user cancels. `left` says that some of the old text is still elsewhere in it.
 */
export async function editTextOf(entry: PageEntry, { position, total }: EditOptions, translate: (key: TranslationKey) => string, ask: Ask): Promise<{ pdf: OpenedPdf; left: boolean } | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>('#edit-dialog')!;
  const find = <T extends HTMLElement>(selector: string): T => dialog.querySelector<T>(selector)!;
  const [area, stage, status] = [find('#edit-area'), find('#edit-stage'), find('#edit-status')];
  const tools = find<HTMLFieldSetElement>('#edit-tools');
  const input = find<HTMLInputElement>('#edit-input');
  const align = find<HTMLSelectElement>('#edit-align');
  const bold = find<HTMLInputElement>('#edit-bold');
  const restore = find<HTMLButtonElement>('#edit-restore');
  const confirm = find<HTMLButtonElement>('#edit-confirm');
  const { source, index, rotation } = entry;
  const listeners = new AbortController();
  const { signal } = listeners;
  const changes = new Map<number, LineChange>();
  const tooLong = new Set<number>();
  const missing = new Map<number, string[]>();
  let current: number | undefined;

  function say(key: TranslationKey, problem = false, text = translate(key)): void {
    status.textContent = text;
    status.classList.toggle('field-error', problem);
  }

  find('#edit-title').textContent = translate('editTitle').replace('{n}', String(position + 1));
  say('editReading');
  tools.disabled = confirm.disabled = true;
  input.value = '';
  dialog.showModal();
  find('#edit-title').focus();
  const { cancelled, dropped } = whenCancelled(dialog, find('#edit-cancel'), () => changes.size > 0, ask, signal);
  const canvas = document.createElement('canvas');
  /** The page as it is, to start each preview from. */
  const plain = document.createElement('canvas');
  let stopDrawing: (() => Promise<void>) | undefined;
  try {
    const page = await Promise.race([source.document.getPage(index + 1), source.workerFailed, cancelled]);
    if (!page) return undefined;
    const natural = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
    const [width, height] = [area.clientWidth - 24, area.clientHeight - 24];
    // Large enough to read small print. A long page scrolls.
    const scale = Math.min(width / natural.width, Math.max(height / natural.height, 1.25), 4);
    const viewport = natural.clone({ scale });
    const density = Math.min(window.devicePixelRatio, 2);
    const sharp = natural.clone({ scale: scale * density });
    stage.style.width = `${viewport.width}px`;
    stage.style.height = `${viewport.height}px`;
    stage.replaceChildren(canvas);
    for (const each of [canvas, plain]) {
      each.width = Math.max(1, Math.round(sharp.width));
      each.height = Math.max(1, Math.round(sharp.height));
    }
    const context = canvas.getContext('2d')!;
    const original = plain.getContext('2d', { willReadFrequently: true })!;
    const drawing = page.render({ canvas: null, canvasContext: original, viewport: sharp });
    const drawn = Promise.race([drawing.promise, source.workerFailed]);
    drawn.catch(() => {}); // Waited for below.
    stopDrawing = async () => {
      drawing.cancel();
      await drawn.catch(() => {});
      page.cleanup();
    };
    const prepare = async () => {
      const [{ readLines, replacement, editText, viewerText, UnprovenEdit }, { UnreadablePage, alignmentOf, squeezed }, { loadFonts }, overlays] = await Promise.all([
        import('../pdf/text-edit'), import('../pdf/page-text'), import('../thai/text-box'), allOverlays(entry, position, total),
      ]);
      const [fonts, seen, lines] = await Promise.all([loadFonts(), viewerText(source, index), readLines(source, index).catch((error: unknown) => {
        if (error instanceof UnreadablePage) return [];
        throw error;
      })]);
      await drawn;
      return { fonts, overlays, seen, lines, replacement, editText, alignmentOf, squeezed, UnprovenEdit };
    };
    let ready: Awaited<ReturnType<typeof prepare>> | undefined;
    try {
      ready = await Promise.race([prepare(), cancelled]);
    } catch (error) {
      const kind = problemKind(error);
      say(kind === 'connection' || kind === 'memory' ? problems[kind][0] : 'pageFailed', true);
      await cancelled;
      return undefined;
    }
    if (!ready) return undefined;
    const { fonts, overlays, seen, lines, replacement, editText, alignmentOf, squeezed, UnprovenEdit } = ready;
    const buttons = new Map<number, HTMLButtonElement>();

    function preview(): void {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.drawImage(plain, 0, 0);
      for (const number of changes.keys()) {
        const corners = cornersOf(lines[number]!, sharp);
        context.fillStyle = backgroundOf(original, boxOf(corners));
        context.beginPath();
        for (const [x, y] of corners) context.lineTo(x, y);
        context.fill();
      }
      const added = [...changes].flatMap(([number, change]) => replacement(lines[number]!, change, fonts) ?? []);
      drawOverlays(context, sharp.transform, [...added, ...overlays]);
    }

    /** Says what the chosen line needs, or what is wrong. */
    function advise(): void {
      const line = current === undefined ? undefined : lines[current];
      const absent = [...new Set([...missing.values()].flat())];
      confirm.disabled = !changes.size || tooLong.size > 0 || absent.length > 0;
      if (absent.length) say('textMissing', true, translate('textMissing').replace('{text}', absent.slice(0, 5).join(' ') + (absent.length > 5 ? ' …' : '')));
      else if (tooLong.size) say('editTooLong', true);
      else if (line?.refusal) say(refusals[line.refusal], true);
      else if (line?.incomplete && !changes.has(current!)) say('editIncomplete');
      else if (!lines.some(({ refusal }) => !refusal)) say('editNone');
      else if (lines.some(({ refusal }) => refusal) || lines.reduce((sum, { glyphs }) => sum + squeezed(glyphs.map(({ text }) => text).join('')).length, 0) < seen.length) say('editSome', false, `${translate('editChoose')} ${translate('editSome')}`);
      else say('editChoose');
    }

    function select(number: number): void {
      current = number;
      const line = lines[number]!;
      for (const [other, button] of buttons) button.setAttribute('aria-pressed', String(other === number));
      tools.disabled = !!line.refusal;
      const change = changes.get(number);
      input.value = change?.text ?? (line.incomplete || line.refusal ? '' : line.text);
      align.value = change?.align ?? alignmentOf(line, lines);
      bold.checked = change?.bold ?? line.bold;
      restore.disabled = !change;
      advise();
      if (line.refusal) return;
      input.focus();
      input.select();
    }

    function update(): void {
      if (current === undefined) return;
      const line = lines[current]!;
      const change: LineChange = { line: current, text: input.value.trim(), bold: bold.checked, align: align.value as TextContent['align'] };
      changes.set(current, change);
      restore.disabled = false;
      tooLong.delete(current);
      missing.delete(current);
      const added = replacement(line, change, fonts);
      if (added) {
        const absent = missingIn(added.content);
        if (absent.length) missing.set(current, absent);
        const [cos, sin] = [Math.cos(line.angle), Math.sin(line.angle)];
        for (const side of [-1, 1]) {
          const [x, y] = viewport.convertToViewportPoint(added.x + side * added.width / 2 * cos, added.y + side * added.width / 2 * sin) as [number, number];
          // A line that was already at the edge may stay there.
          if (x < -2 || y < -2 || x > viewport.width + 2 || y > viewport.height + 2) tooLong.add(current);
        }
      }
      buttons.get(current)!.classList.add('changed');
      advise();
      preview();
    }

    lines.forEach((line, number) => {
      const box = boxOf(cornersOf(line, viewport));
      if (box.left > viewport.width || box.top > viewport.height || box.left + box.width < 0 || box.top + box.height < 0) return;
      const button = Object.assign(document.createElement('button'), { type: 'button', className: line.refusal ? 'text-line refused' : 'text-line' });
      button.setAttribute('aria-label', line.incomplete || !line.text ? `${line.text} (${translate('editIncomplete')})`.trim() : line.text);
      button.setAttribute('aria-pressed', 'false');
      Object.assign(button.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
      button.addEventListener('click', () => select(number), { signal });
      buttons.set(number, button);
      stage.append(button);
    });
    stage.addEventListener('click', event => {
      if ((event.target as Element).closest('button')) return;
      // Lines are low on a phone, so take the nearest one.
      const [x, y] = [event.clientX - stage.getBoundingClientRect().left, event.clientY - stage.getBoundingClientRect().top];
      let nearest: { number: number; distance: number } | undefined;
      for (const number of buttons.keys()) {
        const { left, top, width: wide, height: high } = boxOf(cornersOf(lines[number]!, viewport));
        const distance = Math.hypot(Math.max(left - x, 0, x - left - wide), Math.max(top - y, 0, y - top - high));
        if (distance < (nearest?.distance ?? reach)) nearest = { number, distance };
      }
      if (nearest) select(nearest.number);
    }, { signal });
    input.addEventListener('input', update, { signal });
    align.addEventListener('change', update, { signal });
    bold.addEventListener('change', update, { signal });
    restore.addEventListener('click', () => {
      if (current === undefined) return;
      for (const list of [changes, tooLong, missing]) list.delete(current);
      buttons.get(current)!.classList.remove('changed');
      preview();
      select(current);
    }, { signal });
    preview();
    advise();

    for (;;) {
      const accepted = await Promise.race([new Promise<true>(resolve => {
        confirm.addEventListener('click', () => resolve(true), { signal, once: true });
        input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing && !confirm.disabled) resolve(true); }, { signal });
      }), cancelled]);
      if (!accepted) return undefined;
      const usable: boolean = tools.disabled;
      tools.disabled = confirm.disabled = stage.inert = true;
      say('editWorking');
      const stop = new AbortController();
      try {
        const making = editText(source, index, [...changes.values()], fonts, stop.signal);
        const result = await Promise.race([making, cancelled]);
        // The file can be ready while the question is still open.
        if (!result || await dropped()) {
          stop.abort();
          void making.then(late => late?.pdf.close(), () => {});
          return undefined;
        }
        return result;
      } catch (error) {
        tools.disabled = usable;
        confirm.disabled = stage.inert = false;
        const kind = problemKind(error);
        say(error instanceof UnprovenEdit ? 'editUnproven' : error instanceof OpenProblem || kind === 'memory' ? problems[kind][0] : 'saveFailedTitle', true);
      }
    }
  } finally {
    listeners.abort();
    await stopDrawing?.();
    canvas.width = canvas.height = plain.width = plain.height = 0;
    stage.inert = false;
    stage.replaceChildren();
    input.value = status.textContent = '';
    dialog.close();
  }
}
