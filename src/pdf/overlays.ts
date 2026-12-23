import { multiply, quarterTurn, type Matrix } from './matrix';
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

/** Something put on top of a page. */
export interface Overlay {
  readonly content: PictureContent | SymbolContent;
  /** The middle, in the page's own points before the page is turned. */
  readonly x: number;
  readonly y: number;
  /** Size in points, the way it looked when it was put there. */
  readonly width: number;
  readonly height: number;
  /** How far the page was turned then. It stands straight at that turn, and turns with the page after that. */
  readonly turn: number;
}

/** From a square of 1 by 1 to the page. */
export function place({ x, y, width, height, turn }: Overlay): Matrix {
  return multiply(multiply([width, 0, 0, height, -width / 2, -height / 2], quarterTurn(turn)), [1, 0, 0, 1, x, y]);
}

/** Draws the content in a square of 1 by 1, with y going up. */
export function drawContent(context: CanvasRenderingContext2D, content: Overlay['content']): void {
  if ('bitmap' in content) {
    context.save();
    context.transform(1, 0, 0, -1, 0, 1);
    context.imageSmoothingQuality = 'high';
    context.drawImage(content.bitmap, 0, 0, 1, 1);
    context.restore();
    return;
  }
  const color = `rgb(${content.color.map(part => Math.round(part * 255)).join(' ')})`;
  context.fillStyle = context.strokeStyle = color;
  context.lineCap = context.lineJoin = 'round';
  for (const { steps, line } of symbols[content.symbol] as Shape[]) {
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
    drawContent(context, overlay.content);
    context.restore();
  }
}
