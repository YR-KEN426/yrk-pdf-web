import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { converterProblem, drawingKind, drawingLimits } from '../src/cad/drawing';
import type { CadText } from '../src/cad/messages';
import { textMatrix } from '../src/cad/texts';
import en from '../src/i18n/en.json';
import th from '../src/i18n/th.json';
import source from '../vendor/cad/SOURCE.json';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

test('recognizes drawings by what is in them', () => {
  expect(drawingKind('plan.dwg', bytes('AC1032\0\0'))).toBe('dwg');
  expect(drawingKind('renamed.pdf', bytes('AC1012\0\0'))).toBe('dwg');
  expect(drawingKind('plan.dwg', bytes('AC1009\0\0'))).toBe('old');
  expect(drawingKind('plan.dwg', bytes('AC2.10\0\0'))).toBe('old');
  expect(drawingKind('plan.dwg', bytes('AC1.2\0\0\0'))).toBe('old');
  expect(drawingKind('PLAN.DXF', bytes('  0\nSECTION'))).toBe('dxf');
  expect(drawingKind('plan.dwg', bytes('%PDF-1.7'))).toBeUndefined();
  expect(drawingKind('plan.pdf', bytes('%PDF-1.7'))).toBeUndefined();
});

test('tells a full memory from a bad drawing', () => {
  expect(converterProblem('Arg_OutOfMemoryException')).toBe('memory');
  expect(converterProblem('The drawing could not be read: x')).toBe('drawing');
});

test('names the limits it uses in every text about them', () => {
  const [computer, phone] = [drawingLimits.computer, drawingLimits.phone].map(limit => `${limit / 1024 / 1024} MB`);
  for (const text of [th.sizeLimits.replaceAll('\u00a0', ' '), en.sizeLimits.replaceAll('\u00a0', ' '), th.openDrawingDescription.replaceAll('\u00a0', ' '), en.openDrawingDescription.replaceAll('\u00a0', ' '), th.drawingTooLargeDetail, en.drawingTooLargeDetail, th.compareDrawingsWeb, en.compareDrawingsWeb]) {
    expect(text).toContain(computer);
    expect(text).toContain(phone);
  }
});

test('ships the converter as it was built', () => {
  for (const [name, hash] of Object.entries(source.sha256)) {
    expect(createHash('sha256').update(readFileSync(`vendor/cad/${name}`)).digest('hex'), name).toBe(hash);
  }
});

test('puts the anchor of a text where the drawing has it', () => {
  const font = { descent: -250, unitsPerEm: 1000 } as Parameters<typeof textMatrix>[3];
  const shaped = { glyphs: [], width: 5, missing: [] };
  const text: CadText = { text: 'x', page: 0, x: 100, y: 200, height: 7, rotation: 0, widthFactor: 1, align: 0, vertical: 'baseline', color: [0, 0, 0], layer: 1 };
  expect(textMatrix(text, shaped, 10, font)).toEqual([1, 0, 0, 1, 100, 200]);
  expect(textMatrix({ ...text, align: 1, vertical: 'top' }, shaped, 10, font)).toEqual([1, 0, 0, 1, 50, 193]);
  expect(textMatrix({ ...text, align: 0.5, widthFactor: 0.5, vertical: 'middle' }, shaped, 10, font)).toEqual([0.5, 0, 0, 1, 87.5, 196.5]);
  expect(textMatrix({ ...text, vertical: 'bottom' }, shaped, 10, font)).toEqual([1, 0, 0, 1, 100, 202.5]);
  // Turned a quarter, "up" is to the left.
  expect(textMatrix({ ...text, rotation: 90, align: 1, vertical: 'top' }, shaped, 10, font).map(value => value + 0)).toEqual([0, 1, -1, 0, 107, 150]);
});
