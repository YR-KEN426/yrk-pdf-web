import type { TranslationKey } from '../i18n';
import type { PagePlan } from '../pdf/assemble';
import { contentOf } from '../pdf/kept';
import { OpenProblem, problemKind, type OpenedPdf } from '../pdf/open';
import type { Overlay } from '../pdf/overlays';
import type { EditablePdf } from '../pdf/save';
import type { SheetOptions } from '../pdf/sheet-layout';
import { allOverlays } from './all-overlays';
import type { Ask } from './ask';
import { breathe, download } from './download';
import type { Pages } from './page-list';
import { problems } from './problems';

export interface SaveOptions {
  signal: AbortSignal;
  /** Positions in the page list for each new file. Without it there is one file with every page. */
  parts?: number[][];
  /** Puts several pages on each sheet of the new file. */
  sheets?: SheetOptions;
  onProgress?(done: number, total: number): void;
  /** Takes a single finished file instead of the browser's downloads. Resolves to false when the user changes their mind. */
  deliver?(file: Blob, name: string): Promise<boolean>;
}

export type Save = (pages: Pages, options: SaveOptions) => Promise<boolean>;

const pdfBlob = (bytes: Uint8Array<ArrayBuffer>): Blob => new Blob([bytes], { type: 'application/pdf' });

/** Pages that share a large image each get a copy of it, so a small file can become a huge one. */
const maxZipBytes = 1024 ** 3;

/** "-3" for one page, "-1-3" for pages that follow each other. */
function pageSuffix(positions: number[]): string {
  const first = positions[0]! + 1;
  const last = positions.at(-1)! + 1;
  return first === last ? `-${first}` : `-${first}-${last}`;
}

/** The one way every tool writes a PDF, so each of them gives the same warnings. Resolves to true once the user has the file. */
export function createSave(ask: Ask, translate: (key: TranslationKey) => string): Save {
  return async (pages, { signal, parts, sheets, onProgress, deliver }) => {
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
        files.push({ pdf, bytes: new Uint8Array(await contentOf(pdf.file).arrayBuffer()), info: metadata.info as Record<string, unknown> });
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
      // The first file of each result keeps its attachments. They belong to the whole document, not to a page.
      const results = (parts ?? [pages.map((_, position) => position)]).map(positions => positions.map(position => plan[position]!.source));
      if ((parts || sheets || pages.length < total) && results.some(([source]) => first[source!]!.attachments)) details.push('saveAttachments');
      if (results.some(([start, ...rest]) => rest.some(source => source !== start && first[source]!.attachments))) details.push('saveAttachmentsLost');
      if (details.length && !await ask({ title: 'saveWarning', details, confirm: 'saveAnyway' }, signal)) return false;

      let complete = true;
      let drawn = true;
      let formulas = true;
      const ready: (EditablePdf | undefined)[] = first;
      const build = async (positions: number[]): Promise<Uint8Array<ArrayBuffer>> => {
        // Building changes the documents, so every new file starts from fresh ones.
        const wanted = positions.map(position => plan[position]!);
        const overlays: (readonly Overlay[])[] = [];
        for (const position of positions) overlays.push(await Promise.race([allOverlays(pages[position]!, position, pages.length), aborted]) ?? []);
        if (signal.aborted) return new Uint8Array();
        const used = new Set(wanted.map(page => page.source));
        const documents = [];
        for (const source of sources.keys()) documents.push(used.has(source) ? (ready[source] ?? await load(source)).document : undefined!);
        ready.length = 0; // Empties `first` too, or its documents would stay in memory for every other file.
        const unchanged = sources.length === 1 && wanted.length === total && !sheets
          && wanted.every((page, index) => page.index === index && !page.rotation && !overlays[index]!.length);
        const result = unchanged ? { document: documents[0]!, complete: true, formulas: true } : assemble(documents, wanted);
        const { document } = result;
        complete &&= result.complete;
        formulas &&= result.formulas;
        if (pageCount(document) !== wanted.length) throw new Error('Unexpected page count');
        if (overlays.some(list => list.length)) await (await import('../pdf/overlay-writer')).addOverlays(document, overlays);
        if (sheets) drawn = (await import('../pdf/sheets')).makeSheets(document, sheets).complete;
        return writePdf(document);
      };

      /** Nobody should hand on a page they took out without knowing. */
      const accepted = async (): Promise<boolean> => {
        const found: TranslationKey[] = [];
        if (!complete) found.push('saveIncomplete');
        // Fields are only drawings on sheets, so nothing is calculated there.
        if (!formulas && !sheets) found.push('saveFormulas');
        if (!drawn) found.push('sheetsIncomplete');
        return !signal.aborted && (!found.length || await ask({ title: 'saveWarning', details: found, confirm: 'saveAnyway' }, signal));
      };

      const name = sources[0]!.file.name;
      if (!parts) {
        const bytes = await build(pages.map((_, position) => position));
        if (!await accepted()) return false;
        const newName = outputName(name, sheets ? translate(sheets.layout === 'booklet' ? 'bookletSuffix' : 'sheetsSuffix')
          : sources.length > 1 ? translate('mergedSuffix') : sources[0]!.made || sources[0]!.drawing ? '' : translate('savedSuffix'));
        if (deliver) return await deliver(pdfBlob(bytes), newName);
        download(pdfBlob(bytes), newName);
        return true;
      }
      if (parts.length === 1) {
        const bytes = await build(parts[0]!);
        if (!await accepted()) return false;
        download(pdfBlob(bytes), outputName(name, pageSuffix(parts[0]!)));
        return true;
      }
      const { ZipWriter } = await import('../pdf/zip');
      const zip = new ZipWriter();
      let size = 0;
      for (const [index, positions] of parts.entries()) {
        onProgress?.(index + 1, parts.length);
        await breathe();
        if (signal.aborted) return false;
        const bytes = await build(positions);
        if (signal.aborted) return false;
        size += bytes.length;
        if (size > maxZipBytes) throw new OpenProblem('memory');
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
