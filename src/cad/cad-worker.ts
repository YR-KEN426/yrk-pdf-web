import { dotnet } from '../../vendor/cad/dotnet.js';
import type { CadText, Drawing, FromWorker, ToWorker } from './messages';

interface CadWeb {
  Convert(data: Uint8Array, name: string): Uint8Array<ArrayBuffer>;
  TextStrings(): string[];
  TextNumbers(): number[];
  PageNames(): string[];
  Warnings(): string[];
  UnitsKnown(): boolean;
}

const verticals = ['baseline', 'bottom', 'middle', 'top'] as const;
const send = (message: FromWorker, transfer: Transferable[] = []): void => { postMessage(message, { transfer }); };

// The runtime may write about the file. That stays out of the console.
for (const name of ['debug', 'log', 'info', 'warn', 'error'] as const) console[name] = () => {};

const waiting = new Map<string, (file: ArrayBuffer) => void>();

/** The page's CSP does not cover requests made inside a worker, so the page fetches every file of the runtime. */
function ask(url: string): Promise<Response> {
  return new Promise<ArrayBuffer>(resolve => {
    waiting.set(url, resolve);
    send({ need: url });
  }).then(file => new Response(file, { headers: { 'Content-Type': 'application/wasm' } }));
}

async function convert(data: ArrayBuffer, name: string): Promise<Drawing> {
  // The scripts of the runtime are part of this worker already. It only checks that they have an address.
  const runtime = await dotnet.withResourceLoader((type, _name, url) => type === 'dotnetjs' ? url : ask(url)).create();
  const { Yrk: { CadWeb: { CadWeb: cad } } } = await runtime.getAssemblyExports('Yrk.CadWeb') as { Yrk: { CadWeb: { CadWeb: CadWeb } } };
  const pdf = cad.Convert(new Uint8Array(data), name);
  const strings = cad.TextStrings();
  const numbers = cad.TextNumbers();
  const texts = Array.from({ length: strings.length / 3 }, (_, index): CadText => {
    const [text, , layer] = strings.slice(index * 3, index * 3 + 3) as [string, string, string];
    const [page, x, y, height, rotation, widthFactor, align, vertical, red, green, blue] = numbers.slice(index * 11, index * 11 + 11) as [number, number, number, number, number, number, number, number, number, number, number];
    return { text, page, x, y, height, rotation, widthFactor, align, vertical: verticals[vertical]!, color: [red / 255, green / 255, blue / 255], layer: parseInt(layer, 10) };
  });
  return { pdf, texts, pages: cad.PageNames(), warnings: cad.Warnings(), unitsKnown: cad.UnitsKnown() };
}

addEventListener('message', ({ data: message }: MessageEvent<ToWorker>) => {
  if ('url' in message) {
    waiting.get(message.url)?.(message.file);
    waiting.delete(message.url);
    return;
  }
  convert(message.data, message.name).then(
    drawing => send({ drawing }, [drawing.pdf.buffer]),
    error => send({ failed: String(error instanceof Error ? error.message : error) }),
  );
});
