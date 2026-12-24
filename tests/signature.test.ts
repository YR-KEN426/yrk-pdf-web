import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { drawnFrom } from '../src/pdf/ink';
import { keepInk, type Ink } from '../src/pdf/signature-photo';
import { readFont } from '../src/thai/font';
import { typedSignature } from '../src/thai/typed-signature';

/** A photo of paper that gets darker to the right, with a blue line of 6 pixels, a small mark above it and specks of dust. */
function photo(line = true): Ink {
  const [width, height] = [400, 200];
  const pixels = new Uint8ClampedArray(width * height * 4);
  const put = (x: number, y: number, ...color: number[]): void => { pixels.set([...color, 255], (y * width + x) * 4); };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const paper = 240 - x * 0.3; put(x, y, paper, paper, paper); }
  if (line) {
    for (let x = 80; x < 320; x++) for (let y = 100; y < 106; y++) put(x, y, 20, 30, 110);
    for (const [x, y] of [[200, 95], [201, 95]] as const) put(x, y, 20, 30, 110); // A vowel mark.
  }
  put(10, 10, 60, 60, 60);
  return { pixels, width, height };
}

test('takes the paper and its shadow away and keeps the ink', () => {
  const cut = keepInk(photo())!;
  expect([cut.width, cut.height]).toEqual([240, 11]); // Cut to the line and the mark. The speck in the corner is gone.
  const at = (x: number, y: number) => [...cut.pixels.subarray((y * cut.width + x) * 4, (y * cut.width + x) * 4 + 4)];
  expect(at(10, 8)[3]).toBe(255);
  expect(at(230, 8)[3]).toBe(255);
  expect(at(120, 0)[3]).toBeGreaterThan(200);
  expect(at(50, 0)[3]).toBe(0);
  const [red, , blue] = at(100, 8) as [number, number, number];
  expect(blue).toBeGreaterThan(red * 3);
});

test('keeps the middle of a thick pen line', () => {
  const { pixels, width, height } = photo(false);
  for (let x = 80; x < 320; x++) for (let y = 90; y < 114; y++) pixels.set([20, 30, 110, 255], (y * width + x) * 4);
  const cut = keepInk({ pixels, width, height })!;
  expect([cut.width, cut.height]).toEqual([240, 24]);
  expect(cut.pixels.filter((_, index) => index % 4 === 3).every(alpha => alpha === 255)).toBe(true);
});

test('finds nothing on plain paper or in a dark picture', () => {
  expect(keepInk(photo(false))).toBeUndefined();
  const dark = photo();
  for (let index = 0; index < dark.pixels.length; index += 4) if ((index / 4) % 3) dark.pixels.set([0, 0, 0], index);
  expect(keepInk(dark)).toBeUndefined();
});

test('makes smooth lines that fill their box', () => {
  const line = 4;
  const drawn = drawnFrom([[{ x: 100, y: 50, line }, { x: 150, y: 20, line }, { x: 200, y: 50, line }, { x: 250, y: 80, line }], [{ x: 180, y: 90, line }]], [0, 0, 0])!;
  expect(drawn.height).toBeCloseTo(74 / 154);
  expect(drawn.shapes).toHaveLength(2);
  const [first, dot] = drawn.shapes as [typeof drawn.shapes[0], typeof drawn.shapes[0]];
  expect(first.steps.map(([name]) => name).join('')).toBe('MLCCL');
  expect(dot.steps.map(([name]) => name).join('')).toBe('ML');
  const [start, end] = [first.steps[0]!.slice(1), first.steps.at(-1)!.slice(1)] as [number[], number[]];
  expect(start.map(value => value * 154).map(Math.round)).toEqual([2, 42]);
  expect(end.map(value => value * 154).map(Math.round)).toEqual([152, 12]);
  expect(drawnFrom([], [0, 0, 0])).toBeUndefined();
  // A pen that changes pressure draws parts that touch.
  const pressed = drawnFrom([[{ x: 0, y: 0, line: 2 }, { x: 10, y: 0, line: 2 }, { x: 20, y: 0, line: 4 }, { x: 30, y: 0, line: 4 }]], [0, 0, 0])!;
  pressed.shapes.forEach((shape, index) => {
    const before = pressed.shapes[index - 1]?.steps.at(-1);
    if (before) expect(shape.steps[0]!.slice(1)).toEqual(before.slice(-2));
  });
});

test('writes a name as outlines that fill their box', () => {
  const font = readFont('Charm-Regular', new Uint8Array(readFileSync('src/assets/fonts/Charm-Regular.ttf')));
  for (const name of ['สมชาย ตัวอย่างดี', 'ปิ่น น้ำผึ้ง', 'Somchai T.']) {
    const { content, missing } = typedSignature(font, ` ${name} `, [0, 0, 0]);
    expect(missing).toEqual([]);
    const points = content!.shapes.flatMap(shape => shape.steps).flatMap(([, ...values]) => Array.from({ length: values.length / 2 }, (_, index) => [values[index * 2]!, values[index * 2 + 1]!] as const));
    const range = (axis: 0 | 1) => [Math.min(...points.map(point => point[axis])), Math.max(...points.map(point => point[axis]))];
    expect(range(0)).toEqual([0, 1]);
    expect(range(1)[0]).toBe(0);
    expect(range(1)[1]).toBeCloseTo(content!.height);
    expect(content!.shapes.every(({ steps, line }) => !line && steps[0]![0] === 'M' && steps.at(-1)![0] === 'Z')).toBe(true);
  }
  expect(typedSignature(font, '  ', [0, 0, 0])).toEqual({ content: undefined, missing: [] });
  expect(typedSignature(font, 'สม漢', [0, 0, 0])).toEqual({ content: undefined, missing: ['漢'] });
});
