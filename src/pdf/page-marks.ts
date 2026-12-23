import type { PageViewport } from 'pdfjs-dist';
import { layText, loadFonts, naturalWidth, type Fonts } from '../thai/text-box';
import type { Overlay, TextContent } from './overlays';
import { lineHeight } from './overlays';

type Color = TextContent['color'];

/** What {date} and {file} stand for. Fixed when the user sets the text, so a file saved tomorrow does not change. */
interface Filled {
  readonly date: string;
  readonly file: string;
}

export interface Watermark extends Filled {
  readonly text: string;
  readonly color: Color;
  /** From 0 to 1. */
  readonly opacity: number;
  /** Degrees against the clock. */
  readonly angle: number;
  /** In points. 0 fits the page. */
  readonly size: number;
}

export const edges = ['headerLeft', 'headerCenter', 'headerRight', 'footerLeft', 'footerCenter', 'footerRight'] as const;
export type Edge = typeof edges[number];

export interface EdgeText extends Filled {
  readonly texts: Readonly<Record<Edge, string>>;
  readonly color: Color;
  readonly size: number;
  /** The number of the first page of the document. */
  readonly first: number;
}

/** Text on many pages that knows which page it is on. It stays upright and gets new numbers when pages are turned or moved. */
export interface PageMarks {
  readonly watermark?: Watermark;
  readonly edges?: EdgeText;
}

const mm = 72 / 25.4;
/** From the edge of the paper to a header or footer. */
const margin = 12 * mm;
/** The part of the page a fitted watermark takes. */
const fitShare = 0.8;
const maxFitted = 200;

/** One text on a page as it is shown. Points, from the top left corner to the middle of the text. */
export interface PlacedText {
  readonly content: TextContent;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly angle: number;
  readonly opacity: number;
}

export interface PageSpot {
  /** Zero-based. */
  readonly position: number;
  readonly total: number;
  readonly width: number;
  readonly height: number;
}

function fill(text: string, { date, file }: Filled, { position, total }: PageSpot, first: number): string {
  const values: Record<string, string> = { page: String(position + first), pages: String(total + first - 1), date, file };
  return text.replace(/\{(page|pages|date|file)\}/gi, (_, name: string) => values[name.toLowerCase()]!);
}

/** Ways to put words on up to four lines, each as even as it gets. */
function balanced(words: string[], measure: (text: string) => number): string[][] {
  if (words.length < 2 || words.length > 40) return [];
  const limits = new Set<number>();
  for (let start = 0; start < words.length; start++) {
    for (let end = start + 1; end <= words.length; end++) limits.add(measure(words.slice(start, end).join(' ')));
  }
  const widest = Math.max(...words.map(measure));
  const found: string[][] = [];
  for (const limit of [...limits].sort((a, b) => a - b)) {
    if (limit < widest) continue;
    const lines: string[] = [];
    for (const word of words) {
      const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (lines.length && measure(longer) <= limit) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    if (lines.length > 1 && lines.length <= 4 && !found.some(other => other.length === lines.length)) found.push(lines);
  }
  return found.sort((a, b) => a.length - b.length);
}

function placeWatermark(mark: Watermark, spot: PageSpot, fonts: Fonts): PlacedText[] {
  let text = fill(mark.text, mark, spot, 1).split(/\r\n|[\r\n]/).map(line => line.trim()).filter(Boolean).join('\n');
  if (!text) return [];
  const font = fonts.bold;
  const { angle, color, opacity } = mark;
  const [cos, sin] = [Math.abs(Math.cos(angle * Math.PI / 180)), Math.abs(Math.sin(angle * Math.PI / 180))];
  const fit = (candidate: string): number => {
    const width = naturalWidth(font, candidate);
    const height = candidate.split('\n').length * lineHeight(font);
    return Math.min(maxFitted, fitShare * spot.width / (width * cos + height * sin), fitShare * spot.height / (width * sin + height * cos));
  };
  let { size } = mark;
  if (!size) {
    size = fit(text);
    if (!text.includes('\n') && size < maxFitted) {
      const measured = new Map<string, number>();
      const measure = (part: string): number => {
        let width = measured.get(part);
        if (width === undefined) measured.set(part, width = naturalWidth(font, part));
        return width;
      };
      // Several lines must be clearly larger to be worth it.
      let best = size * 1.1;
      for (const lines of balanced(text.split(/\s+/), measure)) {
        const candidate = lines.join('\n');
        const candidateSize = fit(candidate);
        if (candidateSize <= best) continue;
        best = size = candidateSize;
        text = candidate;
      }
    }
  }
  const content = layText(fonts, { text, weight: 'bold', color, align: 'center' }, naturalWidth(font, text) + 0.001);
  return [{ content, x: spot.width / 2, y: spot.height / 2, size, angle, opacity }];
}

function placeEdges(mark: EdgeText, spot: PageSpot, fonts: Fonts): PlacedText[] {
  const { size, color } = mark;
  // A tiny page still gets its text.
  const [sideways, down] = [Math.min(margin, spot.width / 8), Math.min(margin, spot.height / 8)];
  const texts = Object.fromEntries(edges.map(edge => [edge, fill(mark.texts[edge], mark, spot, mark.first).trim()])) as Record<typeof edges[number], string>;
  const space = (spot.width - 2 * sideways) / size;
  /** How wide a text can be, in font sizes. Texts that would touch share the row in equal parts and get more lines. */
  const room = (row: 'header' | 'footer'): number => {
    const [left, center, right] = (['Left', 'Center', 'Right'] as const).map(side => naturalWidth(fonts.regular, texts[`${row}${side}`])) as [number, number, number];
    if (center ? !Math.max(left, right) || center / 2 + Math.max(left, right) + 1 <= space / 2 : !left || !right || left + right + 1 <= space) return space;
    const share = space / (center ? 3 : 2);
    return Math.max(share - 1, share / 2);
  };
  return edges.flatMap(edge => {
    const text = texts[edge];
    if (!text) return [];
    const align = edge.endsWith('Left') ? 'left' : edge.endsWith('Right') ? 'right' : 'center';
    const width = Math.min(naturalWidth(fonts.regular, text) + 0.001, room(edge.startsWith('header') ? 'header' : 'footer'));
    const content = layText(fonts, { text, weight: 'regular', color, align }, width);
    const height = content.lines.length * lineHeight(content.font) * size;
    const x = align === 'left' ? sideways + width * size / 2 : align === 'right' ? spot.width - sideways - width * size / 2 : spot.width / 2;
    return [{ content, x, y: edge.startsWith('header') ? down + height / 2 : spot.height - down - height / 2, size, angle: 0, opacity: 1 }];
  });
}

/** Where every text goes on one page. */
export function placeMarks({ watermark, edges: edge }: PageMarks, spot: PageSpot, fonts: Fonts): PlacedText[] {
  return [...watermark ? placeWatermark(watermark, spot, fonts) : [], ...edge ? placeEdges(edge, spot, fonts) : []];
}

/** The texts as overlays of a page. `viewport` shows the page the way the user turned it, at a scale of 1. */
export async function markOverlays(marks: PageMarks, viewport: PageViewport, position: number, total: number): Promise<Overlay[]> {
  const fonts = await loadFonts();
  // One unit of the page can be more than one point.
  const unit = Math.hypot(viewport.transform[0]!, viewport.transform[1]!);
  return placeMarks(marks, { position, total, width: viewport.width, height: viewport.height }, fonts).map(({ content, x, y, size, angle, opacity }) => {
    const [pageX, pageY] = viewport.convertToPdfPoint(x, y) as [number, number];
    const own = size / unit;
    return {
      content, x: pageX, y: pageY, width: content.width * own, height: content.lines.length * lineHeight(content.font) * own,
      turn: viewport.rotation, angle, opacity, repeated: true,
    };
  });
}
