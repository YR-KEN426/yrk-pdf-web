import { PDFDocument, PDFName, PDFRawStream, degrees } from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, expect, test, vi } from 'vitest';
import { assemble } from '../src/pdf/assemble';
import { addOverlays } from '../src/pdf/overlay-writer';
import type { Overlay } from '../src/pdf/overlays';
import { markOverlays, placeMarks, type EdgeText, type Watermark } from '../src/pdf/page-marks';
import { formatRanges, parseRanges } from '../src/pdf/ranges';
import { writePdf } from '../src/pdf/save';
import { layText, loadFonts, type Fonts } from '../src/thai/text-box';

let fonts: Fonts;
beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: URL) => new Response(readFileSync(url)));
  fonts = await loadFonts();
});

const filled = { date: '24/12/2569', file: 'ใบเสนอราคา' };
const texts = { headerLeft: '{file}', headerCenter: '', headerRight: '{DATE}', footerLeft: '', footerCenter: 'หน้า {page} จาก {pages}', footerRight: '' };
const edge: EdgeText = { ...filled, texts, color: [0, 0, 0], size: 10, first: 1 };
const watermark: Watermark = { ...filled, text: 'สำเนา', color: [0.5, 0.5, 0.5], opacity: 0.3, angle: 45, size: 0 };
const a4 = { position: 1, total: 5, width: 595, height: 842 };
const textOf = (overlay: { content: Overlay['content'] }): string => 'text' in overlay.content ? overlay.content.text : '';

test('puts header and footer inside the margin with the right numbers', () => {
  const placed = placeMarks({ edges: edge }, a4, fonts);
  expect(placed.map(textOf)).toEqual(['ใบเสนอราคา', '24/12/2569', 'หน้า 2 จาก 5']);
  const [left, right, footer] = placed as [typeof placed[0], typeof placed[0], typeof placed[0]];
  expect(left.x - left.content.width * 5).toBeCloseTo(34, 0);
  expect(right.x + right.content.width * 5).toBeCloseTo(561, 0);
  expect([left.y, right.y, footer.y].map(Math.round)).toEqual([41, 41, 801]);
  expect(footer.x).toBe(297.5);
  expect(textOf(placeMarks({ edges: { ...edge, first: 10 } }, a4, fonts)[2]!)).toBe('หน้า 11 จาก 14');
});

test('keeps long header text on the page', () => {
  const [placed] = placeMarks({ edges: { ...edge, texts: { ...texts, headerLeft: 'ข้อความยาวมาก '.repeat(20), headerRight: '', footerCenter: '' } } }, a4, fonts);
  expect(placed!.content.lines.length).toBeGreaterThan(1);
  for (const line of placed!.content.lines) expect(line.width * 10).toBeLessThanOrEqual(595 - 68);
});

test('fits a watermark in the page, on more lines when that makes it larger', () => {
  for (const text of ['สำเนา', 'CONFIDENTIAL', 'ห้ามเผยแพร่ ใช้ภายในบริษัทตัวอย่าง จำกัด เท่านั้น', 'A\nB']) {
    for (const angle of [45, 0, -45, 90]) {
      const [{ content, size }] = placeMarks({ watermark: { ...watermark, text, angle } }, a4, fonts) as [ReturnType<typeof placeMarks>[0]];
      const [width, height] = [content.width * size, content.lines.length * 1.3 * size];
      const [cos, sin] = [Math.abs(Math.cos(angle * Math.PI / 180)), Math.abs(Math.sin(angle * Math.PI / 180))];
      expect(width * cos + height * sin).toBeLessThanOrEqual(595 * 0.81);
      expect(width * sin + height * cos).toBeLessThanOrEqual(842 * 0.81);
      expect(content.text.replace(/\s+/g, ' ')).toBe(text.replace(/\s+/g, ' '));
    }
  }
  const long = placeMarks({ watermark: { ...watermark, angle: 0, text: 'ห้ามเผยแพร่ ใช้ภายในบริษัทตัวอย่าง จำกัด เท่านั้น' } }, a4, fonts)[0]!;
  expect(long.content.lines.length).toBeGreaterThan(1);
  expect(placeMarks({ watermark: { ...watermark, size: 72 } }, a4, fonts)[0]!.size).toBe(72);
  expect(placeMarks({ watermark: { ...watermark, text: ' \n ' } }, a4, fonts)).toEqual([]);
});

/** Writes marks and a text box on pages, the way the site does, and reads them back. */
async function written(change: (document: PDFDocument) => void, rotation = 0) {
  const source = await PDFDocument.create();
  for (let index = 0; index < 3; index++) source.addPage([400, 600]);
  change(source);
  const bytes = await source.save();
  const pages = [0, 1, 2].map(index => ({ source: 0, index, rotation }));
  const { document } = assemble([await PDFDocument.load(bytes)], pages);
  const shown = getDocument({ data: bytes.slice(), verbosity: 0 });
  const overlays: Overlay[][] = [];
  for (const { index } of pages) {
    const page = await (await shown.promise).getPage(index + 1);
    const viewport = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
    const [x, y] = viewport.convertToPdfPoint(viewport.width / 2, viewport.height / 2) as [number, number];
    const content = layText(fonts, { text: 'ปั้นน้ำ\nที่นี่ 😀', weight: 'regular', color: [1, 0, 0], align: 'right' }, 8);
    overlays.push([...await markOverlays({ watermark, edges: edge }, viewport, index, 3), { content, x, y, width: 160, height: 52, turn: viewport.rotation }]);
  }
  await shown.destroy();
  await addOverlays(document, overlays);
  const result = await writePdf(document);
  const task = getDocument({ data: result.slice(), verbosity: 0 });
  const read = [];
  for (let index = 1; index <= 3; index++) {
    const page = await (await task.promise).getPage(index);
    const viewport = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    read.push(items.flatMap(item => {
      if (!('str' in item) || !item.str.trim()) return [];
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]) as [number, number];
      const [endX, endY] = viewport.convertToViewportPoint(item.transform[4] + item.transform[0], item.transform[5] + item.transform[1]) as [number, number];
      return [{ text: item.str, x: x / viewport.width, y: y / viewport.height, slant: Math.round(Math.atan2(y - endY, endX - x) * 180 / Math.PI) }];
    }));
  }
  await task.destroy();
  return { result, read };
}

test('keeps long texts in one row apart', () => {
  const long = 'รายงานประจำปีของบริษัทตัวอย่าง จำกัด '.repeat(3);
  for (const [left, center, right] of [[long, long, long], [long, 'กลาง', ''], ['', long, 'ขวา'], [long, '', long], ['ซ้าย', 'กลาง', 'ขวา']] as const) {
    const placed = placeMarks({ edges: { ...edge, texts: { headerLeft: left, headerCenter: center, headerRight: right, footerLeft: '', footerCenter: '', footerRight: '' } } }, a4, fonts)
      .map(({ content, x, size }) => ({ from: x - content.width * size / 2, to: x + content.width * size / 2, lines: content.lines.length }));
    placed.slice(1).forEach((item, index) => expect(item.from).toBeGreaterThan(placed[index]!.to));
    if (left === 'ซ้าย') expect(placed.map(item => item.lines)).toEqual([1, 1, 1]);
  }
});

test.each([
  ['plain pages', () => {}, 0],
  ['pages the file turns', (document: PDFDocument) => { for (const page of document.getPages()) page.setRotation(degrees(90)); }, 0],
  ['pages the user turns', () => {}, 270],
  ['a cut and scaled page', (document: PDFDocument) => {
    for (const page of document.getPages()) { page.setCropBox(50, 100, 300, 400); page.node.set(PDFName.of('UserUnit'), document.context.obj(2)); }
  }, 180],
] as const)('writes text upright and in place on %s', async (_, change, rotation) => {
  const { result, read } = await written(change, rotation);
  read.forEach((items, index) => {
    const line = (y: (value: number) => boolean) => items.filter(item => y(item.y));
    expect(line(y => y < 0.15).filter(item => !item.slant).map(item => item.text).join('|')).toMatch(/^ใบเสนอราคา\s*\|24\/12\/2569$/);
    expect(line(y => y > 0.85).filter(item => !item.slant).map(item => item.text).join('')).toBe(`หน้า ${index + 1} จาก 3`);
    expect(items.filter(item => item.slant === 45).map(item => item.text).join('')).toBe('สำเนา');
    expect(items.filter(item => !item.slant && item.y > 0.15 && item.y < 0.85).map(item => item.text).join('')).toMatch(/^ปั้นน้ำที่นี่/);
  });
  // One font for each weight in the whole file, and one kind of see-through.
  const saved = await PDFDocument.load(result);
  const objects = saved.context.enumerateIndirectObjects().map(([, object]) => object);
  const type = (name: string) => objects.filter(object => 'get' in object && (object as { get(key: PDFName): unknown }).get(PDFName.of('Type')) === PDFName.of(name));
  expect([type('FontDescriptor').length, type('ExtGState').length]).toEqual([2, 1]);
  expect(objects.filter(object => object instanceof PDFRawStream).length).toBeGreaterThan(0);
});

test('writes page lists that can be read again', () => {
  expect(formatRanges([0, 1, 2, 4, 7, 8])).toBe('1-3, 5, 8-9');
  expect(parseRanges(formatRanges([0, 1, 2, 4, 7, 8]), 9)).toEqual([[0, 1, 2], [4], [7, 8]]);
});
