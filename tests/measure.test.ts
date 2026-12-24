import { PDFDocument, PDFName, PDFRef, PDFString } from '@cantoo/pdf-lib';
import { expect, test } from 'vitest';
import { distance, readable, scaleFor, scalesOf, type Scale } from '../src/cad/measure';

const scale = (name: string, box: Scale['box'], mm = 1): Scale => ({ name, ratio: '1:1', box, mm });

test('reads the scales of a page, by the exact factor', async () => {
  const document = await PDFDocument.create();
  const { context } = document;
  const viewport = (BBox: number[], measure: object) => ({ Type: 'Viewport', BBox, Name: PDFString.of('Plan'), Measure: { Type: 'Measure', ...measure } });
  const x = (C: number, U: string) => [{ C, U: PDFString.of(U) }];
  const page = document.addPage([600, 400]);
  page.node.set(PDFName.of('VP'), context.obj([
    viewport([600, 400, 0, 0], { Subtype: 'RL', R: PDFString.of('1:50'), X: x(17.6389, 'mm') }),
    viewport([0, 0, 100, 100], { X: x(0.5, 'ft') }),
    viewport([0, 0, 100, 100], { Subtype: 'GEO', X: x(1, 'mm') }),
    viewport([0, 0, 100, 100], { Subtype: 'RL', X: x(1, 'mm'), Y: x(2, 'mm') }),
    viewport([0, 0, 100, 100], { Subtype: 'RL', X: x(1, 'parsec') }),
    viewport([0, 0, 100, 100], { Subtype: 'RL', X: x(0, 'mm') }),
    viewport([0, 0, 100], { Subtype: 'RL', X: x(1, 'mm') }),
    viewport([10, 0, 10, 100], { Subtype: 'RL', X: x(1, 'mm') }),
    PDFRef.of(9999), 12, // Damaged entries.
  ] as never));
  document.addPage([600, 400]);
  const read = await PDFDocument.load(await document.save());
  expect(scalesOf(read, 0)).toEqual([
    { name: 'Plan', ratio: '1:50', box: [0, 0, 600, 400], mm: 17.6389 },
    { name: 'Plan', ratio: '', box: [0, 0, 100, 100], mm: 0.5 * 304.8 },
    // Parts whose scale cannot be read stay, so the scale around them is not used for them.
    ...Array.from({ length: 4 }, () => ({ name: 'Plan', ratio: '', box: [0, 0, 100, 100], mm: undefined })),
  ]);
  expect(scalesOf(read, 1)).toEqual([]);
});

test('knows every unit of length that programs write', async () => {
  const document = await PDFDocument.create();
  const units = { mm: 1, cm: 10, m: 1000, km: 1e6, in: 25.4, ft: 304.8, yd: 914.4, mi: 1_609_344 };
  document.addPage().node.set(PDFName.of('VP'), document.context.obj(Object.keys(units).map(unit => (
    { BBox: [0, 0, 9, 9], Measure: { X: [{ C: 1, U: PDFString.of(unit) }] } }))) as never);
  expect(scalesOf(document, 0).map(({ mm }) => mm)).toEqual(Object.values(units));
});

test('takes the scale of the part both ends are in', () => {
  const sheet = scale('sheet', [0, 0, 400, 300]);
  const left = scale('left', [10, 10, 200, 200]);
  const right = scale('right', [210, 10, 390, 200]);
  const over = scale('over', [150, 150, 300, 290]);
  const all = [sheet, left, right];
  expect(scaleFor(all, [20, 20], [190, 190])).toBe(left);
  expect(scaleFor(all, [220, 20], [380, 190])).toBe(right);
  expect(scaleFor(all, [5, 5], [395, 295])).toBe(sheet);
  expect(scaleFor(all, [20, 20], [220, 20])).toBe('across');
  expect(scaleFor(all, [5, 5], [20, 20])).toBe('across');
  // Which of two parts that lie over each other is meant cannot be known.
  expect(scaleFor([...all, over], [160, 160], [170, 170])).toBe('across');
  // Also when it only cuts the smallest of three.
  const small = scale('small', [140, 140, 170, 170]);
  expect(scaleFor([sheet, left, small, scale('cut', [160, 100, 400, 200])], [165, 165], [168, 168])).toBe('across');
  // Two parts in the same place: only with the same scale it is clear.
  expect(scaleFor([sheet, left, { ...left, mm: 2 }], [20, 20], [30, 30])).toBe('across');
  expect(scaleFor([sheet, left, { ...left, mm: undefined }], [20, 20], [30, 30])).toBe('across');
  expect(scaleFor([sheet, left, { ...left }], [20, 20], [30, 30])).toBe(left);
  expect(scaleFor([left], [300, 20], [310, 20])).toBeUndefined();
  expect(scaleFor([], [0, 0], [1, 1])).toBeUndefined();
});

test('writes lengths as people read them', () => {
  expect(distance([0, 0], [3, 4])).toBe(5);
  expect(readable(12.345)).toEqual({ value: '12.3', unit: 'mm' });
  expect(readable(999.9)).toEqual({ value: '999.9', unit: 'mm' });
  expect(readable(999.97)).toEqual({ value: '1.000', unit: 'm' });
  expect(readable(6000)).toEqual({ value: '6.000', unit: 'm' });
});
