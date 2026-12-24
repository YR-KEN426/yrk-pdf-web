import { PDFHexString, PDFName, PDFNumber, PDFString, type PDFDocument } from '@cantoo/pdf-lib';
import { asDict, asItems, key } from '../pdf/objects';

export type Point = readonly [x: number, y: number];

/** A part of a page where lengths have one scale. */
export interface Scale {
  readonly name: string;
  /** Such as 1:50, as the file has it. */
  readonly ratio: string;
  /** Left, bottom, right and top, in units of the page. */
  readonly box: readonly [number, number, number, number];
  /** Real millimetres for one unit of the page. Undefined when the file does not say it in a way that is understood here. */
  readonly mm: number | undefined;
}

const millimetres: Record<string, number> = { mm: 1, cm: 10, m: 1000, km: 1_000_000, in: 25.4, '"': 25.4, ft: 304.8, "'": 304.8, yd: 914.4, mi: 1_609_344 };

/** The scales a PDF has for a page. Programs for drawings write them, and so does the converter here. */
export function scalesOf(document: PDFDocument, index: number): Scale[] {
  const lookup = (dict: ReturnType<typeof asDict>, name: string): unknown => { const value = dict?.get(key(name)); return value && document.context.lookup(value); };
  const text = (value: unknown): string => value instanceof PDFString || value instanceof PDFHexString ? value.decodeText().trim() : '';
  return asItems(document, document.getPage(index).node.get(key('VP'))).flatMap(item => {
    const viewport = asDict(document, item);
    if (!viewport) return [];
    const measure = asDict(document, viewport.get(key('Measure')));
    const kind = lookup(measure, 'Subtype');
    // Maps have other kinds of measures. One with its own scale upwards does not fit a single number.
    const plain = !(kind instanceof PDFName && kind !== key('RL')) && !measure?.has(key('Y'));
    // The ratio is rounded and only for people. This factor goes from units of the page to real ones.
    const format = asDict(document, asItems(document, measure?.get(key('X')))[0]);
    const factor = lookup(format, 'C');
    const mm = plain && factor instanceof PDFNumber ? factor.asNumber() * (millimetres[text(lookup(format, 'U')).toLowerCase()] ?? NaN) : NaN;
    const corners = asItems(document, viewport.get(key('BBox'))).map(value => { const side = document.context.lookup(value); return side instanceof PDFNumber ? side.asNumber() : NaN; });
    if (corners.length !== 4 || !corners.every(Number.isFinite)) return [];
    const [a, b, c, d] = corners as [number, number, number, number];
    if (a === c || b === d) return []; // Nothing can be in it.
    return [{ name: text(lookup(viewport, 'Name')), ratio: text(lookup(measure, 'R')), box: [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)] as const,
      // The part stays without its scale too, or the one around it would be used there.
      mm: mm > 0 && Number.isFinite(mm) ? mm : undefined }];
  });
}

const area = ({ box }: Scale): number => (box[2] - box[0]) * (box[3] - box[1]);
const inside = ({ box }: Scale, [x, y]: Point): boolean => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];

/** The smallest part around a point. `mixed` when parts lie over each other there, so none of them is sure. */
function partAt(scales: readonly Scale[], point: Point): Scale | 'mixed' | undefined {
  const [first, ...others] = scales.filter(scale => inside(scale, point)).sort((one, other) => area(one) - area(other));
  if (!first) return undefined;
  // Two parts of the same size with different scales leave it open, too.
  return others.every(other => (area(other) > area(first) || other.mm === first.mm) && inside(other, [first.box[0], first.box[1]]) && inside(other, [first.box[2], first.box[3]])) ? first : 'mixed';
}

/** The scale for a line. `across` when its ends are in parts of the page that do not belong together. */
export function scaleFor(scales: readonly Scale[], from: Point, to: Point): Scale | 'across' | undefined {
  const [start, end] = [partAt(scales, from), partAt(scales, to)];
  return start === 'mixed' || start !== end ? 'across' : start;
}

export const distance = (from: Point, to: Point): number => Math.hypot(to[0] - from[0], to[1] - from[1]);

/** A length as people read it: metres from one metre on. */
export function readable(mm: number): { value: string; unit: 'mm' | 'm' } {
  // What rounds up to a metre is one.
  return mm < 999.95 ? { value: mm.toFixed(1), unit: 'mm' } : { value: (mm / 1000).toFixed(3), unit: 'm' };
}
