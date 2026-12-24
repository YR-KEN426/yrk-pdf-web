import type { TranslationKey } from '../i18n';
import { problemKind } from '../pdf/open';
import { drawContent, missingIn, type GroupContent, type PictureContent } from '../pdf/overlays';
import { readPicture } from '../pdf/pictures';
import { formatDate, formatPurpose, presets, type DateStyle, type Preset, type StampDesign, type StampLanguage, type StampShape } from '../pdf/stamps';
import { colors } from './colors';
import { problems } from './problems';
import { askSignature } from './signature-dialog';

export interface StampAnswer {
  content: GroupContent;
  /** Goes on every page of the file. */
  everyPage: boolean;
}

const twoDigits = (value: number): string => String(value).padStart(2, '0');

function drawStamp(canvas: HTMLCanvasElement, content: GroupContent, width: number, height: number): void {
  const density = Math.min(window.devicePixelRatio, 2) * Math.min(3, width / content.width, height / content.height);
  canvas.width = Math.max(1, Math.round(content.width * density));
  canvas.height = Math.max(1, Math.round(content.height * density));
  canvas.style.width = `${canvas.width / Math.min(window.devicePixelRatio, 2)}px`;
  const context = canvas.getContext('2d')!;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.scale(density, -density);
  drawContent(context, content, content.width, content.height);
}

/** Lets the user choose and change a stamp. Resolves to undefined when they cancel. */
export function askStamp(pages: number, translate: (key: TranslationKey) => string): Promise<StampAnswer | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>('#stamp-dialog')!;
  const form = dialog.querySelector('form')!;
  const field = <T extends HTMLElement = HTMLInputElement>(name: string): T => form.querySelector<T>(`[name="${name}"]`)!;
  const checked = (name: string): string => form.querySelector<HTMLInputElement>(`[name="${name}"]:checked`)!.value;
  const alert = dialog.querySelector<HTMLElement>('[role="alert"]')!;
  const list = dialog.querySelector<HTMLElement>('#stamp-presets')!;
  const preview = dialog.querySelector<HTMLCanvasElement>('.marks-preview canvas')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const [sign, unsign] = [dialog.querySelector<HTMLButtonElement>('#stamp-sign')!, dialog.querySelector<HTMLButtonElement>('#stamp-unsign')!];
  const everyPage = field('every-page');
  const listeners = new AbortController();
  const { signal } = listeners;
  /** Loaded only here: it brings the fonts and a large file that shapes Thai along. */
  let lay: ((design: StampDesign) => GroupContent) | undefined;
  let signature: StampDesign['signature'];
  /** A signature is being read. */
  let busy = false;
  let content: GroupContent | undefined;

  const language = (): StampLanguage => checked('stamp-language') as StampLanguage;
  const preset = (): Preset => presets[Number(checked('stamp-preset'))]!;

  function readDate(style: DateStyle): string {
    const [year, month, day] = field('stamp-date').value.split('-').map(Number);
    return year && month && day ? formatDate(new Date(year, month - 1, day), style) : '';
  }

  /** What a ready-made stamp says before the user changes it. */
  const wordsOf = (chosen: Preset): { text: string; details: string } => ({
    text: language() === 'en' ? chosen.en : chosen.th, details: language() === 'both' ? chosen.en : '',
  });

  function readDesign(): StampDesign {
    const { certified = false } = preset();
    const style = field<HTMLSelectElement>('date-style').value as DateStyle;
    const date = readDate(style);
    return {
      text: field('stamp-text').value, color: colors[checked('stamp-color')]!, shape: certified ? 'box' : field<HTMLSelectElement>('stamp-shape').value as StampShape,
      details: [
        ...field<HTMLTextAreaElement>('stamp-details').value.split('\n'),
        ...certified ? [formatPurpose(field('purpose').value, language())] : [],
        certified && date ? `${style === 'english' ? 'Date' : 'วันที่'} ${date}` : date,
      ],
      certified, ...certified && signature ? { signature } : {},
    };
  }

  /** Fills the form with a ready-made stamp. */
  function usePreset(): void {
    const chosen = preset();
    const { text, details } = wordsOf(chosen);
    field('stamp-text').value = text;
    field<HTMLTextAreaElement>('stamp-details').value = details;
    field<HTMLSelectElement>('stamp-shape').value = chosen.shape;
    field<HTMLSelectElement>('date-style').value = !chosen.dated ? 'none' : language() === 'en' ? 'english' : chosen.certified ? 'thaiLong' : 'thaiShort';
    form.querySelector<HTMLInputElement>(`[name="stamp-color"][value="${chosen.color}"]`)!.checked = true;
  }

  /** Draws each ready-made stamp on its button. */
  function drawPresets(): void {
    for (const [index, chosen] of presets.entries()) {
      const label = list.children[index]!;
      const { text, details } = wordsOf(chosen);
      label.querySelector('.visually-hidden')!.textContent = [text, details].filter(Boolean).join(' ');
      if (lay) drawStamp(label.querySelector('canvas')!, lay({ text, details: [details], color: colors[chosen.color]!, shape: chosen.shape }), 104, 44);
    }
  }

  function update(): void {
    const { certified = false } = preset();
    for (const element of dialog.querySelectorAll<HTMLElement>('[data-certified]')) element.hidden = (element.dataset.certified === 'yes') !== certified;
    unsign.hidden = !signature;
    field('stamp-date').disabled = field<HTMLSelectElement>('date-style').value === 'none';
    const design = readDesign();
    const empty = !design.text.trim() && !design.details.some(line => line.trim());
    content = undefined;
    confirm.disabled = true;
    if (!lay || empty) {
      preview.width = preview.height = 0;
      return;
    }
    content = lay(design);
    drawStamp(preview, content, Math.max(120, preview.parentElement!.clientWidth - 28), 180);
    preview.setAttribute('aria-label', [design.text, ...design.details].map(line => line.trim()).filter(Boolean).join(', '));
    const missing = [...new Set(content.parts.flatMap(part => 'lines' in part.content ? missingIn(part.content) : []))];
    alert.textContent = missing.length ? translate('textMissing').replace('{text}', missing.join(' ')) : '';
    confirm.disabled = busy;
  }

  async function load(): Promise<void> {
    alert.textContent = '';
    try {
      const [{ loadFonts }, { layStamp }] = await Promise.all([import('../thai/text-box'), import('../pdf/stamp-layout')]);
      const fonts = await loadFonts();
      if (signal.aborted) return;
      lay = design => layStamp(design, fonts);
      drawPresets();
      update();
    } catch (error) {
      if (!signal.aborted) alert.textContent = translate(problems[problemKind(error)][0]);
    }
  }

  async function addSignature(): Promise<void> {
    const answer = await askSignature(translate);
    if (!answer || signal.aborted) return;
    // The stamp must not be used before the signature is on it.
    busy = true;
    sign.disabled = unsign.disabled = confirm.disabled = true;
    try {
      let next: StampDesign['signature'];
      if ('shapes' in answer) next = answer;
      else {
        const file = new File([answer.bytes], translate('signature'), { type: 'image/png' });
        const picture: PictureContent = { picture: await readPicture(file), bitmap: await createImageBitmap(file) };
        if (signal.aborted) return picture.bitmap.close();
        next = picture;
      }
      signature = next;
      busy = false;
      update();
    } catch (error) {
      busy = false;
      if (signal.aborted) return;
      update();
      alert.textContent = translate(problems[problemKind(error)][0]);
    } finally {
      if (!signal.aborted) sign.disabled = unsign.disabled = false;
    }
  }

  if (!list.children.length) {
    for (const [index] of presets.entries()) {
      const label = document.createElement('label');
      const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'stamp-preset', value: String(index), checked: !index });
      const name = Object.assign(document.createElement('span'), { className: 'visually-hidden' });
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      canvas.width = canvas.height = 0; // Takes no room until it is drawn.
      label.append(input, canvas, name);
      list.append(label);
    }
    form.querySelector<HTMLInputElement>(`[name="stamp-language"][value="${document.documentElement.lang === 'en' ? 'en' : 'th'}"]`)!.checked = true;
    usePreset();
  }
  const now = new Date();
  field('stamp-date').value = `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
  everyPage.checked = false;
  sign.disabled = unsign.disabled = false;
  everyPage.closest('label')!.hidden = pages < 2;

  form.addEventListener('input', event => {
    const { name } = event.target as HTMLInputElement;
    if (name === 'stamp-preset' || name === 'stamp-language') usePreset();
    if (name === 'stamp-language') drawPresets();
    update();
  }, { signal });
  sign.addEventListener('click', () => void addSignature(), { signal });
  unsign.addEventListener('click', () => { signature = undefined; update(); sign.focus(); }, { signal });

  return new Promise(resolve => {
    const finish = (answer: StampAnswer | undefined): void => {
      listeners.abort();
      dialog.close();
      preview.width = preview.height = 0;
      resolve(answer);
    };
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (content && !busy) finish({ content, everyPage: everyPage.checked });
    }, { signal });
    dialog.querySelector('[data-cancel]')!.addEventListener('click', () => finish(undefined), { signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(undefined); }, { signal });
    dialog.showModal();
    dialog.scrollTop = 0;
    drawPresets();
    update();
    void load();
  });
}
