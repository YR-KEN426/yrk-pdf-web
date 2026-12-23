import type { TranslationKey } from '../i18n';
import { problemKind } from '../pdf/open';
import type { ImageKind } from '../pdf/page-images';
import { allOverlays } from './all-overlays';
import type { Ask } from './ask';
import { baseName, breathe, download } from './download';
import type { Pages } from './page-list';
import { problems } from './problems';

export interface ExportOptions {
  signal: AbortSignal;
  /** Positions in the page list. */
  positions: number[];
  kind: ImageKind;
  dpi: number;
  onProgress(done: number, total: number): void;
}

/** Saves pages as pictures: one file, or a ZIP for several. Resolves to true once the download starts. */
export async function exportImages(pages: Pages, { signal, positions, kind, dpi, onProgress }: ExportOptions, ask: Ask, translate: (key: TranslationKey) => string): Promise<boolean> {
  let tooLarge: typeof import('../pdf/page-images').PageTooLarge | undefined;
  try {
    const [{ PageTooLarge, pageImage }, { ZipWriter }] = await Promise.all([import('../pdf/page-images'), import('../pdf/zip')]);
    tooLarge = PageTooLarge;
    let missing = false;
    for (const source of new Set(positions.map(position => pages[position]!.source))) void source.oversizedImage.then(() => { missing = true; });
    const name = baseName(pages[0]!.source.file.name);
    const digits = String(pages.length).length; // So that files sort in the order of the pages.
    const extension = kind === 'jpeg' ? 'jpg' : 'png';
    const zip = new ZipWriter();
    let single: Uint8Array<ArrayBuffer> | undefined;
    for (const [index, position] of positions.entries()) {
      onProgress(index + 1, positions.length);
      await breathe();
      const page = pages[position]!;
      const overlays = await allOverlays(page, position, pages.length);
      const bytes = await pageImage({ ...page, overlays }, dpi, kind, signal);
      if (!bytes || signal.aborted) return false;
      if (positions.length === 1) single = bytes;
      else zip.add({ name: `${name}-${String(position + 1).padStart(digits, '0')}.${extension}`, bytes });
    }
    if (missing && !await ask({ title: 'saveWarning', details: ['imagesMissing'], confirm: 'saveAnyway' }, signal)) return false;
    if (signal.aborted) return false;
    if (single) download(new Blob([single], { type: `image/${kind}` }), `${name}-${positions[0]! + 1}.${extension}`);
    else download(zip.finish(), `${name}${translate('imagesSuffix')}.zip`);
    return true;
  } catch (error) {
    if (signal.aborted) return false;
    const problem = problemKind(error);
    const [title, detail]: [TranslationKey, TranslationKey] = tooLarge && error instanceof tooLarge ? ['imageTooLargeTitle', 'imageTooLargeDetail']
      : problem === 'unknown' || problem === 'corrupt' ? ['imagesFailedTitle', 'imagesFailedDetail'] : problems[problem];
    await ask({ title, details: [detail] }, signal);
    return false;
  }
}
