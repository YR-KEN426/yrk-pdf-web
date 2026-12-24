import { PDFArray, PDFDict, PDFHexString, PDFNumber, PDFRawStream, PDFString, StandardFontEmbedder, decodePDFRawStream, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { apply, multiply, type Matrix } from './matrix';
import { asDict, asItems, key } from './objects';

/** Why a line cannot be changed. */
export type Refusal = 'unreadable' | 'hidden' | 'style' | 'shared';

/** The content of this page cannot be taken apart safely. */
export class UnreadablePage extends Error {}
class UnreadableFont extends Error {}

type Token =
  | { kind: 'number'; value: number; start: number; end: number }
  | { kind: 'name' | 'operator'; value: string; start: number; end: number }
  | { kind: 'string'; value: number[]; start: number; end: number }
  | { kind: '[' | ']' | '<<' | '>>'; start: number; end: number };

const escapes: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 };

/** One character for each byte. TextDecoder reads some bytes of "latin1" as other characters. */
export function bytesToText(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += 8192) parts.push(String.fromCharCode(...bytes.subarray(at, at + 8192)));
  return parts.join('');
}

export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const regular = /[^\0\t\n\f\r ()<>[\]{}/%]+/y;
  let at = 0;
  const word = (): string => {
    regular.lastIndex = at;
    const found = regular.exec(text)?.[0] ?? '';
    at += found.length;
    return found;
  };
  while (at < text.length) {
    const char = text[at]!;
    const start = at;
    if (char === '%') {
      while (at < text.length && text[at] !== '\n' && text[at] !== '\r') at++;
    } else if (char === '(') {
      const value: number[] = [];
      let depth = 1;
      for (at++; depth; at++) {
        if (at >= text.length) throw new UnreadablePage('Open string');
        const next = text[at]!;
        if (next === '\\') {
          const escaped = text[++at] ?? '';
          const octal = /^[0-7]{1,3}/.exec(text.slice(at, at + 3))?.[0];
          if (octal) {
            value.push(parseInt(octal, 8) & 0xff);
            at += octal.length - 1;
          } else if (escaped === '\r') {
            if (text[at + 1] === '\n') at++;
          } else if (escaped !== '\n' && escaped) value.push(escapes[escaped] ?? escaped.charCodeAt(0));
          continue;
        }
        if (next === '(') depth++;
        else if (next === ')' && !--depth) continue;
        if (next === '\r') {
          if (text[at + 1] === '\n') at++;
          value.push(10); // Every end of a line counts as this one.
        } else value.push(next.charCodeAt(0));
      }
      tokens.push({ kind: 'string', value, start, end: at });
    } else if (char === '<' && text[at + 1] !== '<') {
      const end = text.indexOf('>', at);
      if (end < 0) throw new UnreadablePage('Open string');
      const digits = text.slice(at + 1, end).replace(/[\0\s]/g, '');
      if (/[^\da-f]/i.test(digits)) throw new UnreadablePage('Damaged string');
      at = end + 1;
      tokens.push({ kind: 'string', value: (digits.length % 2 ? `${digits}0` : digits).match(/../g)?.map(pair => parseInt(pair, 16)) ?? [], start, end: at });
    } else if (char === '<' || (char === '>' && text[at + 1] === '>')) {
      at += 2;
      tokens.push({ kind: char === '<' ? '<<' : '>>', start, end: at });
    } else if (char === '[' || char === ']') {
      tokens.push({ kind: char, start, end: ++at });
    } else if (char === '/') {
      at++;
      tokens.push({ kind: 'name', value: word().replace(/#([\da-f]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16))), start, end: at });
    } else {
      const value = word();
      if (!value) at++;
      else if (/^[-+]*(\d+\.?\d*|\.\d+)(-\d*)?$/.test(value)) tokens.push({ kind: 'number', value: parseFloat(value.replace(/^[-+]*(?=[-+])/, '')), start, end: at });
      else tokens.push({ kind: 'operator', value, start, end: at });
    }
  }
  return tokens;
}

interface PageFont {
  /** Bytes for one character. */
  readonly size: 1 | 2;
  readonly bold: boolean;
  /** In thousandths of the font size. */
  width(code: number): number;
  /** What a code says. Empty when the file does not tell. */
  text(code: number): string | undefined;
}

const streamText = (stream: PDFRawStream): string => bytesToText(decodePDFRawStream(stream).decode());
const numberIn = (document: PDFDocument, value: PDFObject | undefined): number | undefined => {
  const object = value && document.context.lookup(value);
  return object instanceof PDFNumber ? object.asNumber() : undefined;
};

/** A font has at most 65,536 codes. More entries than this only take time. */
const maxEntries = 200_000;

/** Reads which characters each code stands for. */
function readCodes(text: string): Map<number, string> {
  const codes = new Map<number, string>();
  const tokens = tokenize(text);
  const valueOf = (bytes: number[]): number => bytes.reduce((sum, byte) => sum * 256 + byte, 0);
  const textOf = (bytes: number[]): string => Array.from({ length: bytes.length >> 1 }, (_, index) => String.fromCharCode(bytes[index * 2]! << 8 | bytes[index * 2 + 1]!)).join('');
  let at = 0;
  let entries = 0;
  const bytes = (): number[] | undefined => {
    const token = tokens[at];
    if (token?.kind !== 'string') return undefined;
    at++;
    return token.value;
  };
  while (at < tokens.length) {
    const token = tokens[at++]!;
    if (token.kind !== 'operator') continue;
    if (token.value === 'beginbfchar') {
      for (let from = bytes(), to = bytes(); from && to; from = bytes(), to = bytes()) codes.set(valueOf(from), textOf(to));
    } else if (token.value === 'beginbfrange') {
      for (let from = bytes(), to = bytes(); from && to; from = bytes(), to = bytes()) {
        const [first, last] = [valueOf(from), Math.min(valueOf(to), 0xffff)];
        if (tokens[at]?.kind === '[') {
          at++;
          for (let code = first, item = bytes(); item; code++, item = bytes()) if (code <= last) codes.set(code, textOf(item));
          if (tokens[at]?.kind === ']') at++;
          continue;
        }
        const start = textOf(bytes() ?? []);
        if (!start) continue;
        if ((entries += Math.max(0, last - first + 1)) > maxEntries) throw new UnreadableFont();
        for (let code = first; code <= last; code++) codes.set(code, start.slice(0, -1) + String.fromCharCode(start.charCodeAt(start.length - 1) + code - first));
      }
    }
  }
  return codes;
}

const windows = new TextDecoder('windows-1252');

function readFont(document: PDFDocument, dict: PDFDict): PageFont {
  const { context } = document;
  const subtype = dict.get(key('Subtype'));
  const name = String(context.lookup(dict.get(key('BaseFont'))) ?? '').slice(1);
  const bold = /bold|black|heavy/i.test(name);
  const unicode = context.lookup(dict.get(key('ToUnicode')));
  const codes = unicode instanceof PDFRawStream ? readCodes(streamText(unicode)) : undefined;
  if (subtype === key('Type0')) {
    if (context.lookup(dict.get(key('Encoding'))) !== key('Identity-H') || !codes) throw new UnreadableFont();
    const inner = asDict(document, asItems(document, dict.get(key('DescendantFonts')))[0]);
    if (!inner) throw new UnreadableFont();
    const usual = numberIn(document, inner.get(key('DW'))) ?? 1000;
    const widths = new Map<number, number>();
    const list = asItems(document, inner.get(key('W')));
    let entries = 0;
    for (let at = 0; at + 1 < list.length;) {
      const first = numberIn(document, list[at]) ?? 0;
      const next = context.lookup(list[at + 1]);
      if (!Number.isInteger(first) || first < 0) throw new UnreadableFont();
      if (next instanceof PDFArray) {
        if ((entries += next.size()) > maxEntries) throw new UnreadableFont();
        next.asArray().forEach((width, index) => widths.set(first + index, numberIn(document, width) ?? usual));
        at += 2;
      } else {
        const width = numberIn(document, list[at + 2]) ?? usual;
        const end = Math.min(numberIn(document, next) ?? first, 0xffff);
        if ((entries += Math.max(0, end - first + 1)) > maxEntries) throw new UnreadableFont();
        for (let code = first; code <= end; code++) widths.set(code, width);
        at += 3;
      }
    }
    return { size: 2, bold, width: code => widths.get(code) ?? usual, text: code => codes.get(code) };
  }
  if (subtype !== key('Type1') && subtype !== key('TrueType') && subtype !== key('MMType1')) throw new UnreadableFont();
  const encoding = context.lookup(dict.get(key('Encoding')));
  const changed = new Set<number>();
  if (encoding instanceof PDFDict) {
    let code = 0;
    for (const item of asItems(document, encoding.get(key('Differences')))) {
      const value = numberIn(document, item);
      if (value === undefined) changed.add(code++);
      else code = value;
    }
  }
  const common = (encoding instanceof PDFDict ? context.lookup(encoding.get(key('BaseEncoding'))) : encoding) === key('WinAnsiEncoding');
  const text = (code: number): string | undefined => codes?.get(code) ?? (common && !changed.has(code) ? windows.decode(new Uint8Array([code])) : undefined);
  const widths = context.lookup(dict.get(key('Widths')));
  if (widths instanceof PDFArray) {
    const first = numberIn(document, dict.get(key('FirstChar'))) ?? 0;
    const missing = numberIn(document, asDict(document, dict.get(key('FontDescriptor')))?.get(key('MissingWidth'))) ?? 0;
    return { size: 1, bold, text, width: code => numberIn(document, widths.asArray()[code - first]) ?? missing };
  }
  // The fonts every reader has may leave their widths out. With other shapes for some codes, the widths are not known.
  if (changed.size || (encoding && !common) || /symbol|dingbats/i.test(name)) throw new UnreadableFont();
  let known: StandardFontEmbedder;
  try {
    known = StandardFontEmbedder.for(name as Parameters<typeof StandardFontEmbedder.for>[0]);
    known.widthOfTextAtSize('a', 1000);
  } catch {
    throw new UnreadableFont();
  }
  return {
    // Without a named encoding, only these codes are sure to have the width looked up here.
    size: 1, bold, text: code => common || (code < 127 && code !== 0x27 && code !== 0x60) ? text(code) : undefined, width(code) {
      try {
        return known.widthOfTextAtSize(windows.decode(new Uint8Array([code])), 1000);
      } catch {
        return 0;
      }
    },
  };
}

interface Glyph {
  /** Which operator, which of its operands and where in there. */
  readonly operator: number;
  readonly operand: number;
  readonly at: number;
  readonly text: string;
  /** The start and the end on the baseline, in points of the page. */
  readonly x: number;
  readonly y: number;
  readonly endX: number;
  readonly endY: number;
  readonly size: number;
  readonly angle: number;
  /** How far the pen moves, before the matrix of the text. */
  readonly advance: number;
  readonly bold: boolean;
  readonly color: readonly [number, number, number];
  /** The marked content with its own words this is in, or -1. */
  readonly marked: number;
  readonly clip: string;
  /** The marked content it is in. Programs mark each cell and paragraph on its own. */
  readonly block: number;
  /** The widths of the letters its font shows on this page, in parts of the font size. */
  readonly letters?: ReadonlyMap<string, number>;
  readonly refusal?: Refusal;
}

interface Operator {
  readonly name: string;
  readonly operands: Token[];
  readonly start: number;
  readonly end: number;
  /** For operators that show text. */
  shown?: { size: number; stretch: number; bytes: 1 | 2 };
}

export interface TextLine {
  readonly text: string;
  /** Some characters have no meaning in the file, so `text` has gaps. */
  readonly incomplete: boolean;
  readonly refusal?: Refusal;
  /** The start on the baseline, in points of the page. */
  readonly x: number;
  readonly y: number;
  readonly length: number;
  readonly angle: number;
  readonly size: number;
  readonly bold: boolean;
  readonly color: readonly [number, number, number];
  readonly glyphs: readonly Glyph[];
}

export interface PageText {
  readonly content: string;
  readonly operators: Operator[];
  readonly glyphs: Glyph[];
  readonly lines: TextLine[];
}

type Point = [number, number];
/** The smallest and the largest corner. */
type Box = [Point, Point];
/** A drawn straight line, such as the border of a cell. */
type Rule = [Point, Point];
interface Shape {
  points: Point[];
  curved: boolean;
}
const lengthOf = ([from, to]: Rule): number => Math.hypot(to[0] - from[0], to[1] - from[1]);
/** Letters that stand on their own, so that their width says how large a font looks. */
const plainLetter = /^[A-Za-z0-9\u0e01-\u0e30\u0e32\u0e40-\u0e46\u0e50-\u0e59]$/;

const boxAround = (points: Point[]): Box => points.reduce<Box>(([low, high], [x, y]) => [[Math.min(low[0], x), Math.min(low[1], y)], [Math.max(high[0], x), Math.max(high[1], y)]], [[Infinity, Infinity], [-Infinity, -Infinity]]);

type ColorKind = 'gray' | 'rgb' | 'cmyk';
const parts: Record<ColorKind, number> = { gray: 1, rgb: 3, cmyk: 4 };

function toRgb(kind: ColorKind | undefined, values: number[]): [number, number, number] | undefined {
  if (!kind || values.length !== parts[kind]) return undefined;
  const [a, b, c, d] = values.map(value => Math.min(1, Math.max(0, value))) as [number, number, number, number];
  return kind === 'gray' ? [a, a, a] : kind === 'rgb' ? [a, b, c] : [(1 - a) * (1 - d), (1 - b) * (1 - d), (1 - c) * (1 - d)];
}

/** Finds the text in the content of a page: where each character is, and what it says. */
export function readPageText(document: PDFDocument, leaf: PDFDict): PageText {
  const { context } = document;
  const content = asItems(document, leaf.get(key('Contents'))).map(item => {
    const stream = context.lookup(item);
    if (!(stream instanceof PDFRawStream)) throw new UnreadablePage('No content');
    try {
      return streamText(stream);
    } catch (error) {
      throw new UnreadablePage('Unknown filter', { cause: error });
    }
  }).join('\n');
  const tokens = tokenize(content);
  const resources = asDict(document, leaf.get(key('Resources')));
  const list = (kind: string): PDFDict | undefined => asDict(document, resources?.get(key(kind)));
  const [fontList, properties, colorSpaces, states] = [list('Font'), list('Properties'), list('ColorSpace'), list('ExtGState')];
  const fonts = new Map<string, PageFont | undefined>();
  const fontOf = (name: string): PageFont | undefined => {
    if (!fonts.has(name)) {
      let font: PageFont | undefined;
      try {
        const dict = asDict(document, fontList?.get(key(name)));
        font = dict && readFont(document, dict);
      } catch { /* A font in a way this code does not know. Its lines stay as they are. */ }
      fonts.set(name, font);
    }
    return fonts.get(name);
  };
  const colorKind = (name: string): ColorKind | undefined => {
    if (name === 'DeviceGray' || name === 'G') return 'gray';
    if (name === 'DeviceRGB' || name === 'RGB') return 'rgb';
    if (name === 'DeviceCMYK' || name === 'CMYK') return 'cmyk';
    const [kind, value] = asItems(document, colorSpaces?.get(key(name)));
    if (kind === key('CalGray')) return 'gray';
    if (kind === key('CalRGB')) return 'rgb';
    if (kind !== key('ICCBased')) return kind && !value && [key('DeviceGray'), key('DeviceRGB'), key('DeviceCMYK')].includes(kind as never) ? colorKind(String(kind).slice(1)) : undefined;
    const count = numberIn(document, asDict(document, value)?.get(key('N')));
    return count === 1 ? 'gray' : count === 3 ? 'rgb' : count === 4 ? 'cmyk' : undefined;
  };

  let state = {
    matrix: [1, 0, 0, 1, 0, 0] as Matrix, font: undefined as PageFont | undefined, size: 0, spacing: 0, wordSpacing: 0, stretch: 1, leading: 0, rise: 0, mode: 0,
    kind: 'gray' as ColorKind | undefined, color: [0, 0, 0] as [number, number, number] | undefined, alpha: true, unmasked: true, blend: true, clip: '',
    /** Around everything that can show. */
    visible: [[-Infinity, -Infinity], [Infinity, Infinity]] as Box,
  };
  const saved: (typeof state)[] = [];
  let [line, pen]: [Matrix, Matrix] = [[1, 0, 0, 1, 0, 0], [1, 0, 0, 1, 0, 0]];
  const marks: { id: number; block: number; layer: boolean; off?: boolean }[] = [];
  const layers = asDict(document, asDict(document, document.catalog.get(key('OCProperties')))?.get(key('D')));
  const [layersOff, layersOn] = ['OFF', 'ON'].map(name => new Set(asItems(document, layers?.get(key(name))))) as [Set<unknown>, Set<unknown>];
  /** Whether a layer is hidden when the file is opened. */
  const isOff = (name: string): boolean => {
    const layer = properties?.get(key(name));
    return !!layer && (layersOff.has(layer) || (context.lookup(layers?.get(key('BaseState'))) === key('OFF') && !layersOn.has(layer)));
  };
  const operators: Operator[] = [];
  const glyphs: Glyph[] = [];
  const letters = new Map<PageFont, Map<string, number>>();
  const rules: Rule[] = [];
  let shapes: Shape[] = [];
  let path: string[] = [];
  let points: Point[] = [];
  let clipping = false;
  /** Text can cut off what follows it, in the shape of its letters. */
  let letterClip = false;
  let operands: Token[] = [];

  for (const token of tokens) {
    if (token.kind !== 'operator') {
      operands.push(token);
      continue;
    }
    // The bytes of an image in the content can look like anything.
    if (token.value === 'BI' || token.value === 'ID') throw new UnreadablePage('Inline image');
    const operator: Operator = { name: token.value, operands, start: operands[0]?.start ?? token.start, end: token.end };
    const id = operators.push(operator) - 1;
    const numbers = operands.flatMap(operand => operand.kind === 'number' ? [operand.value] : []);
    const last = operands.at(-1);
    const names = operands.flatMap(operand => operand.kind === 'name' ? [operand.value] : []);
    operands = [];
    const value = (index: number): number => {
      const found = numbers[index];
      if (found === undefined) throw new UnreadablePage(`${operator.name} without its values`);
      return found;
    };
    const matrix = (): Matrix => [value(0), value(1), value(2), value(3), value(4), value(5)];
    const nextLine = (x: number, y: number): void => { pen = line = multiply([1, 0, 0, 1, x, y], line); };
    const show = (): void => {
      if (state.mode >= 4) letterClip = true;
      const { font, size, stretch } = state;
      if (!font || !size || !stretch) operator.shown = undefined;
      else operator.shown = { size, stretch, bytes: font.size };
      operator.operands.forEach((operand, index) => {
        if (operand.kind === 'number' && operator.name === 'TJ') pen = multiply([1, 0, 0, 1, -operand.value / 1000 * size * stretch, 0], pen);
        if (operand.kind !== 'string') return;
        if (font && !letters.has(font)) letters.set(font, new Map());
        const widths = font && letters.get(font);
        const marked = marks.reduce((found, mark) => mark.id >= 0 ? mark.id : found, -1);
        const add = (at: number, text: string, width: number, advance: number, refusal?: Refusal): void => {
          const from = multiply(multiply([1, 0, 0, 1, 0, state.rise], pen), state.matrix);
          const [x, y] = [from[4], from[5]];
          const [endX, endY] = apply(from, width, 0);
          const area = from[0] * from[3] - from[1] * from[2];
          const slanted = Math.abs(from[0] * from[2] + from[1] * from[3]) > 0.001 * Math.abs(area);
          const layer = marks.some(mark => mark.layer);
          const style = state.mode || !state.color || !state.alpha || !state.unmasked || !state.blend || slanted || area <= 0 || layer;
          // New text would show where the old text was cut off.
          const [midX, midY] = apply(from, width / 2, size * 0.3);
          const [low, high] = state.visible;
          const cut = midX < low[0] || midX > high[0] || midY < low[1] || midY > high[1];
          const why = state.mode === 3 || (cut && text.trim()) ? 'hidden' as const : refusal ?? (style ? 'style' as const : undefined);
          glyphs.push({
            operator: id, operand: index, at, text, x, y, endX, endY, size: Math.hypot(from[2], from[3]) * Math.abs(size), angle: Math.atan2(from[1], from[0]), advance,
            bold: font?.bold ?? false, color: state.color ?? [0, 0, 0], marked, clip: state.clip, block: marks.at(-1)?.block ?? -1, ...widths && { letters: widths }, ...why && { refusal: why },
          });
        };
        if (!font || !size || !stretch) {
          add(0, '\ufffd', 0, 0, 'unreadable');
          return;
        }
        for (let at = 0; at + font.size <= operand.value.length; at += font.size) {
          const code = font.size === 2 ? operand.value[at]! << 8 | operand.value[at + 1]! : operand.value[at]!;
          const width = font.width(code) / 1000 * size * stretch;
          const advance = width + (state.spacing + (font.size === 1 && code === 32 ? state.wordSpacing : 0)) * stretch;
          const text = font.text(code);
          if (text && plainLetter.test(text) && font.width(code) > 0) if (!widths!.has(text)) widths!.set(text, font.width(code) / 1000);
          add(at, text ?? '\ufffd', width, advance, text === undefined ? 'unreadable' : undefined);
          pen = multiply([1, 0, 0, 1, advance, 0], pen);
        }
      });
    };
    switch (operator.name) {
      case 'q': saved.push({ ...state }); break;
      case 'Q': state = saved.pop() ?? state; break;
      case 'cm': state.matrix = multiply(matrix(), state.matrix); break;
      case 'gs': {
        const dict = asDict(document, states?.get(key(names[0] ?? '')));
        if (dict?.has(key('Font'))) state.font = undefined;
        const [alpha, mask, modes] = [numberIn(document, dict?.get(key('ca'))), context.lookup(dict?.get(key('SMask'))), context.lookup(dict?.get(key('BM')))];
        const mode = modes instanceof PDFArray ? context.lookup(modes.asArray()[0]) : modes;
        // What a dictionary leaves out stays as it was.
        if (alpha !== undefined) state.alpha = alpha === 1;
        if (mask) state.unmasked = mask === key('None');
        if (mode) state.blend = mode === key('Normal') || mode === key('Compatible');
        break;
      }
      case 're': {
        const corners = [apply(state.matrix, value(0), value(1)), apply(state.matrix, value(0) + value(2), value(1) + value(3))];
        path.push(corners.flat().map(Math.round).join(' '));
        const others = [apply(state.matrix, value(0) + value(2), value(1)), apply(state.matrix, value(0), value(1) + value(3))] as const;
        points.push(...corners, ...others);
        shapes.push({ points: [corners[0]!, others[0], corners[1]!, others[1], corners[0]!], curved: false });
        break;
      }
      case 'm': case 'l': case 'c': case 'v': case 'y':
        path.push(String(id));
        if (operator.name === 'm' || !shapes.length) shapes.push({ points: [], curved: false });
        if (operator.name !== 'm' && operator.name !== 'l') shapes.at(-1)!.curved = true;
        for (let at = 0; at + 1 < numbers.length; at += 2) {
          const point = apply(state.matrix, numbers[at]!, numbers[at + 1]!);
          points.push(point);
          shapes.at(-1)!.points.push(point);
        }
        break;
      case 'h': {
        const drawnPoints = shapes.at(-1)?.points;
        if (drawnPoints?.length) drawnPoints.push(drawnPoints[0]!);
        break;
      }
      case 'W': case 'W*': clipping = true; break;
      case 'n': case 'f': case 'F': case 'f*': case 'S': case 's': case 'B': case 'B*': case 'b': case 'b*':
        if (clipping) {
          state.clip = path.join(';');
          const [[left, bottom], [right, top]] = boxAround(points);
          const [low, high] = state.visible;
          state.visible = [[Math.max(low[0], left), Math.max(low[1], bottom)], [Math.min(high[0], right), Math.min(high[1], top)]];
        }
        clipping = false;
        for (const rule of marks.some(mark => mark.off) ? [] : rulesOf(shapes, operator.name)) {
          // Only what is not cut off shows.
          const [low, high] = state.visible;
          const [[left, bottom], [right, top]] = boxAround(rule);
          if (right < low[0] || left > high[0] || top < low[1] || bottom > high[1]) continue;
          const [from, to] = rule;
          // Cutting a slanted line like this would turn it.
          if (Math.abs(from[0] - to[0]) > 0.01 && Math.abs(from[1] - to[1]) > 0.01) rules.push(rule);
          else rules.push(rule.map(([x, y]) => [Math.min(high[0], Math.max(low[0], x)), Math.min(high[1], Math.max(low[1], y))]) as Rule);
        }
        [path, points, shapes] = [[], [], []];
        break;
      case 'ET':
        if (letterClip) state.visible = boxAround([]); // Nothing is sure to show.
        letterClip = false;
        break;
      case 'BT': pen = line = [1, 0, 0, 1, 0, 0]; break;
      case 'Tf': state.font = fontOf(names[0] ?? ''); state.size = value(0); break;
      case 'Tc': state.spacing = value(0); break;
      case 'Tw': state.wordSpacing = value(0); break;
      case 'Tz': state.stretch = value(0) / 100; break;
      case 'TL': state.leading = value(0); break;
      case 'Ts': state.rise = value(0); break;
      case 'Tr': state.mode = value(0); break;
      case 'Td': nextLine(value(0), value(1)); break;
      case 'TD': state.leading = -value(1); nextLine(value(0), value(1)); break;
      case 'Tm': pen = line = matrix(); break;
      case 'T*': nextLine(0, -state.leading); break;
      case 'Tj': case 'TJ': show(); break;
      case '\'': nextLine(0, -state.leading); show(); break;
      case '"': state.wordSpacing = value(0); state.spacing = value(1); nextLine(0, -state.leading); show(); break;
      case 'g': state.kind = 'gray'; state.color = toRgb('gray', numbers); break;
      case 'rg': state.kind = 'rgb'; state.color = toRgb('rgb', numbers); break;
      case 'k': state.kind = 'cmyk'; state.color = toRgb('cmyk', numbers); break;
      case 'cs': {
        const kind = state.kind = colorKind(names[0] ?? '');
        state.color = kind && toRgb(kind, kind === 'cmyk' ? [0, 0, 0, 1] : Array<number>(parts[kind]).fill(0));
        break;
      }
      case 'sc': case 'scn': state.color = names.length ? undefined : toRgb(state.kind, numbers); break;
      case 'BMC': marks.push({ id: -1, block: id, layer: false }); break;
      case 'BDC': {
        const own = last?.kind === 'name' ? asDict(document, properties?.get(key(last.value))) : undefined;
        const layer = names[0] === 'OC';
        marks.push({ id: names.slice(1).some(name => name === 'ActualText' || name === 'Alt' || name === 'E') || ['ActualText', 'Alt', 'E'].some(name => own?.has(key(name))) ? id : -1, block: id, layer, off: layer && isOff(names[1] ?? '') });
        break;
      }
      case 'EMC': marks.pop(); break;
    }
  }
  return { content, operators, glyphs, lines: toLines(glyphs, rules, tagTexts(document)) };
}

/** Without spaces, to compare text that was written in different ways. */
export const squeezed = (text: string): string => text.replace(/[\s\u00a0\u200b]+/g, '');

const clean = (text: string): string => text
  .replace(/[\u00a0\t\r\n]/g, ' ').replace(/[\u200b\u00ad]/g, '')
  // Many programs write the vowel am as two characters, some with a space.
  .replace(/\u0e4d([\u0e48-\u0e4b]?)\u0e32/g, '$1\u0e33').replace(/ +(?=[\u0e31\u0e33-\u0e3a\u0e47-\u0e4e])/g, '');

const unclear = (text: string): boolean => !text || /[\0-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd\ufffe\uffff\ue000-\uf8ff]/.test(text);
const isMark = (text: string): boolean => /^[\u0e31\u0e33-\u0e3a\u0e47-\u0e4e\p{M}]/u.test(text);

/** Where a line is held when its text gets longer or shorter: lines below each other often share their right edge. */
export function alignmentOf(line: TextLine, lines: readonly TextLine[]): 'left' | 'right' {
  const [cos, sin] = [Math.cos(line.angle), Math.sin(line.angle)];
  const edges = ({ x, y, length }: TextLine): [number, number] => [x * cos + y * sin, x * cos + y * sin + length];
  const [start, end] = edges(line);
  let [left, right] = [0, 0];
  for (const other of lines) {
    if (other === line || Math.abs(other.angle - line.angle) > 0.01 || Math.abs(other.length - line.length) < 1.5) continue;
    const [otherStart, otherEnd] = edges(other);
    if (Math.abs(otherStart - start) < 1.5) left++;
    if (Math.abs(otherEnd - end) < 1.5) right++;
  }
  return right > left || (right === left && /^[\d.,\s()\-\u0e3f\u0e50-\u0e59%]+$/.test(line.text)) ? 'right' : 'left';
}

/** The straight lines that painting a path shows: its edges when drawn, or those of a filled shape that is as thin as a line. */
function rulesOf(shapes: Shape[], operator: string): Rule[] {
  if (operator === 'n') return [];
  const drawn = !/^f/i.test(operator);
  return shapes.flatMap(({ points, curved }, index) => {
    if (curved) return []; // Such as part of a drawing.
    // Filling closes every shape, "s" and "b" the last one.
    const closed = !drawn || (/^(s|b\*?)$/.test(operator) && index === shapes.length - 1) ? [...points, points[0]!] : points;
    const edges = closed.slice(1).map((point, at): Rule => [closed[at]!, point]).filter(rule => lengthOf(rule) > 0);
    if (!drawn && (edges.length !== 4 || Math.min(...edges.map(lengthOf)) >= 3)) return [];
    return edges.filter(rule => lengthOf(rule) > 2);
  });
}

/** Tells whether a line stands between two letters, and is about as high as they are. */
function bordersIn(rules: Rule[]): (from: Point, to: Point, angle: number, size: number) => boolean {
  // A drawing can have very many lines. In order of their place, only those between two words are looked at.
  const upright = new Map<number, { along: number; low: number; high: number }[]>();
  return (left, right, exact, size) => {
    // Scanned text can have a slightly different angle in each line.
    const angle = Math.round(exact * 1000) / 1000;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const [from, to] = [left, right].map(([x, y]) => x * cos + y * sin) as [number, number];
    const level = left[1] * cos - left[0] * sin;
    const [low, high] = [level + size * 0.1, level + size * 0.5];
    let list = upright.get(angle);
    if (!list) {
      list = rules.flatMap(rule => {
        const [[start, bottom], [end, top]] = rule.map(([x, y]) => [x * cos + y * sin, y * cos - x * sin]) as Rule;
        return Math.abs(start - end) < 1 ? [{ along: (start + end) / 2, low: Math.min(bottom, top), high: Math.max(bottom, top) }] : [];
      }).sort((a, b) => a.along - b.along);
      upright.set(angle, list);
    }
    let [first, last] = [0, list.length];
    while (first < last) {
      const middle = (first + last) >> 1;
      if (list[middle]!.along <= from) first = middle + 1;
      else last = middle;
    }
    for (; first < list.length && list[first]!.along < to; first++) if (list[first]!.low < low && list[first]!.high > high) return true;
    return false;
  };
}

/** Puts characters together into lines, the way a reader sees them. */
function toLines(glyphs: Glyph[], rules: Rule[], tags: string[]): TextLine[] {
  const borders = bordersIn(rules);
  const found: { glyphs: Glyph[]; cos: number; sin: number; ends: number[] }[] = [];
  for (const glyph of glyphs) {
    const belongs = ({ glyphs: own, cos, sin, ends }: (typeof found)[number]): boolean => {
      const first = own[0]!;
      if (Math.abs(first.angle - glyph.angle) > 0.01 || Math.abs(first.size - glyph.size) > first.size * 0.5) return false;
      // Each cell of a spreadsheet is cut off at its own border.
      if (own.at(-1)!.clip !== glyph.clip) return false;
      const off = (glyph.y - first.y) * cos - (glyph.x - first.x) * sin;
      const start = glyph.x * cos + glyph.y * sin;
      const last = own.at(-1)!;
      const gap = start - Math.max(...ends);
      // Words of a line can be far apart when it fills its column, but then the space between them is there or one operator shows both.
      const wide = last.operator === glyph.operator || /\s$/.test(last.text) || /^\s/.test(glyph.text);
      if (Math.abs(off) >= first.size * 0.35 || Math.abs(gap) >= first.size * (last.block !== glyph.block ? 0.35 : wide ? 1.2 : 0.6)) return false;
      // The border between two cells.
      return gap <= 0 || !borders([glyph.x - gap * cos, glyph.y - gap * sin], [glyph.x, glyph.y], first.angle, first.size);
    };
    let line: (typeof found)[number] | undefined;
    for (let at = found.length - 1; at >= 0 && !line; at--) if (belongs(found[at]!)) line = found[at];
    const [cos, sin] = [Math.cos(glyph.angle), Math.sin(glyph.angle)];
    const end = glyph.endX * cos + glyph.endY * sin;
    if (line) {
      line.glyphs.push(glyph);
      line.ends = [...line.ends.slice(-3), end];
    } else {
      found.push({ glyphs: [glyph], cos, sin, ends: [end] });
    }
  }
  return found.flatMap(({ glyphs: own, cos, sin }) => {
    let text = '';
    let before: Glyph | undefined;
    for (const glyph of own) {
      // Some programs only leave room where a space is.
      const gap = before ? (glyph.x - before.endX) * cos + (glyph.y - before.endY) * sin : 0;
      if (gap > glyph.size * 0.22 && !/\s$/.test(text) && !/^\s/.test(glyph.text) && !isMark(glyph.text)) text += ' ';
      text += unclear(glyph.text) ? '' : glyph.text;
      before = glyph;
    }
    text = clean(text).trim();
    const seen = own.filter(glyph => glyph.text.trim() || !glyph.text);
    const first = seen[0];
    if (!first) return [];
    const incomplete = own.some(glyph => unclear(glyph.text));
    if (!text && !incomplete) return [];
    const along = (x: number, y: number): number => x * cos + y * sin;
    const start = Math.min(...seen.map(glyph => along(glyph.x, glyph.y)));
    const end = Math.max(...seen.map(glyph => along(glyph.endX, glyph.endY)));
    const move = start - along(first.x, first.y);
    let refusal = own.find(glyph => glyph.refusal)?.refusal;
    const marked = new Set(own.map(glyph => glyph.marked).filter(id => id >= 0));
    if (!refusal && marked.size) {
      const inside = new Set(own);
      if (glyphs.some(glyph => marked.has(glyph.marked) && !inside.has(glyph))) refusal = 'shared';
    }
    const plain = squeezed(text);
    if (!refusal && plain.length > 3 && tags.some(tag => tag.includes(plain))) refusal = 'shared';
    return [{
      text, incomplete, x: first.x + move * cos, y: first.y + move * sin, length: end - start, angle: first.angle, size: first.size, bold: first.bold, color: first.color,
      glyphs: own, ...refusal && { refusal },
    }];
  });
}

const spoken = new Set([key('ActualText'), key('Alt'), key('E')]);

/** Text in the dictionaries of a file, with the name it has there. */
export function* textsOutsidePages(document: PDFDocument): Generator<{ spoken: boolean; text: string }> {
  function* walk(object: PDFObject, said: boolean): Generator<{ spoken: boolean; text: string }> {
    if (object instanceof PDFString || object instanceof PDFHexString) {
      try {
        yield { spoken: said, text: squeezed(clean(object.decodeText())) };
      } catch { /* Bytes, not text. */ }
    } else if (object instanceof PDFArray) {
      for (const item of object.asArray()) yield* walk(item, said);
    } else if (object instanceof PDFDict) {
      for (const [name, value] of object.entries()) yield* walk(value, spoken.has(name));
    } else if (object instanceof PDFRawStream) {
      yield* walk(object.dict, false);
      if (object.dict.get(key('Type')) !== key('Metadata')) return;
      try {
        yield { spoken: false, text: squeezed(clean(new TextDecoder().decode(decodePDFRawStream(object).decode()))) };
      } catch { /* It cannot be read by others either. */ }
    }
  }
  for (const [, object] of document.context.enumerateIndirectObjects()) yield* walk(object, false);
}

const tagTexts = (document: PDFDocument): string[] => [...textsOutsidePages(document)].filter(item => item.spoken).map(item => item.text);
