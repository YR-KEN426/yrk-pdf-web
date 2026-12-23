import type { DrawnContent, Shape } from './overlays';

/** A place the pen went, in units of the drawing area with y going down, and how wide the line is there. */
export interface InkPoint {
  readonly x: number;
  readonly y: number;
  readonly line: number;
}

/** Makes smooth lines from the places a pen went, cut to what was drawn. Gives nothing for an empty drawing. */
export function drawnFrom(strokes: readonly (readonly InkPoint[])[], color: DrawnContent['color']): DrawnContent | undefined {
  const points = strokes.flat();
  if (!points.length) return undefined;
  const left = Math.min(...points.map(({ x, line }) => x - line / 2));
  const right = Math.max(...points.map(({ x, line }) => x + line / 2));
  const top = Math.min(...points.map(({ y, line }) => y - line / 2));
  const bottom = Math.max(...points.map(({ y, line }) => y + line / 2));
  const size = right - left;
  const at = ({ x, y }: { x: number; y: number }): [number, number] => [(x - left) / size, (bottom - y) / size];
  const middle = (a: InkPoint, b: InkPoint): { x: number; y: number } => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const shapes: Shape[] = [];
  for (const stroke of strokes) {
    const [first] = stroke;
    if (!first) continue;
    let from: { x: number; y: number } = first;
    let open: { steps: Shape['steps'][number][]; line: number } | undefined;
    const go = (step: Shape['steps'][number], line: number): void => {
      if (!open || Math.abs(open.line - line) > 1e-6) shapes.push(open = { steps: [['M', ...at(from)]], line });
      open.steps.push(step);
    };
    // A dot. Without any length some programs draw nothing.
    if (stroke.length === 1) go(['L', ...at({ x: first.x + size / 10_000, y: first.y })], first.line / size);
    for (let index = 1; index < stroke.length; index++) {
      const [before, point] = [stroke[index - 1]!, stroke[index]!];
      const to = index === stroke.length - 1 ? point : middle(before, point);
      // From middle to middle, bent towards the point between them.
      const bend = (end: { x: number; y: number }): { x: number; y: number } => ({ x: end.x + (before.x - end.x) * 2 / 3, y: end.y + (before.y - end.y) * 2 / 3 });
      if (index === stroke.length - 1 && index > 1) {
        const last = middle(before, point);
        go(['C', ...at(bend(from)), ...at(bend(last)), ...at(last)], before.line / size);
        from = last;
        go(['L', ...at(point)], point.line / size);
      } else {
        go(index === 1 ? ['L', ...at(to)] : ['C', ...at(bend(from)), ...at(bend(to)), ...at(to)], before.line / size);
      }
      from = to;
    }
  }
  return { shapes, color, height: (bottom - top) / size };
}
