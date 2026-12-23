import { PDFNumber, PDFString, type PDFDocument, type PDFRef } from '@cantoo/pdf-lib';
import { number } from '../pdf/matrix';
import { subsetFont, type TextFont } from './font';
import type { ShapedText } from './shape';

/** Marks moved up or down by less than this keep their place in the line. Moving them would tear the text apart for readers. */
const maxRise = 0.06;
const least = 0.00001;

const isUpperMark = (text: string): boolean => /^[\u0e31\u0e34-\u0e37\u0e47-\u0e4e]$/.test(text);

/**
 * Writes shaped text with one font, as text that can be found and copied. Each pair of glyph and characters gets a code of
 * its own, because one glyph can stand for different characters. Call `finish` once, after the last text.
 */
export class TextWriter {
  readonly ref: PDFRef;
  readonly #document: PDFDocument;
  readonly #font: TextFont;
  readonly #codes = new Map<string, { code: number; id: number; text: string; width: number }>();

  constructor(document: PDFDocument, font: TextFont) {
    this.#document = document;
    this.#font = font;
    this.ref = document.context.nextRef();
  }

  /** The width the font itself gives a glyph, in thousandths. */
  #width(id: number): number {
    return this.#font.shaper.glyphHAdvance(id) * 1000 / this.#font.unitsPerEm;
  }

  #code(id: number, text: string, width: number): string {
    const name = `${id} ${width} ${text}`;
    let entry = this.#codes.get(name);
    if (!entry) this.#codes.set(name, entry = { code: this.#codes.size + 1, id, text, width });
    if (entry.code > 0xffff) throw new Error('Too much different text for one font');
    return entry.code.toString(16).padStart(4, '0').toUpperCase();
  }

  /** The outline of a glyph, for what cannot be written as text. */
  #outline(id: number, x: number, y: number, size: number): string {
    const scale = size / this.#font.unitsPerEm;
    let [atX, atY] = [0, 0];
    const parts = this.#font.shaper.glyphToJson(id).map(({ type, values }) => {
      if (type === 'Z') return 'h';
      let points = values.map((value, index) => value * scale + (index % 2 ? y : x));
      if (type === 'Q') {
        const [cx, cy, ex, ey] = points as [number, number, number, number];
        points = [atX + (cx - atX) * 2 / 3, atY + (cy - atY) * 2 / 3, ex + (cx - ex) * 2 / 3, ey + (cy - ey) * 2 / 3, ex, ey];
      }
      [atX, atY] = points.slice(-2) as [number, number];
      return `${points.map(number).join(' ')} ${type === 'M' ? 'm' : type === 'L' ? 'l' : 'c'}`;
    });
    return parts.length ? `${parts.join('\n')}\nf` : '';
  }

  /**
   * Operators that write a line with its baseline from 0,0 to the right, in the current color. `name` is the name of `ref`
   * in the fonts of the page.
   */
  operators({ glyphs }: ShapedText, size: number, name: string): string {
    const widths = glyphs.map(glyph => this.#width(glyph.id));
    /** An upper mark moved to the right. The code before it carries the move, or PDFium reads a space there. */
    const rightMark = (index: number): number => {
      const glyph = glyphs[index];
      return index && glyph && glyph.x > least && !widths[index] && isUpperMark(glyph.text) && glyphs[index - 1]!.text ? glyph.x : 0;
    };
    // Then the text stays readable but unseen, and its shapes are drawn in their place.
    const drawn = glyphs.some(glyph => glyph.text && Math.abs(glyph.y) > maxRise);
    const shapes: string[] = [];
    const parts: string[] = [];
    const move = (distance: number): void => { if (Math.abs(distance) > least) parts.push(number(-distance * 1000)); };
    let pen = 0;
    glyphs.forEach((glyph, index) => {
      if (drawn || !glyph.text) shapes.push(this.#outline(glyph.id, (pen + glyph.x) * size, glyph.y * size, size));
      if (glyph.text) {
        let width = widths[index]!;
        // The same goes for a mark moved to the left: its own width takes the pen back.
        if (!width && glyph.x < -least) width = -glyph.x * 1000;
        const next = rightMark(index + 1);
        width = Math.round((width + next * 1000) * 100) / 100;
        move(glyph.x - rightMark(index));
        parts.push(`<${this.#code(glyph.id, glyph.text, width)}>`);
        move(glyph.advance - glyph.x - width / 1000 + next);
      } else move(glyph.advance);
      pen += glyph.advance;
    });
    return [`BT /${name} ${number(size)} Tf ${drawn ? 3 : 0} Tr [${parts.join(' ')}] TJ ET`, ...shapes.filter(Boolean)].join('\n');
  }

  /** Puts the font in the document, with only the glyphs that were used. */
  finish(): void {
    const { context } = this.#document;
    const codes = [...this.#codes.values()];
    const { name, bytes, unitsPerEm, ascent, descent } = this.#font;
    const data = subsetFont(bytes, codes.map(code => code.id));
    // Six letters say that this is a part of a font. They follow from its glyphs, so equal parts get equal names.
    let mix = codes.reduce((sum, { id }) => (Math.imul(sum, 31) + id) >>> 0, 7);
    const tag = Array.from({ length: 6 }, () => { const letter = String.fromCharCode(65 + mix % 26); mix = Math.floor(mix / 26); return letter; }).join('');
    const BaseFont = `${tag}+${name}`;
    const em = (value: number): number => Math.round(value * 1000 / unitsPerEm);
    const glyphOf = new Uint8Array((codes.length + 1) * 2);
    for (const { code, id } of codes) {
      glyphOf[code * 2] = id >> 8;
      glyphOf[code * 2 + 1] = id & 0xff;
    }
    const descriptor = context.obj({
      Type: 'FontDescriptor', FontName: BaseFont, Flags: 4, FontBBox: [-1000, em(descent), 2000, em(ascent)], ItalicAngle: 0,
      Ascent: em(ascent), Descent: em(descent), CapHeight: em(ascent), StemV: 80,
      FontFile2: context.register(context.flateStream(data, { Length1: data.length })),
    });
    const font = context.obj({
      Type: 'Font', Subtype: 'CIDFontType2', BaseFont,
      CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
      FontDescriptor: context.register(descriptor), W: [1, codes.map(code => PDFNumber.of(code.width))],
      CIDToGIDMap: context.register(context.flateStream(glyphOf)),
    });
    context.assign(this.ref, context.obj({
      Type: 'Font', Subtype: 'Type0', BaseFont, Encoding: 'Identity-H', DescendantFonts: [context.register(font)],
      ToUnicode: context.register(context.flateStream(toUnicode(codes))),
    }));
  }
}

/** Says which characters each code stands for. */
function toUnicode(codes: { code: number; text: string }[]): string {
  const hex = (text: string): string => Array.from({ length: text.length }, (_, index) => text.charCodeAt(index).toString(16).padStart(4, '0')).join('').toUpperCase();
  const lines = codes.map(({ code, text }) => `<${hex(String.fromCharCode(code))}> <${hex(text)}>`);
  const parts = Array.from({ length: Math.ceil(lines.length / 100) }, (_, index) => lines.slice(index * 100, index * 100 + 100));
  return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${parts.map(part => `${part.length} beginbfchar\n${part.join('\n')}\nendbfchar\n`).join('')}endcmap
CMapName currentdict /CMap defineresource pop
end
end
`;
}
