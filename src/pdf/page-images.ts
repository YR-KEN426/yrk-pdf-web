import type { RenderTask } from 'pdfjs-dist';
import { OpenProblem, type OpenedPdf } from './open';
import { drawOverlays, type Overlay } from './overlays';

export type ImageKind = 'png' | 'jpeg';

/** A browser gives up on much larger canvases, some of them without saying so. */
const maxPixels = 100_000_000;

export interface PageToDraw {
  readonly source: OpenedPdf;
  readonly index: number;
  readonly rotation: number;
  readonly overlays: readonly Overlay[];
}

/** The page is too large for this many dots per inch. */
export class PageTooLarge extends Error {}

/** Draws a whole page as a picture file. */
export async function pageImage({ source, index, rotation, overlays }: PageToDraw, dpi: number, kind: ImageKind, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (signal.aborted) return undefined;
  const page = await Promise.race([source.document.getPage(index + 1), source.workerFailed]);
  const viewport = page.getViewport({ scale: dpi / 72, rotation: (page.rotate + rotation) % 360 });
  const canvas = document.createElement('canvas');
  let task: RenderTask | undefined;
  const stop = (): void => task?.cancel();
  try {
    if (signal.aborted) return undefined;
    const [width, height] = [viewport.width, viewport.height].map(side => Math.max(1, Math.round(side))) as [number, number];
    if (width * height > maxPixels) throw new PageTooLarge();
    canvas.width = width;
    canvas.height = height;
    // A phone may give an empty canvas for a size it cannot hold.
    const context = canvas.getContext('2d');
    context?.fillRect(canvas.width - 1, canvas.height - 1, 1, 1);
    if (!context || context.getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data[3] !== 255) throw new PageTooLarge();
    signal.addEventListener('abort', stop, { once: true });
    task = page.render({ canvas, viewport });
    await Promise.race([task.promise, source.workerFailed]);
    drawOverlays(context, viewport.transform, overlays);
    const blob = await new Promise<Blob | null>(resolve => { canvas.toBlob(resolve, `image/${kind}`, 0.92); });
    if (signal.aborted) return undefined;
    if (!blob) throw new OpenProblem('memory');
    return new Uint8Array(await blob.arrayBuffer());
  } catch (error) {
    if (signal.aborted) return undefined;
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
    page.cleanup();
    canvas.width = canvas.height = 0;
  }
}
