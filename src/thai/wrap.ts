import type { TextFont } from './font';
import { cleanLine, shapeText } from './shape';

/** Never at the start of a line: marks that belong to what is before them. */
const closing = /^[\p{Pe}\p{Pf}.,:;!?%ๆฯ"']/u;
/** Never at the end of a line. */
const opening = /[\p{Ps}\p{Pi}]$/u;

const segmenters = typeof Intl.Segmenter === 'function'
  ? { word: new Intl.Segmenter('th', { granularity: 'word' }), letter: new Intl.Segmenter('th', { granularity: 'grapheme' }) } : undefined;

/** Splits text where a line may end. Older browsers do not know Thai words, so there only spaces count. */
function words(text: string): string[] {
  const found = segmenters ? Array.from(segmenters.word.segment(text), part => part.segment) : text.match(/\s+|\S+/g) ?? [];
  const joined: string[] = [];
  for (const word of found) {
    const last = joined.at(-1);
    if (last !== undefined && !/^\s/.test(word) && !/\s$/.test(last) && (closing.test(word) || opening.test(last))) joined[joined.length - 1] = last + word;
    else joined.push(word);
  }
  return joined;
}

/** Letters with their vowels and marks, for a word that is longer than a line. */
const letters = (word: string): string[] => segmenters
  ? Array.from(segmenters.letter.segment(word), part => part.segment) : word.match(/\p{M}+|\P{M}[\p{M}ำ]*/gu) ?? [word];

/** Breaks text into lines of at most `width`, in parts of the font size. Line breaks of the user stay. */
export function wrapText(font: TextFont, text: string, width: number): string[] {
  const widths = new Map<string, number>();
  const measure = (part: string): number => {
    let size = widths.get(part);
    if (size === undefined) widths.set(part, size = shapeText(font, part).width);
    return size;
  };
  return text.split(/\r\n|[\r\n\u2028\u2029]/).flatMap(paragraph => {
    const lines: string[] = [];
    let line = '';
    let used = 0;
    const put = (part: string): void => {
      const size = measure(part);
      // Spaces at the end may stick out: nobody sees them.
      if (line && used + size > width + 1e-6 && part.trim()) {
        lines.push(line.trimEnd());
        line = '';
        used = 0;
      }
      line += part;
      used += size;
    };
    for (const word of words(cleanLine(paragraph))) {
      if (measure(word) <= width || !word.trim()) put(word);
      else for (const letter of letters(word)) put(letter);
    }
    lines.push(line.trimEnd());
    return lines;
  });
}
