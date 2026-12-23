import type { TranslationKey } from '../i18n';
import { drawnFrom, type InkPoint } from '../pdf/ink';
import { OpenProblem, maxFileBytes, problemKind } from '../pdf/open';
import type { DrawnContent, SymbolContent } from '../pdf/overlays';
import { problems } from './problems';

/** A drawn signature, or a picture of one without its paper. */
export type Signature = DrawnContent | { bytes: Uint8Array<ArrayBuffer>; width: number; height: number };

const inks: Record<string, SymbolContent['color']> = { black: [0, 0, 0], blue: [0.08, 0.24, 0.75] };
/** The size of the drawing area in its own units, and the line of a mouse or finger. */
const [areaWidth, areaHeight, lineWidth] = [600, 220, 4];

/** Lets the user draw a signature, or take one from a photo. Resolves to undefined when they cancel. */
export function askSignature(translate: (key: TranslationKey) => string): Promise<Signature | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>('#signature-dialog')!;
  const find = <T extends HTMLElement>(selector: string): T => dialog.querySelector<T>(selector)!;
  const pad = find<HTMLCanvasElement>('#signature-pad');
  const preview = find<HTMLCanvasElement>('#signature-preview');
  const alert = find('[role="alert"]');
  const confirm = find<HTMLButtonElement>('[type="submit"]');
  const [undo, clear] = [find<HTMLButtonElement>('#signature-undo'), find<HTMLButtonElement>('#signature-clear')];
  const input = find<HTMLInputElement>('#signature-input');
  const listeners = new AbortController();
  const { signal } = listeners;
  const strokes: InkPoint[][] = [];
  let photo: Signature | undefined;
  let round = 0;

  const drawing = (): boolean => find<HTMLInputElement>('[name="signature-by"]:checked').value === 'draw';
  const color = (): SymbolContent['color'] => inks[find<HTMLInputElement>('[name="ink"]:checked').value]!;

  function draw(): void {
    const density = Math.min(window.devicePixelRatio, 2);
    pad.width = Math.max(1, Math.round(pad.clientWidth * density));
    pad.height = Math.round(pad.width * areaHeight / areaWidth);
    const context = pad.getContext('2d')!;
    context.scale(pad.width / areaWidth, pad.width / areaWidth);
    context.lineCap = context.lineJoin = 'round';
    context.strokeStyle = `rgb(${color().map(part => Math.round(part * 255)).join(' ')})`;
    // Quick and rough while the pen moves. The page shows the smooth lines.
    for (const stroke of strokes) {
      stroke.forEach((point, index) => {
        const from = stroke[index - 1] ?? { x: point.x - 0.01, y: point.y };
        context.lineWidth = point.line;
        context.beginPath();
        context.moveTo(from.x, from.y);
        context.lineTo(point.x, point.y);
        context.stroke();
      });
    }
  }

  function update(): void {
    find('#signature-draw').hidden = !drawing();
    find('#signature-photo').hidden = drawing();
    undo.disabled = clear.disabled = !strokes.length;
    confirm.disabled = drawing() ? !strokes.length : !photo;
    preview.hidden = !photo;
  }

  async function readPhoto(file: File): Promise<void> {
    const own = ++round;
    const late = (): boolean => own !== round || signal.aborted;
    photo = undefined;
    alert.textContent = '';
    update();
    try {
      if (file.size > maxFileBytes) throw new OpenProblem('tooLarge');
      const [{ readPicture }, { signatureFrom }] = await Promise.all([import('../pdf/pictures'), import('../pdf/signature-photo')]);
      const picture = await readPicture(file);
      if (late()) return;
      const bitmap = await createImageBitmap(new Blob([picture.bytes as Uint8Array<ArrayBuffer>], { type: `image/${picture.kind}` }));
      try {
        if (late()) return;
        const found = await signatureFrom(bitmap);
        if (late()) return;
        if (!found) {
          alert.textContent = translate('signatureNotFound');
          return;
        }
        const shown = await createImageBitmap(new Blob([found.bytes], { type: 'image/png' }));
        if (late()) return shown.close();
        [preview.width, preview.height] = [found.width, found.height];
        preview.getContext('2d')!.drawImage(shown, 0, 0);
        shown.close();
        photo = found;
      } finally {
        bitmap.close();
      }
    } catch (error) {
      if (late()) return;
      const kind = problemKind(error);
      alert.textContent = translate(kind === 'unsupported' || kind === 'corrupt' ? 'pictureUnreadable' : problems[kind][0]);
    } finally {
      if (!late()) update();
    }
  }

  pad.addEventListener('pointerdown', event => {
    if (event.button || !event.isPrimary) return;
    event.preventDefault();
    pad.setPointerCapture(event.pointerId);
    const stroke: InkPoint[] = [];
    const add = (from: PointerEvent): void => {
      const box = pad.getBoundingClientRect();
      const scale = areaWidth / box.width;
      const point = { x: (from.clientX - box.left) * scale, y: (from.clientY - box.top) * scale };
      const last = stroke.at(-1);
      if (last && Math.hypot(point.x - last.x, point.y - last.y) < 1.5) return;
      // Only a pen knows how hard it is pressed. Few steps, so that the line does not fall apart in many pieces.
      const line = from.pointerType === 'pen' && from.pressure ? Math.round(lineWidth * (0.5 + from.pressure) * 2) / 2 : lineWidth;
      stroke.push({ ...point, line });
    };
    add(event);
    strokes.push(stroke);
    const own = new AbortController();
    pad.addEventListener('pointermove', move => {
      if (move.pointerId !== event.pointerId) return;
      const all = move.getCoalescedEvents?.() ?? [];
      for (const part of all.length ? all : [move]) add(part);
      draw();
    }, { signal: own.signal });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) pad.addEventListener(end, () => own.abort(), { signal: own.signal });
    draw();
    update();
  }, { signal });
  undo.addEventListener('click', () => { strokes.pop(); draw(); update(); }, { signal });
  clear.addEventListener('click', () => { strokes.length = 0; draw(); update(); }, { signal });
  dialog.addEventListener('change', event => {
    if (event.target === input) return;
    alert.textContent = '';
    update();
    draw();
  }, { signal });
  window.addEventListener('resize', draw, { signal });
  find('#signature-choose').addEventListener('click', () => input.click(), { signal });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) void readPhoto(file);
  }, { signal });

  return new Promise(resolve => {
    const finish = (answer: Signature | undefined): void => {
      listeners.abort();
      dialog.close();
      // Nothing of the signature stays behind.
      for (const canvas of [pad, preview]) canvas.width = canvas.height = 0;
      resolve(answer);
    };
    dialog.querySelector('form')!.addEventListener('submit', event => {
      event.preventDefault();
      const signature = drawing() ? drawnFrom(strokes, color()) : photo;
      if (signature) finish(signature);
    }, { signal });
    find('[data-cancel]').addEventListener('click', () => finish(undefined), { signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(undefined); }, { signal });
    alert.textContent = '';
    dialog.showModal();
    update();
    draw();
  });
}
