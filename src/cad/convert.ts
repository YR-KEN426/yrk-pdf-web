import workerUrl from './cad-worker?worker&url';
import { OpenProblem } from '../pdf/open';
import { converterProblem } from './drawing';
import type { Drawing, FromWorker, ToWorker } from './messages';

/** Converts a DWG or DXF file. The end of `name` says which of them it is. Resolves to undefined when it is cancelled. Every drawing gets its own worker, so its memory is free afterwards. */
export async function convertDrawing(file: File, name: string, signal: AbortSignal): Promise<Drawing | undefined> {
  const data = await file.arrayBuffer();
  if (signal.aborted) return undefined;
  const worker = new Worker(workerUrl, { type: 'module' });
  const send = (message: ToWorker, transfer: Transferable): void => worker.postMessage(message, [transfer]);
  const stop = new AbortController();
  let started = false;
  try {
    return await new Promise<Drawing | undefined>((resolve, reject) => {
      signal.addEventListener('abort', () => resolve(undefined), { once: true, signal: stop.signal });
      worker.addEventListener('error', () => reject(started ? new OpenProblem('memory') : new Error('cad worker failed')));
      worker.addEventListener('message', ({ data: message }: MessageEvent<FromWorker>) => {
        started = true;
        if ('drawing' in message) resolve(message.drawing);
        else if ('failed' in message) reject(new OpenProblem(converterProblem(message.failed), { cause: message.failed }));
        else fetchPart(message.need, stop.signal).then(part => send({ url: message.need, file: part }, part), reject);
      });
      send({ data, name }, data);
    });
  } finally {
    stop.abort();
    worker.terminate();
  }
}

async function fetchPart(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal }).catch(() => undefined);
  if (!response?.ok) throw new Error('fetching of the wasm failed'); // As pdf.js says it, for problemKind.
  return response.arrayBuffer();
}
