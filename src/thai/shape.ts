import * as hb from 'harfbuzzjs';
import type { TextFont } from './font';

/** One drawn shape of a line. Distances are parts of the font size. */
export interface Glyph {
  readonly id: number;
  /** The characters it stands for. Empty for the ring of ำ, which HarfBuzz draws on its own. */
  readonly text: string;
  readonly advance: number;
  readonly x: number;
  readonly y: number;
}

export interface ShapedText {
  readonly glyphs: readonly Glyph[];
  /** In parts of the font size. */
  readonly width: number;
  /** Characters the font does not have. */
  readonly missing: readonly string[];
}

/** Gives each glyph of a cluster the characters it stands for. Characters without a glyph of their own go to the last ones. */
function shareText(font: TextFont, characters: string[], ids: number[]): string[] {
  const texts = ids.map(() => '');
  const left = characters.slice();
  ids.forEach((id, index) => {
    const match = left.findIndex(character => font.shaper.nominalGlyph(character.codePointAt(0)!) === id);
    if (match !== -1) texts[index] = left.splice(match, 1)[0]!;
  });
  if (!left.length) return texts;
  const free = texts.flatMap((text, index) => text ? [] : [index]);
  if (!free.length) texts[texts.length - 1] += left.join('');
  else if (free.length >= left.length) left.forEach((character, index) => { texts[free[free.length - left.length + index]!] = character; });
  else {
    const extra = left.length - free.length;
    texts[free[0]!] = left.slice(0, extra + 1).join('');
    free.slice(1).forEach((place, index) => { texts[place] = left[extra + 1 + index]!; });
  }
  return texts;
}

/** Tabs and other control characters have no shape. Marks for the direction go too: all text runs from left to right here. */
export const cleanLine = (text: string): string => text.replace(/\t/g, '    ')
  .replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029\ufeff]/gu, '');

/** One for all texts: the browser frees the memory of HarfBuzz late, and long texts need thousands. */
let buffer: hb.Buffer | undefined;

/** Places the letters, vowels and tone marks of one line. */
export function shapeText(font: TextFont, line: string): ShapedText {
  const text = cleanLine(line);
  buffer ??= new hb.Buffer();
  buffer.reset();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  buffer.setDirection(hb.Direction.LTR);
  hb.shape(font.shaper, buffer);
  const infos = buffer.getGlyphInfos();
  const positions = buffer.getGlyphPositions();
  const missing = new Set<string>();
  const glyphs: Glyph[] = [];
  let width = 0;
  for (let first = 0; first < infos.length;) {
    const { cluster } = infos[first]!;
    let end = first;
    while (end < infos.length && infos[end]!.cluster === cluster) end++;
    const characters = [...text.slice(cluster, infos[end]?.cluster ?? text.length)];
    const ids = infos.slice(first, end).map(info => info.codepoint);
    if (ids.includes(0)) for (const character of characters) if (!font.shaper.nominalGlyph(character.codePointAt(0)!)) missing.add(character);
    const texts = shareText(font, characters, ids);
    ids.forEach((id, index) => {
      const { xAdvance, xOffset, yOffset } = positions[first + index]!;
      const em = font.unitsPerEm;
      glyphs.push({ id, text: texts[index]!, advance: xAdvance / em, x: xOffset / em, y: yOffset / em });
      width += xAdvance / em;
    });
    first = end;
  }
  return { glyphs, width, missing: [...missing] };
}
