import type { PDFDict, PDFDocument } from '@cantoo/pdf-lib';
import { layText, naturalWidth, type Fonts } from '../thai/text-box';
import { assemble } from './assemble';
import { contentOf } from './kept';
import { number } from './matrix';
import { asDict, asItems, key, toArray } from './objects';
import { OpenProblem, openPdf, type OpenedPdf } from './open';
import { addOverlays } from './overlay-writer';
import { lineHeight, type Overlay, type TextContent } from './overlays';
import { readPageText, squeezed, textsOutsidePages, type PageText, type TextLine } from './page-text';
import { dropProperties } from './resources';
import { loadEditable, writePdf } from './save';

export interface LineChange {
  /** Its place in the lines of the page. */
  readonly line: number;
  /** Nothing takes the line away. */
  readonly text: string;
  readonly bold: boolean;
  readonly align: TextContent['align'];
}

const fits = new WeakMap<TextLine, number>();

/**
 * How much smaller the new font has to be to look as large as the old one. Many Thai fonts, such as Cordia New and TH Sarabun
 * New, draw small letters for their size. Letters that are wider than ours stay as they are: they may be wide by design.
 */
function fitOf(line: TextLine, fonts: Fonts): number {
  let fit = fits.get(line);
  if (fit === undefined) {
    const font = fonts[line.bold ? 'bold' : 'regular'];
    // A font counts for as many letters as it shows in the line.
    const shown = new Map<ReadonlyMap<string, number>, number>();
    for (const { letters, text } of line.glyphs) if (letters?.size && text.trim()) shown.set(letters, (shown.get(letters) ?? 0) + 1);
    let [sum, count] = [0, 0];
    for (const [letters, times] of shown) {
      const old = [...letters.values()].reduce((all, width) => all + width, 0);
      const own = [...letters.keys()].reduce((all, letter) => all + naturalWidth(font, letter), 0);
      sum += old / own * times;
      count += times;
    }
    fit = count ? Math.max(0.5, Math.min(1, sum / count)) : 1;
    fits.set(line, fit);
  }
  return fit;
}

/** The new text, where the old line is. It keeps the start, the middle or the end of the line. */
export function replacement(line: TextLine, { text, bold, align }: LineChange, fonts: Fonts): Overlay & { content: TextContent } | undefined {
  if (!text.trim()) return undefined;
  const weight = bold ? 'bold' : 'regular';
  const font = fonts[weight];
  const width = naturalWidth(font, text) + 0.001;
  const content = layText(fonts, { text, weight, color: line.color, align: 'left' }, width);
  const height = lineHeight(font);
  const { angle, length } = line;
  const size = line.size * fitOf(line, fonts);
  const along = align === 'left' ? width * size / 2 : align === 'center' ? length / 2 : length - width * size / 2;
  const up = (font.ascent / font.unitsPerEm - height / 2) * size;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { content, x: line.x + along * cos - up * sin, y: line.y + along * sin + up * cos, width: width * size, height: height * size, turn: 0, angle: angle * 180 / Math.PI };
}

const hex = (bytes: number[]): string => `<${bytes.map(byte => byte.toString(16).padStart(2, '0')).join('')}>`;

/** Takes the characters of lines out of the content of a page. Everything else stays where it is. */
export function withoutLines({ content, operators, glyphs }: PageText, lines: readonly TextLine[]): string {
  const gone = new Set(lines.flatMap(line => line.glyphs));
  const edits: { start: number; end: number; text: string }[] = [];
  for (const id of new Set([...gone].map(glyph => glyph.operator))) {
    const { name, operands, start, end, shown } = operators[id]!;
    if (!shown) throw new Error('Text of an unknown font');
    const own = new Map(glyphs.filter(glyph => glyph.operator === id).map(glyph => [`${glyph.operand} ${glyph.at}`, glyph]));
    const parts: string[] = [];
    operands.forEach((operand, index) => {
      if (operand.kind === 'number' && name === 'TJ') parts.push(number(operand.value));
      if (operand.kind !== 'string') return;
      let kept: number[] = [];
      const flush = (): void => {
        if (kept.length) parts.push(hex(kept));
        kept = [];
      };
      for (let at = 0; at + shown.bytes <= operand.value.length; at += shown.bytes) {
        const glyph = own.get(`${index} ${at}`)!;
        if (!gone.has(glyph)) {
          kept.push(...operand.value.slice(at, at + shown.bytes));
          continue;
        }
        flush();
        // The pen moves as far as before, so what follows does not.
        parts.push(number(-glyph.advance / shown.stretch / shown.size * 1000));
      }
      flush();
    });
    const [words, letters] = operands;
    const before = name === '\'' ? 'T* ' : name === '"' && words?.kind === 'number' && letters?.kind === 'number' ? `${number(words.value)} Tw ${number(letters.value)} Tc T* ` : '';
    edits.push({ start, end, text: `${before}[${parts.join(' ')}] TJ` });
  }
  // Marked content can say the words once more, for screen readers and for copying.
  for (const id of new Set([...gone].flatMap(glyph => glyph.marked))) {
    const operator = operators[id];
    if (operator) edits.push({ start: operator.start, end: operator.end, text: '/Span BMC' });
  }
  let result = content;
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) result = result.slice(0, start) + text + result.slice(end);
  return result;
}

/** Opens a file for changing its text. The page tree is flat after this. */
async function load(pdf: OpenedPdf): Promise<PDFDocument> {
  const metadata = await Promise.race([pdf.document.getMetadata(), pdf.workerFailed]);
  const { document } = await loadEditable(new Uint8Array(await contentOf(pdf.file).arrayBuffer()), pdf.password, metadata.info as Record<string, unknown>);
  const count = pdf.document.numPages;
  if (document.getPageCount() !== count) throw new Error('Unexpected page count');
  return assemble([document], Array.from({ length: count }, (_, index) => ({ source: 0, index, rotation: 0 }))).document;
}

const leafOf = (document: PDFDocument, index: number): PDFDict => asDict(document, asItems(document, document.catalog.Pages().get(key('Kids')))[index])!;

export async function readLines(pdf: OpenedPdf, index: number): Promise<TextLine[]> {
  const document = await load(pdf);
  return readPageText(document, leafOf(document, index)).lines;
}

/** Changes lines in a document whose page tree is flat. `left` says that an old line is also somewhere besides the pages. */
export async function changeLines(document: PDFDocument, index: number, changes: readonly LineChange[], fonts: Fonts): Promise<{ left: boolean; removed: string; added: string }> {
  const leaf = leafOf(document, index);
  const page = readPageText(document, leaf);
  const lines = changes.map(change => page.lines[change.line]!);
  if (lines.some(line => !line || line.refusal)) throw new Error('This line cannot be changed');
  const { context } = document;
  const content = withoutLines(page, lines);
  leaf.set(key('Contents'), toArray(document, [context.register(context.flateStream(Uint8Array.from(content, char => char.charCodeAt(0))))]));
  dropProperties(document, leaf);
  // A small picture of the page, and notes of the program that made it, would still show the old text.
  leaf.delete(key('Thumb'));
  leaf.delete(key('PieceInfo'));
  const old = lines.map((line, at) => ({ before: squeezed(line.text), after: squeezed(changes[at]!.text) })).filter(({ before, after }) => before.length > 3 && !after.includes(before));
  const overlays = changes.flatMap((change, at) => replacement(lines[at]!, change, fonts) ?? []);
  await addOverlays(document, Array.from({ length: asItems(document, document.catalog.Pages().get(key('Kids'))).length }, (_, at) => at === index ? overlays : []));
  const bytes = [...textsOutsidePages(document)];
  return {
    left: old.some(({ before }) => bytes.some(({ text }) => text.includes(before))),
    removed: lines.flatMap(line => line.glyphs.map(glyph => glyph.text)).join(''),
    added: changes.map(change => change.text).join(''),
  };
}

/** The text of a page as the viewer reads it. */
export async function viewerText(pdf: OpenedPdf, index: number): Promise<string> {
  const read = async (): Promise<string> => {
    const page = await pdf.document.getPage(index + 1);
    const { items } = await page.getTextContent({ disableNormalization: true });
    return squeezed(items.map(item => 'str' in item ? item.str : '').join(''));
  };
  return Promise.race([read(), pdf.workerFailed]);
}

/** The result did not read back as expected. */
export class UnprovenEdit extends Error {}

/**
 * Makes a copy of a file with other text on one page, and opens it. The copy is read again before it is handed over: the new
 * text must be there, and all other text of the page must be as long as before. Gives undefined when `signal` stops it.
 */
export async function editText(pdf: OpenedPdf, index: number, changes: readonly LineChange[], fonts: Fonts, signal: AbortSignal): Promise<{ pdf: OpenedPdf; left: boolean } | undefined> {
  const before = await viewerText(pdf, index);
  const document = await load(pdf);
  if (signal.aborted) return undefined;
  const { left, removed, added } = await changeLines(document, index, changes, fonts);
  const bytes = await writePdf(document);
  if (signal.aborted) return undefined;
  const file = new File([bytes], pdf.file.name, { type: 'application/pdf' });
  const copy = await openPdf(file, { askPassword: async () => undefined, signal });
  if (!copy) return undefined;
  try {
    if (copy.document.numPages !== pdf.document.numPages) throw new OpenProblem('corrupt');
    const after = await viewerText(copy, index);
    if (signal.aborted) {
      void copy.close();
      return undefined;
    }
    const present = changes.every(({ text }) => after.includes(squeezed(text)));
    if (!present || after.length !== before.length - squeezed(removed).length + squeezed(added).length) throw new UnprovenEdit();
  } catch (error) {
    void copy.close();
    throw error;
  }
  return { pdf: { ...copy, encrypted: pdf.encrypted, original: pdf.original ?? pdf.file, ...pdf.made && { made: true }, ...pdf.drawing && { drawing: pdf.drawing } }, left };
}
