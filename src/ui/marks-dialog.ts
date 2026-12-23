import type { TranslationKey } from '../i18n';
import { problemKind } from '../pdf/open';
import { drawOverlays, missingIn, type TextContent } from '../pdf/overlays';
import type { Edge, EdgeText, Watermark } from '../pdf/page-marks';
import { formatRanges, parseRanges } from '../pdf/ranges';
import { baseName } from './download';
import type { Pages } from './page-list';

type Mark = Watermark | EdgeText;

export interface MarkAnswer {
  /** Nothing takes the mark off the pages. */
  mark: Mark | undefined;
  /** Positions in the page list. */
  positions: number[];
}

const colors: Record<string, TextContent['color']> = { gray: [0.5, 0.5, 0.5], red: [0.78, 0.16, 0.16], blue: [0.08, 0.24, 0.75], black: [0, 0, 0] };
/** What the user chose last, for the next file in this tab. */
const last: { watermark?: Watermark; edges?: EdgeText } = {};

const today = (): string => new Date().toLocaleDateString(document.documentElement.lang === 'th' ? 'th-TH' : 'en-GB');

/** Asks for a watermark, or for a header and footer, and shows it on a page. Resolves to undefined when the user cancels. */
export async function askMark(kind: 'watermark' | 'edges', pages: Pages, selected: ReadonlySet<number>, translate: (key: TranslationKey) => string): Promise<MarkAnswer | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>(`#${kind}-dialog`)!;
  const form = dialog.querySelector('form')!;
  const field = <T extends HTMLElement = HTMLInputElement>(name: string): T => form.querySelector<T>(`[name="${name}"]`)!;
  const alert = dialog.querySelector<HTMLElement>('[role="alert"]')!;
  const preview = dialog.querySelector('canvas')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const removeButton = dialog.querySelector<HTMLButtonElement>('[data-remove]')!;
  const listeners = new AbortController();
  const { signal } = listeners;

  const chosen = pages.flatMap((page, position) => selected.has(page.id) ? [position] : []);
  const marked = pages.flatMap((page, position) => page.marks?.[kind] ? [position] : []);
  const start = chosen.length ? chosen : marked.length ? marked : pages.map((_, position) => position);
  const known: Mark | undefined = pages[start.find(position => pages[position]!.marks?.[kind]) ?? -1]?.marks?.[kind] ?? last[kind];

  field('pages').value = formatRanges(start);
  removeButton.hidden = !marked.length;
  if (known) {
    const color = Object.keys(colors).find(name => colors[name]!.every((part, index) => part === known.color[index]));
    if (color) form.querySelector<HTMLInputElement>(`[name="color"][value="${color}"]`)!.checked = true;
    field<HTMLSelectElement>('size').value = String(known.size);
    if ('texts' in known) {
      for (const [edge, text] of Object.entries(known.texts)) field(edge).value = text;
      field('first').value = String(known.first);
    } else {
      field<HTMLTextAreaElement>('text').value = known.text;
      field('opacity').value = String(Math.round(known.opacity * 100));
      field<HTMLSelectElement>('angle').value = String(known.angle);
    }
  } else {
    form.reset();
    field('pages').value = formatRanges(start);
  }

  function readMark(): Mark {
    const shared = {
      color: colors[form.querySelector<HTMLInputElement>('[name="color"]:checked')!.value]!,
      size: Number(field<HTMLSelectElement>('size').value), date: today(), file: baseName(pages[0]!.source.file.name),
    };
    if (kind === 'watermark') {
      return {
        ...shared, text: field<HTMLTextAreaElement>('text').value, opacity: Number(field('opacity').value) / 100, angle: Number(field<HTMLSelectElement>('angle').value),
      };
    }
    const names: Edge[] = ['headerLeft', 'headerCenter', 'headerRight', 'footerLeft', 'footerCenter', 'footerRight'];
    const first = Math.trunc(Number(field('first').value));
    return {
      ...shared, texts: Object.fromEntries(names.map(name => [name, field(name).value])) as Record<Edge, string>,
      first: Number.isFinite(first) ? Math.max(0, Math.min(99_999, first)) : 1,
    };
  }

  /** The chosen pages, or what is wrong with them. */
  function readPages(): number[] | string {
    const parsed = parseRanges(field('pages').value, pages.length);
    if (Array.isArray(parsed)) return [...new Set(parsed.flat())];
    if (parsed.kind === 'empty') return translate('splitEmpty');
    if (parsed.kind === 'text') return translate('splitText').replace('{text}', parsed.text);
    return translate('splitPage').replace('{page}', String(parsed.page)).replace('{n}', String(pages.length));
  }

  const isEmpty = (mark: Mark): boolean => !('texts' in mark ? Object.values(mark.texts).join('') : mark.text).trim();

  /** The page under the preview, drawn once for each page. */
  let base: { position: number; canvas: HTMLCanvasElement } | undefined;
  let round = 0;

  async function drawPreview(position: number, mark: Mark): Promise<void> {
    const own = ++round;
    const late = (): boolean => own !== round || signal.aborted;
    const { source, index, rotation, marks, overlays } = pages[position]!;
    try {
      const [page, { markOverlays }] = await Promise.all([Promise.race([source.document.getPage(index + 1), source.workerFailed]), import('../pdf/page-marks')]);
      if (late()) return;
      const natural = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
      const scale = Math.min(520 / natural.width, 640 / natural.height);
      const viewport = natural.clone({ scale });
      if (base?.position !== position) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        await Promise.race([page.render({ canvas, viewport }).promise, source.workerFailed]);
        if (late()) return;
        base = { position, canvas };
      }
      const placed = await markOverlays({ ...marks, [kind]: mark }, natural, position, pages.length);
      if (late()) return;
      preview.width = base.canvas.width;
      preview.height = base.canvas.height;
      const context = preview.getContext('2d')!;
      context.drawImage(base.canvas, 0, 0);
      drawOverlays(context, viewport.transform, [...placed, ...overlays]);
      const missing = [...new Set(placed.flatMap(({ content }) => 'lines' in content ? missingIn(content) : []))];
      if (missing.length && !alert.textContent) alert.textContent = translate('textMissing').replace('{text}', missing.join(' '));
    } catch (error) {
      if (!late()) alert.textContent = translate(problemKind(error) === 'connection' ? 'connectionTitle' : 'pageFailed');
    }
  }

  function update(): void {
    const mark = readMark();
    const positions = readPages();
    alert.textContent = typeof positions === 'string' ? positions : '';
    confirm.disabled = typeof positions === 'string' || isEmpty(mark);
    removeButton.disabled = typeof positions === 'string';
    void drawPreview(typeof positions === 'string' ? base?.position ?? start[0]! : positions[0]!, mark);
  }

  form.addEventListener('input', update, { signal });
  const preset = form.querySelector<HTMLSelectElement>('[data-preset]');
  preset?.addEventListener('change', () => {
    if (preset.value) field('footerCenter').value = preset.value;
    preset.value = '';
    update();
  }, { signal });
  update();

  return new Promise(resolve => {
    const finish = (answer: MarkAnswer | undefined): void => {
      listeners.abort();
      dialog.close();
      for (const canvas of [preview, base?.canvas]) if (canvas) canvas.width = canvas.height = 0;
      resolve(answer);
    };
    form.addEventListener('submit', event => {
      event.preventDefault();
      const positions = readPages();
      const mark = readMark();
      if (typeof positions === 'string' || isEmpty(mark)) return;
      Object.assign(last, { [kind]: mark });
      finish({ mark, positions });
    }, { signal });
    removeButton.addEventListener('click', () => {
      const positions = readPages();
      if (typeof positions !== 'string') finish({ mark: undefined, positions });
    }, { signal });
    dialog.querySelector('[data-cancel]')!.addEventListener('click', () => finish(undefined), { signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(undefined); }, { signal });
    dialog.showModal();
    dialog.scrollTop = 0;
  });
}
