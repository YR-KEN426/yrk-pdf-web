import type { TranslationKey } from '../i18n';
import type { PagePlan } from '../pdf/assemble';
import { problemKind, type OpenedPdf } from '../pdf/open';
import type { EditablePdf } from '../pdf/save';
import type { Ask } from './ask';
import type { Pages } from './page-list';
import { problems } from './problems';

export interface SaveOptions {
  signal: AbortSignal;
  /** Positions in the page list for each new file. Without it there is one file with every page. */
  parts?: number[][];
  onProgress?(done: number, total: number): void;
}

export type Save = (pages: Pages, options: SaveOptions) => Promise<boolean>;

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // Some browsers read it after the click returns.
}

const pdfBlob = (bytes: Uint8Array<ArrayBuffer>): Blob => new Blob([bytes], { type: 'application/pdf' });

/** "-3" for one page, "-1-3" for pages that follow each other. */
function pageSuffix(positions: number[]): string {
  const first = positions[0]! + 1;
  const last = positions.at(-1)! + 1;
  return first === last ? `-${first}` : `-${first}-${last}`;
}

/** The one way every tool writes a PDF, so each of them gives the same warnings. Resolves to true once the download starts. */
export function createSave(ask: Ask, translate: (key: TranslationKey) => string): Save {
  return async (pages, { signal, parts, onProgress }) => {
    try {
      const [{ loadEditable, outputName, writePdf }, { assemble, pageCount }] = await Promise.all([import('../pdf/save'), import('../pdf/assemble')]);
      if (signal.aborted) return false;
      const aborted = new Promise<undefined>(resolve => {
        signal.addEventListener('abort', () => resolve(undefined), { once: true });
      });
      const sources = [...new Set(pages.map(page => page.source))];
      const files: { pdf: OpenedPdf; bytes: Uint8Array; info: Record<string, unknown> }[] = [];
      for (const pdf of sources) {
        // A worker that stopped or was closed never answers.
        const metadata = await Promise.race([pdf.document.getMetadata(), pdf.workerFailed, aborted]);
        if (!metadata || signal.aborted) return false;
        files.push({ pdf, bytes: new Uint8Array(await pdf.file.arrayBuffer()), info: metadata.info as Record<string, unknown> });
        if (signal.aborted) return false;
      }
      const load = async (source: number): Promise<EditablePdf> => {
        const { pdf, bytes, info } = files[source]!;
        const loaded = await loadEditable(bytes, pdf.password, info);
        // The viewer repairs some damaged files differently. Never hand over a file with pages missing.
        if (loaded.document.getPageCount() !== pdf.document.numPages) throw new Error('Unexpected page count');
        return loaded;
      };
      const first: EditablePdf[] = [];
      for (const source of sources.keys()) {
        first.push(await load(source));
        if (signal.aborted) return false;
      }

      const plan: PagePlan[] = pages.map(({ source, index, rotation }) => ({ source: sources.indexOf(source), index, rotation }));
      const total = sources.reduce((sum, pdf) => sum + pdf.document.numPages, 0);
      const details: TranslationKey[] = [];
      if (sources.some(pdf => pdf.encrypted)) details.push('saveNoPassword');
      if (first.some(file => file.signed)) details.push('saveSignature');
      // The first file of the result keeps its attachments. They belong to the whole document, not to a page.
      if ((parts || pages.length < total) && first[plan[0]!.source]!.attachments) details.push('saveAttachments');
      if (first.some((file, source) => file.attachments && source !== plan[0]!.source)) details.push('saveAttachmentsLost');
      if (details.length && !await ask({ title: 'saveWarning', details, confirm: 'saveAnyway' }, signal)) return false;

      let complete = true;
      let ready: (EditablePdf | undefined)[] = first;
      const build = async (wanted: PagePlan[]): Promise<Uint8Array<ArrayBuffer>> => {
        // Building changes the documents, so every new file starts from fresh ones.
        const used = new Set(wanted.map(page => page.source));
        const documents = [];
        for (const source of sources.keys()) documents.push(used.has(source) ? (ready[source] ?? await load(source)).document : undefined!);
        ready = [];
        const unchanged = sources.length === 1 && wanted.length === total && wanted.every((page, index) => page.index === index && !page.rotation);
        const result = unchanged ? { document: documents[0]!, complete: true } : assemble(documents, wanted);
        const { document } = result;
        complete &&= result.complete;
        if (pageCount(document) !== wanted.length) throw new Error('Unexpected page count');
        return writePdf(document);
      };

      /** Nobody should hand on a page they took out without knowing. */
      const accepted = async (): Promise<boolean> => !signal.aborted
        && (complete || await ask({ title: 'saveWarning', details: ['saveIncomplete'], confirm: 'saveAnyway' }, signal));

      const name = sources[0]!.file.name;
      if (!parts) {
        const bytes = await build(plan);
        if (!await accepted()) return false;
        download(pdfBlob(bytes), outputName(name, translate(sources.length > 1 ? 'mergedSuffix' : 'savedSuffix')));
        return true;
      }
      if (parts.length === 1) {
        const bytes = await build(parts[0]!.map(position => plan[position]!));
        if (!await accepted()) return false;
        download(pdfBlob(bytes), outputName(name, pageSuffix(parts[0]!)));
        return true;
      }
      const { ZipWriter } = await import('../pdf/zip');
      const zip = new ZipWriter();
      for (const [index, positions] of parts.entries()) {
        onProgress?.(index + 1, parts.length);
        await new Promise(resolve => { setTimeout(resolve); }); // Lets the page show it, and react to a click.
        const bytes = await build(positions.map(position => plan[position]!));
        if (signal.aborted) return false;
        zip.add({ name: outputName(name, pageSuffix(positions)), bytes });
      }
      if (!await accepted()) return false;
      download(zip.finish(), outputName(name, translate('splitSuffix')).replace(/\.pdf$/, '.zip'));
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
