import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { DrawingNotes } from '../cad/drawing';

/** Saving needs about seven times the file size in memory: 100 MB took 740 MB, near what a phone gives one tab. For all open files together. */
export const maxFileBytes = 100 * 1024 * 1024;

export type ProblemKind =
  | 'corrupt' | 'aiWithoutPdf' | 'drawing' | 'oldDrawing' | 'drawingTooLarge' | 'drawingTooComplex' | 'unsupported' | 'tooLarge' | 'memory' | 'unreadable' | 'connection' | 'unknown';

export class OpenProblem extends Error {
  constructor(readonly kind: ProblemKind, options?: ErrorOptions) {
    super(kind, options);
    this.name = 'OpenProblem';
  }
}

export interface OpenedPdf {
  /** The original file. Read it again when saving instead of keeping its bytes in memory. */
  readonly file: File;
  /** Kept only in memory, to open the same file for editing. */
  readonly password: string | undefined;
  /** The file has a password or restrictions. A saved copy has neither. */
  readonly encrypted: boolean;
  /** Resolves when an image is too large to draw. It is missing from the pages on screen, but not from a saved copy. */
  readonly oversizedImage: Promise<void>;
  /** Made here from pictures, so the user has no such file yet. */
  readonly made?: boolean;
  /** Made here from a DWG or DXF drawing, which the user still has. */
  readonly drawing?: DrawingNotes;
  /** The file of the user, when this is a copy made here with other text. */
  readonly original?: File;
  readonly document: PDFDocumentProxy;
  /** Rejects if the PDF worker stops while the file is open. Work waiting for it would never finish. */
  readonly workerFailed: Promise<never>;
  close(): Promise<void>;
}

export interface OpenOptions {
  /** Returns the password, or undefined when the user cancels. */
  askPassword(wrongPassword: boolean): Promise<string | undefined>;
  signal: AbortSignal;
}

export function hasPdfHeader(start: Uint8Array): boolean {
  // Readers accept other bytes before the header, within the first 1024.
  return new TextDecoder('latin1').decode(start.subarray(0, 1024)).includes('%PDF-');
}

export function illustratorWarning(text: string): boolean {
  const compact = text.replace(/[\s®]/g, '').toLowerCase();
  return compact.includes('illustrator') && compact.includes('savedwithoutpdfcontent');
}

export function problemKind(error: unknown): ProblemKind {
  if (error instanceof OpenProblem) return error.kind;
  const { name, message } = error instanceof Error ? error : { name: '', message: String(error) };
  if (name === 'InvalidPDFException') return 'corrupt';
  if (name === 'NotReadableError' || name === 'NotFoundError') return 'unreadable';
  if (name === 'RangeError' || /out of memory|allocation failed/i.test(message)) return 'memory';
  if (/dynamically imported module|importing a module script|worker failed|fetching of the wasm failed/i.test(message)) return 'connection';
  return 'unknown';
}

/** Opens a PDF for viewing. Returns undefined when the user cancels, and throws OpenProblem when it cannot open. */
export async function openPdf(file: File, { askPassword, signal }: OpenOptions): Promise<OpenedPdf | undefined> {
  let destroy: (() => Promise<void>) | undefined;
  try {
    if (file.size > maxFileBytes) throw new OpenProblem('tooLarge');
    const ai = /\.ai$/i.test(file.name);
    if (!hasPdfHeader(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))) throw new OpenProblem(ai ? 'aiWithoutPdf' : 'unsupported');
    if (signal.aborted) return undefined;

    const { loadDocument } = await import('./pdfjs');
    if (signal.aborted) return undefined;
    const data = new Uint8Array(await file.arrayBuffer());
    if (signal.aborted) return undefined;

    const loading = loadDocument(data);
    const { task } = loading;
    destroy = loading.destroy;
    let password: string | undefined;
    const cancelled = new Promise<undefined>(resolve => {
      signal.addEventListener('abort', () => resolve(undefined), { once: true });
      task.onPassword = (submit: (value: string) => void, reason: number) => {
        if (signal.aborted) return;
        void askPassword(reason === 2).then(value => {
          if (value === undefined || signal.aborted) return resolve(undefined);
          password = value;
          submit(value);
        });
      };
    });
    const document = await Promise.race([
      // A damaged file can load and still have no readable page.
      task.promise.then(async loaded => {
        const page = await loaded.getPage(1);
        // Illustrator writes a one-page warning when PDF compatibility is off.
        if (ai && loaded.numPages === 1) {
          const { items } = await page.getTextContent();
          const text = items.map(item => 'str' in item ? item.str : '').join('');
          if (illustratorWarning(text)) throw new OpenProblem('aiWithoutPdf');
        }
        page.cleanup();
        return loaded;
      }),
      loading.workerFailed,
      cancelled,
    ]);
    if (!document || signal.aborted) {
      void destroy(); // Do not keep the user waiting for a slow worker.
      return undefined;
    }
    // Null for a file without encryption.
    const encrypted = await Promise.race([document.getPermissions(), loading.workerFailed]) !== null;
    return { file, password, encrypted, oversizedImage: loading.oversizedImage, document, workerFailed: loading.workerFailed, close: destroy };
  } catch (error) {
    void destroy?.();
    if (signal.aborted) return undefined;
    throw new OpenProblem(problemKind(error), { cause: error });
  }
}
