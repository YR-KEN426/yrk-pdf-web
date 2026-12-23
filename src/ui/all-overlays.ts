import type { Overlay } from '../pdf/overlays';
import type { PageEntry } from './page-list';

/** Everything to draw on a page: watermark, header and footer first, then what the user put there. `position` is its place in the list. */
export async function allOverlays({ source, index, rotation, marks, overlays }: PageEntry, position: number, total: number): Promise<readonly Overlay[]> {
  if (!marks) return overlays;
  const [page, { markOverlays }] = await Promise.all([Promise.race([source.document.getPage(index + 1), source.workerFailed]), import('../pdf/page-marks')]);
  const viewport = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
  return [...await markOverlays(marks, viewport, position, total), ...overlays];
}
