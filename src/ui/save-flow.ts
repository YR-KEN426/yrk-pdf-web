import type { PDFDocument } from '@cantoo/pdf-lib';
import type { TranslationKey } from '../i18n';
import { problemKind, type OpenedPdf } from '../pdf/open';
import type { Ask } from './ask';
import { problems } from './problems';

export interface SaveOptions {
  signal: AbortSignal;
  /** Applies the tool's changes. Returns the number of pages the result must have. */
  edit?(document: PDFDocument): Promise<number> | number;
}

export type Save = (pdf: OpenedPdf, options: SaveOptions) => Promise<boolean>;

function download(bytes: Uint8Array<ArrayBuffer>, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // Some browsers read it after the click returns.
}

/** The one way every tool writes a PDF, so each of them gives the same warnings. Resolves to true once the download starts. */
export function createSave(ask: Ask, translate: (key: TranslationKey) => string): Save {
  return async (pdf, { signal, edit }) => {
    try {
      const { loadEditable, outputName, writePdf } = await import('../pdf/save');
      if (signal.aborted) return false;
      const aborted = new Promise<undefined>(resolve => {
        signal.addEventListener('abort', () => resolve(undefined), { once: true });
      });
      // A worker that stopped or was closed never answers.
      const metadata = await Promise.race([pdf.document.getMetadata(), pdf.workerFailed, aborted]);
      if (!metadata || signal.aborted) return false;
      const bytes = new Uint8Array(await pdf.file.arrayBuffer());
      if (signal.aborted) return false;
      const { document, signed } = await loadEditable(bytes, pdf.password, metadata.info as Record<string, unknown>);
      if (signal.aborted) return false;

      const details: TranslationKey[] = [];
      if (pdf.encrypted) details.push('saveNoPassword');
      if (signed) details.push('saveSignature');
      if (details.length && !await ask({ title: 'saveWarning', details, confirm: 'saveAnyway' }, signal)) return false;

      const pages = await edit?.(document) ?? pdf.document.numPages;
      // The viewer repairs some damaged files differently. Never hand over a file with pages missing.
      if (document.getPageCount() !== pages) throw new Error('Unexpected page count');
      const result = await writePdf(document);
      if (signal.aborted) return false;
      download(result, outputName(pdf.file.name, translate('savedSuffix')));
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      const kind = problemKind(error);
      const [title, detail]: [TranslationKey, TranslationKey] = kind === 'unknown' || kind === 'corrupt'
        ? ['saveFailedTitle', 'saveFailedDetail'] : problems[kind];
      await ask({ title, details: [detail] }, signal);
      return false;
    }
  };
}
