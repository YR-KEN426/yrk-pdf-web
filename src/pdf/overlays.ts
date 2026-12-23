import type { FontWeight, TextFont } from '../thai/font';
import type { ShapedText } from '../thai/shape';
import { multiply, turnBy, type Matrix } from './matrix';
import type { Picture } from './pictures';

type Step = readonly ['M' | 'L', number, number] | readonly ['C', number, number, number, number, number, number] | readonly ['Z'];

export interface Shape {
  steps: readonly Step[];
  /** Width of the line, or nothing for a filled shape. */
  line?: number;
}

const bend = 0.5523 * 0.42; // Makes four curves look like a circle.
const box: Step[] = [['M', 0.08, 0.08], ['L', 0.92, 0.08], ['L', 0.92, 0.92], ['L', 0.08, 0.92], ['Z']];

/** Shapes in a square of 1 by 1, with y going up. */
export const symbols = {
  check: [{ steps: [['M', 0.12, 0.48], ['L', 0.38, 0.2], ['L', 0.88, 0.8]], line: 0.13 }],
  cross: [{ steps: [['M', 0.16, 0.16], ['L', 0.84, 0.84], ['M', 0.16, 0.84], ['L', 0.84, 0.16]], line: 0.13 }],
  box: [{ steps: box, line: 0.08 }],
  checkedBox: [{ steps: box, line: 0.08 }, { steps: [['M', 0.26, 0.49], ['L', 0.43, 0.3], ['L', 0.74, 0.69]], line: 0.1 }],
  dot: [{ steps: [
    ['M', 0.92, 0.5], ['C', 0.92, 0.5 + bend, 0.5 + bend, 0.92, 0.5, 0.92], ['C', 0.5 - bend, 0.92, 0.08, 0.5 + bend, 0.08, 0.5],
    ['C', 0.08, 0.5 - bend, 0.5 - bend, 0.08, 0.5, 0.08], ['C', 0.5 + bend, 0.08, 0.92, 0.5 - bend, 0.92, 0.5], ['Z'],
  ] }],
  star: [{ steps: [...Array.from({ length: 10 }, (_, index): Step => {
    const angle = Math.PI / 2 + index * Math.PI / 5;
    const radius = index % 2 ? 0.19 : 0.48;
    return [index ? 'L' : 'M', 0.5 + radius * Math.cos(angle), 0.47 + radius * Math.sin(angle)];
  }), ['Z']] }],
} satisfies Record<string, Shape[]>;

export type SymbolName = keyof typeof symbols;

export interface PictureContent {
  readonly picture: Picture;
  /** For the screen only. */
  readonly bitmap: ImageBitmap;
}

export interface SymbolContent {
  readonly symbol: SymbolName;
  /** Red, green and blue, from 0 to 1. */
  readonly color: readonly [number, number, number];
}

/** Something drawn by hand, such as a signature. Sizes are parts of its width. */
export interface DrawnContent {
  readonly shapes: readonly Shape[];
  readonly color: SymbolContent['color'];
  readonly height: number;
}

export const shapesOf = (content: SymbolContent | DrawnContent): readonly Shape[] => 'shapes' in content ? content.shapes : symbols[content.symbol];

/** Text in a box. Its sizes are parts of the font size, so the size of the overlay says how large the letters are. */
export interface TextContent {
  /** As typed. */
  readonly text: string;
  readonly weight: FontWeight;
  readonly font: TextFont;
  readonly color: SymbolContent['color'];
  readonly align: 'left' | 'center' | 'right';
  readonly width: number;
  readonly lines: readonly ShapedText[];
}

/** Several things that move together, such as the border and the words of a stamp. */
export interface GroupContent {
  readonly parts: readonly {
    readonly content: PictureContent | SymbolContent | DrawnContent | TextContent;
    /** The middle, from the middle of the group with y going up. In the same units as the size of the group. */
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }[];
  readonly color: SymbolContent['color'];
  readonly width: number;
  readonly height: number;
  /** What it says, for a screen reader. */
  readonly name: string;
}

/** The same in another color. Pictures keep theirs. */
export function recolored<T extends Overlay['content']>(content: T, color: SymbolContent['color']): T {
  if ('bitmap' in content) return content;
  if ('parts' in content) return { ...content, color, parts: content.parts.map(part => ({ ...part, content: recolored(part.content, color) })) };
  return { ...content, color };
}

/** Something put on top of a page. */
export interface Overlay {
  readonly content: PictureContent | SymbolContent | DrawnContent | TextContent | GroupContent;
  /** The middle, in the page's own points before the page is turned. */
  readonly x: number;
  readonly y: number;
  /** Size in points, the way it looked when it was put there. */
  readonly width: number;
  readonly height: number;
  /** How far the page was turned then. It stands straight at that turn, and turns with the page after that. */
  readonly turn: number;
  /** A slant on top of that, against the clock. */
  readonly angle?: number;
  /** From 0 to 1. */
  readonly opacity?: number;
  /** The same on many pages, such as a page number. Not part of what the page says. */
  readonly repeated?: boolean;
}

/** From the middle of the overlay to the page. */
export const place = ({ x, y, turn, angle = 0 }: Overlay): Matrix => multiply(turnBy(turn + angle), [1, 0, 0, 1, x, y]);

/** From a square of 1 by 1 to a box around the middle. */
export const boxed = (width: number, height: number): Matrix => [width, 0, 0, height, -width / 2, -height / 2];

/** The same for shapes, which are as large as the box is wide in both directions. */
export const scaled = (width: number, height: number): Matrix => [width, 0, 0, width, -width / 2, -height / 2];

/** Characters the font does not have. */
export const missingIn = ({ lines }: TextContent): string[] => [...new Set(lines.flatMap(line => line.missing))];

export const lineHeight = ({ ascent, descent, unitsPerEm }: TextFont): number => (ascent - descent) / unitsPerEm;

/** Where the baseline of each line starts, from the middle of the box, in parts of the font size. */
export function linePlaces({ lines, font, width, align }: TextContent): [number, number][] {
  const height = lineHeight(font);
  return lines.map((line, index) => [
    -width / 2 + (align === 'left' ? 0 : (width - line.width) / (align === 'center' ? 2 : 1)),
    (lines.length / 2 - index) * height - font.ascent / font.unitsPerEm,
  ]);
}

const outlines = new WeakMap<TextFont, Map<number, Path2D>>();

function drawText(context: CanvasRenderingContext2D, content: TextContent, width: number): void {
  const { font, lines, color } = content;
  let shapes = outlines.get(font);
  if (!shapes) outlines.set(font, shapes = new Map());
  const size = width / content.width;
  const em = size / font.unitsPerEm;
  const places = linePlaces(content);
  // One shape for all letters: see-through letters that touch must not get darker there.
  const all = new Path2D();
  lines.forEach(({ glyphs }, index) => {
    let [pen, base] = places[index]!;
    for (const { id, x, y, advance } of glyphs) {
      let shape = shapes.get(id);
      if (!shape) shapes.set(id, shape = new Path2D(font.shaper.glyphToPath(id)));
      all.addPath(shape, { a: em, d: em, e: (pen + x) * size, f: (base + y) * size });
      pen += advance;
    }
  });
  context.fillStyle = cssColor(color);
  context.fill(all);
}

const cssColor = (color: SymbolContent['color']): string => `rgb(${color.map(part => Math.round(part * 255)).join(' ')})`;

/** Draws the content around the middle, with y going up. */
export function drawContent(context: CanvasRenderingContext2D, content: Overlay['content'], width: number, height: number): void {
  if ('lines' in content) {
    drawText(context, content, width);
    return;
  }
  if ('parts' in content) {
    const size = width / content.width;
    for (const part of content.parts) {
      context.save();
      context.translate(part.x * size, part.y * size);
      drawContent(context, part.content, part.width * size, part.height * size);
      context.restore();
    }
    return;
  }
  context.transform(...('bitmap' in content ? boxed : scaled)(width, height));
  if ('bitmap' in content) {
    context.save();
    context.transform(1, 0, 0, -1, 0, 1);
    context.imageSmoothingQuality = 'high';
    context.drawImage(content.bitmap, 0, 0, 1, 1);
    context.restore();
    return;
  }
  context.fillStyle = context.strokeStyle = cssColor(content.color);
  context.lineCap = context.lineJoin = 'round';
  for (const { steps, line } of shapesOf(content)) {
    context.beginPath();
    for (const step of steps) {
      if (step[0] === 'M') context.moveTo(step[1], step[2]);
      else if (step[0] === 'L') context.lineTo(step[1], step[2]);
      else if (step[0] === 'C') context.bezierCurveTo(step[1], step[2], step[3], step[4], step[5], step[6]);
      else context.closePath();
    }
    if (line) {
      context.lineWidth = line;
      context.stroke();
    } else {
      context.fill();
    }
  }
}

/** Draws on a page already on the canvas. `transform` is the one of the viewport the page was drawn with. */
export function drawOverlays(context: CanvasRenderingContext2D, transform: number[], overlays: readonly Overlay[]): void {
  for (const overlay of overlays) {
    context.save();
    context.setTransform(...transform as [number, number, number, number, number, number]);
    context.transform(...place(overlay));
    context.globalAlpha = overlay.opacity ?? 1;
    drawContent(context, overlay.content, overlay.width, overlay.height);
    context.restore();
  }
}
