import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import { deflateSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { assemble } from '../src/pdf/assemble';
import { apply, multiply, number, quarterTurn } from '../src/pdf/matrix';
import { asItems } from '../src/pdf/objects';
import { addOverlays } from '../src/pdf/overlay-writer';
import { symbols, type Overlay, type SymbolName } from '../src/pdf/overlays';
import { picturePage } from '../src/pdf/paper';
import { picturesToPdf } from '../src/pdf/picture-pages';
import { jpegOrientation, orientations, pictureFormat, pngTurned, type Picture } from '../src/pdf/pictures';
import { writePdf } from '../src/pdf/save';

const latin1 = (text: string) => Uint8Array.from(text, char => char.charCodeAt(0));

/** A small PNG in one color, made by hand. */
export function png(width: number, height: number): Uint8Array {
  const table = Array.from({ length: 256 }, (_, value) => { for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1; return value >>> 0; });
  const chunk = (type: string, data: Uint8Array) => {
    const body = Uint8Array.of(...latin1(type), ...data);
    let sum = 0xffffffff;
    for (const byte of body) sum = table[(sum ^ byte) & 255]! ^ sum >>> 8;
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(body, 4);
    view.setUint32(8 + data.length, (sum ^ 0xffffffff) >>> 0);
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header.set([8, 2], 8);
  const parts = [latin1('\x89PNG\r\n\x1a\n'), chunk('IHDR', header), chunk('IDAT', deflateSync(new Uint8Array(height * (1 + width * 3)))), chunk('IEND', new Uint8Array())];
  return Uint8Array.from(parts.flatMap(part => [...part]));
}
const picture = (width: number, height: number, orientation = 1): Picture => ({ name: 'p.png', kind: 'png', bytes: png(width, height), width, height, orientation });

test('knows pictures by their first bytes', () => {
  expect(['\xff\xd8\xff\xe0', '\x89PNG\r\n\x1a\n', 'GIF89a', 'BM6', 'RIFF\x10\0\0\0WEBPVP8 ', '\0\0\0\x18ftypheic', '\0\0\0\x18ftypavif', '\0\0\0\x18ftypisom', '%PDF-1.7']
    .map(text => pictureFormat(latin1(text)))).toEqual(['jpeg', 'png', 'other', 'other', 'other', 'other', 'other', undefined, undefined]);
});

test('reads the orientation a camera wrote, in both byte orders', () => {
  const jpeg = (order: 'II' | 'MM', value: number) => {
    const tiff = new DataView(new ArrayBuffer(26));
    const little = order === 'II';
    tiff.setUint16(0, little ? 0x4949 : 0x4d4d);
    tiff.setUint16(2, 42, little);
    tiff.setUint32(4, 8, little);
    tiff.setUint16(8, 1, little);
    tiff.setUint16(10, 0x0112, little);
    tiff.setUint16(12, 3, little);
    tiff.setUint32(14, 1, little);
    tiff.setUint16(18, value, little);
    return Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xe1, 0, 34, ...latin1('Exif\0\0'), ...new Uint8Array(tiff.buffer), 0xff, 0xda);
  };
  expect([jpegOrientation(jpeg('II', 6)), jpegOrientation(jpeg('MM', 8)), jpegOrientation(jpeg('MM', 9)), jpegOrientation(latin1('\xff\xd8\xff\xe1'))]).toEqual([6, 8, 1, 1]);
});

test('turns stored pictures the right way up', () => {
  // Where the first stored pixel (top left) and the end of the first row go. Seen from the top left corner: right, down.
  const seen = (orientation: number, x: number, y: number) => {
    const [right, up] = apply(orientations[orientation]!, x, y);
    return `${right},${1 - up}`;
  };
  expect([1, 2, 3, 4, 5, 6, 7, 8].map(value => [seen(value, 0, 1), seen(value, 1, 1)])).toEqual([
    ['0,0', '1,0'], ['1,0', '0,0'], ['1,1', '0,1'], ['0,1', '1,1'], ['0,0', '0,1'], ['1,0', '1,1'], ['1,1', '1,0'], ['0,1', '0,0'],
  ]);
});

test('sizes pages for pictures', () => {
  const a4 = picturePage(4000, 3000, 'a4');
  expect(a4.page.map(Math.round)).toEqual([842, 595]);
  expect(a4.x).toBeGreaterThan(28);
  expect(a4.width / a4.height).toBeCloseTo(4 / 3);
  expect(picturePage(1000, 2000, 'letter').page).toEqual([612, 792]);
  expect(picturePage(1500, 750, 'match')).toEqual({ page: [720, 360], x: 0, y: 0, width: 720, height: 360 });
  expect(Math.max(...picturePage(60_000, 100, 'match').page)).toBeLessThanOrEqual(14_400);
  expect(Math.min(...picturePage(1, 1, 'match').page)).toBeGreaterThanOrEqual(3);
});

test('makes one page for each picture', async () => {
  const document = await PDFDocument.load(await picturesToPdf([picture(300, 150), picture(150, 300)], 'match'));
  expect(document.getPages().map(page => [page.getWidth(), page.getHeight()])).toEqual([[144, 72], [72, 144]]);
});

test('puts pictures and symbols on the right pages, once in the file', async () => {
  const source = await PDFDocument.create();
  for (let index = 0; index < 3; index++) source.addPage([200, 200]);
  const { document } = assemble([await PDFDocument.load(await source.save())], [0, 1, 2].map(index => ({ source: 0, index, rotation: 0 })));
  const image = { picture: picture(20, 10), bitmap: undefined as unknown as ImageBitmap };
  const at: Omit<Overlay, 'content'> = { x: 100, y: 50, width: 40, height: 20, turn: 0 };
  const all = (Object.keys(symbols) as SymbolName[]).map((symbol): Overlay => ({ ...at, content: { symbol, color: [1, 0, 0] } }));
  await addOverlays(document, [[{ ...at, content: image }, { ...at, turn: 90, content: image }], [], [{ ...at, content: image }, ...all]]);
  const saved = await PDFDocument.load(await writePdf(document));
  const streams = saved.context.enumerateIndirectObjects().flatMap(([, object]) => object instanceof PDFRawStream ? [object] : []);
  expect(streams.filter(stream => stream.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))).toHaveLength(1);
  const content = saved.getPages().map(page => {
    return asItems(saved, page.node.get(PDFName.of('Contents')))
      .map(ref => new TextDecoder().decode(decodePDFRawStream(saved.context.lookup(ref) as PDFRawStream).decode())).join('');
  });
  expect(content[0]).toContain('q 1 0 0 1 100 50 cm\n40 0 0 20 -20 -10 cm\n');
  expect(content[0]).toContain('q 0 1 -1 0 100 50 cm\n40 0 0 20 -20 -10 cm\n'); // Turned against the clock, around the same middle.
  expect(content[1]).toBe('');
  expect(content[2]!.match(/ [Sf]$|^[Sf]$/gm)).toHaveLength(7);
  for (const text of content) expect((text.match(/\bq\b/g) ?? []).length).toBe((text.match(/\bQ\b/g) ?? []).length);
});

test('does matrices in order and writes plain numbers', () => {
  expect(apply(multiply([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 5, 0]), 1, 1)).toEqual([7, 2]);
  expect(apply(quarterTurn(-90), 1, 0)).toEqual([0, -1]);
  expect([number(1e-7), number(0.1 + 0.2), number(-5)]).toEqual(['0', '0.3', '-5']);
});

test('knows a PNG that was cut off', async () => {
  const { pngComplete } = await import('../src/pdf/pictures');
  const chunk = (type: string, length: number) => [0, 0, 0, length, ...Buffer.from(type), ...Array<number>(length + 4).fill(0)];
  const head = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk('IHDR', 13), ...chunk('IDAT', 40)];
  expect(pngComplete(new Uint8Array([...head, ...chunk('IEND', 0)]))).toBe(true);
  expect(pngComplete(new Uint8Array(head))).toBe(false);
  expect(pngComplete(new Uint8Array(head.slice(0, 60)))).toBe(false);
});

test('leaves out where and when a photo was taken, and nothing else', async () => {
  const { withoutDetails } = await import('../src/pdf/pictures');
  const part = (marker: number, text: string) => [0xff, marker, 0, text.length + 2, ...Buffer.from(text)];
  const rest = [...part(0xdb, 'table'), 0xff, 0xda, 0, 4, 1, 2, 9, 0xff, 0, 0xff, 0xd0, 9, 0xff, 0xd9];
  const photo = [0xff, 0xd8, ...part(0xe0, 'JFIF'), 0xff, 0xff, ...part(0xe1, 'Exif GPS'), ...part(0xe2, 'ICC_PROFILE'), ...part(0xe2, 'MPF'), ...part(0xfe, 'note'), ...rest,
    0xff, 0xd8, ...part(0xe1, 'Exif GPS'), 0xff, 0xd9]; // A second picture, as phones write.
  expect([...withoutDetails(new Uint8Array(photo))]).toEqual([0xff, 0xd8, ...part(0xe0, 'JFIF'), ...part(0xe2, 'ICC_PROFILE'), ...rest]);
  const size = [...Buffer.from('JFIF'), 0, 1, 2, 0, 0, 1, 0, 1];
  expect([...withoutDetails(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 19, ...size, 1, 1, 7, 7, 7, ...rest]))]).toEqual([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...size, 0, 0, ...rest]);
  expect(withoutDetails(new Uint8Array(photo.slice(0, 12))).length).toBeLessThanOrEqual(12);
});

test.each(['Q 2 0 0 2 0 0 cm', '<ABCD> Tj q 2 0 0 2 0 0 cm', '/Span <</MCID 0>> BDC EMC q 2 0 0 2 0 0 cm', 'q 2 0 0 2 0 0 cm q', 'q 2 0 0 2 0 0 cm Q Q Q 3 0 0 3 0 0 cm q', '(Q Q) Tj % Q\n2 0 0 2 0 0 cm'])('keeps overlays in place after a page that ends with "%s"', async content => {
  const source = await PDFDocument.create();
  const page = source.addPage([100, 100]);
  page.node.set(PDFName.of('Contents'), source.context.register(source.context.stream(content)));
  const { document } = assemble([source], [{ source: 0, index: 0, rotation: 0 }]);
  await addOverlays(document, [[{ content: { symbol: 'dot', color: [0, 0, 0] }, x: 50, y: 50, width: 10, height: 10, turn: 0 }]]);
  const text = asItems(document, document.getPage(0).node.get(PDFName.of('Contents')))
    .map(ref => new TextDecoder().decode(decodePDFRawStream(document.context.lookup(ref) as PDFRawStream).decode())).join('\n');
  // Like a reader: too many Q do nothing.
  let scale = 1;
  const saved: number[] = [];
  for (const word of text.slice(0, text.indexOf('/Artifact')).replace(/\([^)]*\)|%.*/g, '').matchAll(/\bq\b|\bQ\b|(\d+) 0 0 \d+ 0 0 cm/g)) {
    if (word[0] === 'q') saved.push(scale);
    else if (word[0] === 'Q') scale = saved.pop() ?? scale;
    else scale *= Number(word[1]);
  }
  expect([scale, saved]).toEqual([1, []]);
});

test('reads the size a picture says it has', async () => {
  const { statedPixels } = await import('../src/pdf/pictures');
  expect(statedPixels(png(30, 20))).toBe(600);
  expect(statedPixels(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc4, 0, 3, 0, 0xff, 0xc2, 0, 11, 8, 0x4e, 0x20, 0x4e, 0x20, 1]))).toBe(400_000_000);
  expect(statedPixels(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe(0);
  const other = (start: string, ...rest: number[]) => statedPixels(new Uint8Array([...Array.from(start, char => char.charCodeAt(0)), ...rest]));
  expect(other('GIF89a', 0x20, 0x4e, 0x20, 0x4e)).toBe(400_000_000);
  expect(other('BM', ...Array(12).fill(0), 12, 0, 0, 0, 100, 0, 50, 0, 1, 0, 24, 0)).toBe(5000);
  expect(other('BM', ...Array(16).fill(0), 0x20, 0x4e, 0, 0, 0xe0, 0xb1, 0xff, 0xff)).toBe(400_000_000); // Stored from the top down.
  expect(other('RIFF\0\0\0\0WEBPVP8 ', ...Array(10).fill(0), 100, 0, 50, 0)).toBe(5000);
  expect(other('RIFF\0\0\0\0WEBPVP8L', 0, 0, 0, 0, 0x2f, 99, 49 << 6 & 255, 49 >> 2, 0, 0)).toBe(5000);
  expect(other('RIFF\0\0\0\0WEBPVP8X', ...Array(8).fill(0), 0x1f, 0x4e, 0, 0x1f, 0x4e, 0)).toBe(400_000_000);
  const sized = [0, 0, 0, 20, 0x69, 0x73, 0x70, 0x65, 0, 0, 0, 0, 0, 0, 0x4e, 0x20, 0, 0, 0x4e, 0x20];
  expect(other('\0\0\0\x10ftypavif\0\0\0\0\0\0\0\x20meta\0\0\0\0', ...sized)).toBe(400_000_000);
  expect(other('\0\0\0\x10ftypavif\0\0\0\0\0\0\0\x1cmdat', ...sized)).toBe(0); // By chance in the picture itself.
});

test('knows a PNG that is shown turned', () => {
  const turned = (value: number) => pngTurned(new Uint8Array([...png(3, 2).slice(0, 33),
    0, 0, 0, 26, ...latin1('eXIfMM'), 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0, 0, 0, ...png(3, 2).slice(33)]));
  expect([1, 6, 9].map(turned)).toEqual([false, true, false]);
  expect(pngTurned(png(3, 2))).toBe(false);
});
