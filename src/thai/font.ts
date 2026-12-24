import * as hb from 'harfbuzzjs';
import { OpenProblem } from '../pdf/open';

export type FontWeight = 'regular' | 'bold';

/** A TrueType font that can be measured, shaped and put into a PDF. */
export interface TextFont {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly unitsPerEm: number;
  readonly shaper: hb.Font;
  /** Above and below the baseline, in units of the font. Descent is negative. */
  readonly ascent: number;
  readonly descent: number;
}

export function readFont(name: string, bytes: Uint8Array): TextFont {
  const shaper = new hb.Font(new hb.Face(new hb.Blob(bytes)));
  const { ascender: ascent, descender: descent } = shaper.hExtents();
  return { name, bytes, unitsPerEm: new Tables(bytes).view('head').getUint16(18), shaper, ascent, descent };
}

type FontUse = FontWeight | 'handwriting';

const files: Record<FontUse, readonly [name: string, file: URL]> = {
  regular: ['Sarabun-Regular', new URL('../assets/fonts/Sarabun-Regular.ttf', import.meta.url)],
  bold: ['Sarabun-Bold', new URL('../assets/fonts/Sarabun-Bold.ttf', import.meta.url)],
  handwriting: ['Charm-Regular', new URL('../assets/fonts/Charm-Regular.ttf', import.meta.url)],
};
const loaded = new Map<FontUse, Promise<TextFont>>();

/** Loads a font once. A failed download can be tried again. */
export function loadFont(use: FontUse): Promise<TextFont> {
  let font = loaded.get(use);
  if (!font) {
    const [name, file] = files[use];
    const download = async (): Promise<Uint8Array> => {
      const response = await fetch(file);
      if (!response.ok) throw new Error(`No font: ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    };
    font = download().catch(error => { throw new OpenProblem('connection', { cause: error }); })
      .then(bytes => readFont(name, bytes));
    loaded.set(use, font);
    font.catch(() => loaded.delete(use));
  }
  return font;
}

/** The tables of a TrueType file. */
class Tables {
  readonly #bytes: Uint8Array;
  readonly #tables = new Map<string, { offset: number; length: number }>();

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
    const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let index = 0; index < file.getUint16(4); index++) {
      const at = 12 + index * 16;
      this.#tables.set(String.fromCharCode(...bytes.subarray(at, at + 4)), { offset: file.getUint32(at + 8), length: file.getUint32(at + 12) });
    }
  }

  get(name: string): Uint8Array | undefined {
    const table = this.#tables.get(name);
    return table && this.#bytes.subarray(table.offset, table.offset + table.length);
  }

  view(name: string): DataView {
    const table = this.get(name);
    if (!table) throw new Error(`The font has no ${name} table`);
    return new DataView(table.buffer, table.byteOffset, table.byteLength);
  }
}

const padded = (length: number): number => (length + 3) & ~3;

function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let index = 0; index < bytes.length; index += 4) {
    sum = (sum + (bytes[index]! << 24 | (bytes[index + 1] ?? 0) << 16 | (bytes[index + 2] ?? 0) << 8 | (bytes[index + 3] ?? 0))) >>> 0;
  }
  return sum;
}

/**
 * Makes a font with the outlines of only the given glyphs. Glyphs keep their numbers, the others become empty. Tables for
 * shaping and for finding characters go too: a PDF says itself which glyph goes where.
 */
export function subsetFont(bytes: Uint8Array, glyphs: Iterable<number>): Uint8Array {
  const font = new Tables(bytes);
  const count = font.view('maxp').getUint16(4);
  const long = font.view('head').getInt16(50) === 1;
  const loca = font.view('loca');
  const glyf = font.view('glyf');
  const place = (glyph: number): [number, number] => long ? [loca.getUint32(glyph * 4), loca.getUint32(glyph * 4 + 4)]
    : [loca.getUint16(glyph * 2) * 2, loca.getUint16(glyph * 2 + 2) * 2];

  // Glyph 0 is what a reader shows for something missing, so it always stays.
  const kept = new Set([0, ...glyphs]);
  for (const glyph of kept) {
    if (glyph >= count) throw new Error(`The font has no glyph ${glyph}`);
    const [start, end] = place(glyph);
    if (end <= start || glyf.getInt16(start) >= 0) continue;
    // Made of other glyphs, which are needed as well. A Set also visits what is added on the way.
    for (let at = start + 10, more = true; more;) {
      const flags = glyf.getUint16(at);
      kept.add(glyf.getUint16(at + 2));
      at += 4 + (flags & 0x1 ? 4 : 2) + (flags & 0x8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
      more = (flags & 0x20) !== 0;
    }
  }

  const size = [...kept].reduce((sum, glyph) => sum + padded(place(glyph)[1] - place(glyph)[0]), 0);
  const outlines = new Uint8Array(size);
  const places = new DataView(new ArrayBuffer((count + 1) * 4));
  let offset = 0;
  for (let glyph = 0; glyph < count; glyph++) {
    places.setUint32(glyph * 4, offset);
    if (!kept.has(glyph)) continue;
    const [start, end] = place(glyph);
    outlines.set(new Uint8Array(glyf.buffer, glyf.byteOffset + start, end - start), offset);
    offset += padded(end - start);
  }
  places.setUint32(count * 4, offset);

  const head = font.get('head')!.slice();
  const headView = new DataView(head.buffer);
  headView.setUint32(8, 0); // The checksum of the whole file, set at the end.
  headView.setInt16(50, 1); // Long places.
  const tables: [string, Uint8Array][] = [
    ...['cvt ', 'fpgm'].flatMap(name => { const table = font.get(name); return table ? [[name, table] as [string, Uint8Array]] : []; }),
    ['glyf', outlines],
    ['head', head],
    ...['hhea', 'hmtx'].map(name => [name, font.get(name)!] as [string, Uint8Array]),
    ['loca', new Uint8Array(places.buffer)],
    ['maxp', font.get('maxp')!],
    ...['prep'].flatMap(name => { const table = font.get(name); return table ? [[name, table] as [string, Uint8Array]] : []; }),
  ];

  const start = 12 + tables.length * 16;
  const result = new Uint8Array(tables.reduce((sum, [, table]) => sum + padded(table.length), start));
  const view = new DataView(result.buffer);
  const power = Math.floor(Math.log2(tables.length));
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tables.length);
  view.setUint16(6, 16 * 2 ** power);
  view.setUint16(8, power);
  view.setUint16(10, 16 * (tables.length - 2 ** power));
  let at = start;
  let headAt = 0;
  for (const [index, [name, table]] of tables.entries()) {
    const entry = 12 + index * 16;
    for (let letter = 0; letter < 4; letter++) result[entry + letter] = name.charCodeAt(letter);
    view.setUint32(entry + 4, checksum(table));
    view.setUint32(entry + 8, at);
    view.setUint32(entry + 12, table.length);
    result.set(table, at);
    if (name === 'head') headAt = at;
    at += padded(table.length);
  }
  view.setUint32(headAt + 8, (0xb1b0afba - checksum(result)) >>> 0);
  return result;
}
