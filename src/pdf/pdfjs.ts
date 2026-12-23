import { getDocument, PDFWorker, version, type PDFDocumentLoadingTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from './pdf-worker?worker&url';

const assets = new URL(`/pdfjs-${version}/`, location.origin).href;

/** An A4 page scanned at 1200 dpi has 139.5 million pixels and needs about 1.2 GB. A tiny file can ask for far more. */
const maxImagePixels = 150_000_000;

export interface LoadingPdf {
  task: PDFDocumentLoadingTask;
  /** Rejects when the worker script cannot load or stops. */
  workerFailed: Promise<never>;
  /** Resolves when a drawn page has an image over the size limit, which pdf.js leaves out. */
  oversizedImage: Promise<void>;
  /** Frees the document and always ends the worker, even one that never answers. */
  destroy(): Promise<void>;
}

export function loadDocument(data: Uint8Array): LoadingPdf {
  // pdf.js waits for its own worker to start before it can stop it, so this code owns the worker.
  const worker = new Worker(workerUrl, { type: 'module' });
  const workerFailed = new Promise<never>((_, reject) => {
    worker.addEventListener('error', () => reject(new Error('pdf.js worker failed')), { once: true });
  });
  workerFailed.catch(() => {}); // It can also fail after the document has opened.
  const oversizedImage = new Promise<void>(resolve => {
    worker.addEventListener('message', ({ data: message }) => { if (message === 'yrk-oversized-image') resolve(); });
  });
  const task = getDocument({
    data,
    worker: PDFWorker.create({ port: worker }),
    cMapUrl: `${assets}cmaps/`,
    standardFontDataUrl: `${assets}standard_fonts/`,
    wasmUrl: `${assets}wasm/`,
    // The page's CSP does not cover requests made inside a worker, so the page fetches these files.
    useWorkerFetch: false,
    // Fonts missing from the file come from the device: the bundled LiberationSans is GPL and is not shipped.
    useSystemFonts: true,
    enableXfa: false,
    maxImageSize: maxImagePixels,
    verbosity: 1, // Warnings, for the worker to notice images left out. It keeps them out of the console.
  });
  let destroyed: Promise<void> | undefined;
  return {
    task,
    workerFailed,
    oversizedImage,
    destroy: () => destroyed ??= Promise.race([
      task.destroy().catch(() => {}),
      new Promise<void>(resolve => { setTimeout(resolve, 2000); }),
    ]).then(() => worker.terminate()),
  };
}
