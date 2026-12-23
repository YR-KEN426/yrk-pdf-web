import { layText, naturalWidth, type Fonts } from '../thai/text-box';
import { lineHeight, type GroupContent, type Shape } from './overlays';
import type { StampDesign, StampShape } from './stamps';

type Box = readonly [left: number, bottom: number, right: number, top: number];

const curve = 0.5523; // Makes four curves look like a circle.

/** A rectangle with round corners. With corners as large as half its sides it is an ellipse. */
function round([left, bottom, right, top]: Box, x: number, y = x): Shape['steps'] {
  const [dx, dy] = [x * (1 - curve), y * (1 - curve)];
  return [
    ['M', left + x, bottom], ['L', right - x, bottom], ['C', right - dx, bottom, right, bottom + dy, right, bottom + y],
    ['L', right, top - y], ['C', right, top - dy, right - dx, top, right - x, top],
    ['L', left + x, top], ['C', left + dx, top, left, top - dy, left, top - y],
    ['L', left, bottom + y], ['C', left, bottom + dy, left + dx, bottom, left + x, bottom], ['Z'],
  ];
}

const inside = ([left, bottom, right, top]: Box, by: number): Box => [left + by, bottom + by, right - by, top - by];

/** The border, in points from the lower left corner. */
function border(shape: StampShape, width: number, height: number, certified: boolean): Shape[] {
  const stroke = certified ? 1.5 : 2;
  const outer = inside([0, 0, width, height], stroke / 2);
  const inner = inside(outer, 3);
  const ellipse = (box: Box): Shape['steps'] => round(box, (box[2] - box[0]) / 2, (box[3] - box[1]) / 2);
  const [left, bottom, right, top] = outer;
  switch (shape) {
    case 'ribbon': return [{ line: stroke, steps: [['M', left, top], ['L', right, top], ['L', right - 12, height / 2], ['L', right, bottom], ['L', left, bottom], ['L', left + 12, height / 2], ['Z']] }];
    case 'oval': case 'seal': return [{ line: stroke, steps: ellipse(outer) }, { line: 0.75, steps: ellipse(inner) }];
    case 'doubleBox': return [{ line: stroke, steps: round(outer, 3) }, { line: 0.75, steps: round(inner, 0) }];
    case 'box': return [{ line: stroke, steps: round(outer, certified ? 4 : 3) }];
  }
}

/** Makes shapes in points into parts of a width. */
const parted = (shapes: Shape[], width: number): Shape[] => shapes.map(({ steps, line }) => ({
  line: line! / width, steps: steps.map(([name, ...values]) => [name, ...values.map(value => value / width)] as unknown as Shape['steps'][number]),
}));

/** Lays a stamp out. Its size is in points. */
export function layStamp(design: StampDesign, fonts: Fonts): GroupContent {
  const { color, shape, certified = false, signature } = design;
  const name = design.text.trim();
  const texts = [
    ...name ? [{ text: name, size: certified ? 18 : 20, bold: true }] : [],
    ...design.details.map(line => line.trim()).filter(Boolean).map(text => ({ text, size: certified ? 9 : 10, bold: !certified })),
  ];
  const gap = certified ? 2 : 1;
  const rows: { content: GroupContent['parts'][number]['content']; width: number; height: number }[] = texts.map(({ text, size, bold }) => {
    const weight = bold ? 'bold' : 'regular';
    const own = naturalWidth(fonts[weight], text) + 0.001;
    return { content: layText(fonts, { text, weight, color, align: 'center' }, own), width: own * size, height: lineHeight(fonts[weight]) * size };
  });
  if (signature) {
    const ratio = 'shapes' in signature ? 1 / signature.height : signature.picture.width / signature.picture.height;
    const width = Math.min(140, 34 * ratio);
    rows.splice(name ? 1 : 0, 0, { content: 'shapes' in signature ? { ...signature, color } : signature, width, height: width / ratio });
  }
  const inner = { width: Math.max(30, ...rows.map(row => row.width)), height: Math.max(20, rows.reduce((sum, row) => sum + row.height, 0) + gap * Math.max(0, rows.length - 1)) };
  const across = Math.hypot(inner.width, inner.height) + 20;
  // Room for the border: a box needs a little, a round one needs the corners of the words inside it.
  const [width, height] = certified ? [inner.width + 20, inner.height + 12] : {
    box: [inner.width + 22, inner.height + 12], doubleBox: [inner.width + 28, inner.height + 18], ribbon: [inner.width + 46, inner.height + 16],
    oval: [inner.width * Math.SQRT2 + 12, inner.height * Math.SQRT2 + 8], seal: [across, across],
  }[shape] as [number, number];
  const parts: GroupContent['parts'][number][] = [
    { content: { shapes: parted(border(shape, width, height, certified), width), color, height: height / width }, x: 0, y: 0, width, height },
  ];
  let top = inner.height / 2;
  for (const row of rows) {
    parts.push({ ...row, x: 0, y: top - row.height / 2 });
    top -= row.height + gap;
  }
  return { parts, color, width, height, name: name || design.details.find(line => line.trim())?.trim() || '' };
}
