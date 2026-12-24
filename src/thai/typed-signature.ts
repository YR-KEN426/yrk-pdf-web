import type { DrawnContent, Shape } from '../pdf/overlays';
import { loadFont, type TextFont } from './font';
import { shapeText } from './shape';

export interface TypedSignature {
  /** Nothing when there is nothing to see. */
  readonly content: DrawnContent | undefined;
  /** Characters the font does not have. */
  readonly missing: readonly string[];
}

type Step = Shape['steps'][number];

/** Reads the outline of a letter: absolute places, with y going up. */
function outline(path: string, x: number, y: number, em: number): Step[] {
  const steps: Step[] = [];
  let [fromX, fromY] = [0, 0];
  for (const [, name, rest] of path.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const v = (rest!.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map((value, index) => Number(value) / em + (index % 2 ? y : x)) as [number, number, number, number, number, number];
    if (name === 'Z') steps.push(['Z']);
    else if (name === 'C') steps.push(['C', ...v]);
    else if (name === 'Q') {
      const third = (end: number, middle: number): number => end + (middle - end) * 2 / 3;
      steps.push(['C', third(fromX, v[0]), third(fromY, v[1]), third(v[2], v[0]), third(v[3], v[1]), v[2], v[3]]);
    } else steps.push([name as 'M' | 'L', v[0], v[1]]);
    if (name !== 'Z') [fromX, fromY] = v.slice(-2) as [number, number];
  }
  return steps;
}

/** Turns a name into the outlines of its letters, cut to what is drawn. */
export function typedSignature(font: TextFont, name: string, color: DrawnContent['color']): TypedSignature {
  const { glyphs, missing } = shapeText(font, name.trim());
  const letters: Step[][] = [];
  let pen = 0;
  for (const { id, x, y, advance } of glyphs) {
    const steps = outline(font.shaper.glyphToPath(id), pen + x, y, font.unitsPerEm);
    if (steps.length) letters.push(steps);
    pen += advance;
  }
  let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const step of letters.flat()) {
    for (let index = 1; index < step.length; index += 2) {
      const [x, y] = [step[index] as number, step[index + 1] as number];
      [left, bottom, right, top] = [Math.min(left, x), Math.min(bottom, y), Math.max(right, x), Math.max(top, y)];
    }
  }
  const size = right - left;
  if (!(size > 0) || missing.length) return { content: undefined, missing };
  const fit = (step: Step): Step => step.map((value, index) => index ? ((value as number) - (index % 2 ? left : bottom)) / size : value) as unknown as Step;
  return { content: { shapes: letters.map(steps => ({ steps: steps.map(fit) })), color, height: (top - bottom) / size }, missing };
}

/** Loads the handwriting font. */
export async function loadTypedSignature(): Promise<(name: string, color: DrawnContent['color']) => TypedSignature> {
  const font = await loadFont('handwriting');
  return (name, color) => typedSignature(font, name, color);
}
