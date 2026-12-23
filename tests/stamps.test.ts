import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, expect, test, vi } from 'vitest';
import { addOverlays } from '../src/pdf/overlay-writer';
import { recolored, type Overlay } from '../src/pdf/overlays';
import { layStamp } from '../src/pdf/stamp-layout';
import { formatDate, formatPurpose, presets, type StampDesign, type StampShape } from '../src/pdf/stamps';
import { loadFonts, type Fonts } from '../src/thai/text-box';

let fonts: Fonts;
beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: URL) => new Response(readFileSync(url)));
  fonts = await loadFonts();
});

const design: StampDesign = { text: 'อนุมัติ', details: ['บริษัท ตัวอย่าง จำกัด', '24 ธ.ค. 2569'], color: [0, 0.5, 0], shape: 'box' };
const shapes: StampShape[] = ['box', 'doubleBox', 'oval', 'ribbon', 'seal'];

test('writes dates the way the Windows program does', () => {
  const date = new Date(2026, 9, 9);
  expect(formatDate(date, 'thaiShort')).toBe('9 ต.ค. 2569');
  expect(formatDate(date, 'thaiLong')).toBe('9 ตุลาคม 2569');
  expect(formatDate(date, 'thaiNumeric')).toBe('09/10/2569');
  expect(formatDate(date, 'english')).toBe('9 Oct 2026');
  expect(formatDate(new Date(2026, 8, 30), 'english')).toBe('30 Sep 2026');
  expect(formatDate(date, 'none')).toBe('');
});

test('says what a copy is for without saying it twice', () => {
  expect(formatPurpose(' สมัครงาน ', 'th')).toBe('ใช้สำหรับสมัครงานเท่านั้น');
  expect(formatPurpose('สมัครงาน ABC', 'th')).toBe('ใช้สำหรับสมัครงาน ABC เท่านั้น');
  expect(formatPurpose('ABC', 'both')).toBe('ใช้สำหรับ ABC เท่านั้น');
  expect(formatPurpose('ใช้สำหรับสมัครงานเท่านั้น', 'th')).toBe('ใช้สำหรับสมัครงานเท่านั้น');
  expect(formatPurpose('a visa', 'en')).toBe('For a visa only');
  expect(formatPurpose('For a visa only', 'en')).toBe('For a visa only');
  expect(formatPurpose('  ', 'th')).toBe('');
});

test('the words fit inside every border', () => {
  for (const shape of shapes) {
    const { parts, width, height } = layStamp({ ...design, shape }, fonts);
    const [border, ...rows] = parts;
    expect([border!.width, border!.height]).toEqual([width, height]);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const [x, y] = [row.width / 2, Math.abs(row.y) + row.height / 2];
      if (shape === 'oval' || shape === 'seal') expect((x / (width / 2 - 4)) ** 2 + (y / (height / 2 - 4)) ** 2, shape).toBeLessThan(1);
      else expect(Math.max(x - width / 2, y - height / 2), shape).toBeLessThan(-3);
    }
    // One below the other.
    for (let index = 1; index < rows.length; index++) expect(rows[index - 1]!.y - rows[index]!.y).toBeGreaterThanOrEqual((rows[index - 1]!.height + rows[index]!.height) / 2);
  }
});

test('puts a signature under the title in the color of the stamp', () => {
  const signature = { shapes: [{ steps: [['M', 0, 0], ['L', 1, 0.25]] as const, line: 0.02 }], color: [0, 0, 0] as const, height: 0.25 };
  const { parts, name } = layStamp({ text: 'สำเนาถูกต้อง', details: ['', 'วันที่ 24 ธันวาคม 2569'], color: [0, 0, 1], shape: 'box', certified: true, signature }, fonts);
  expect(name).toBe('สำเนาถูกต้อง');
  expect(parts).toHaveLength(4);
  const [, title, sign, date] = parts as [typeof parts[0], typeof parts[0], typeof parts[0], typeof parts[0]];
  expect([sign.width, sign.height]).toEqual([136, 34]);
  expect(title.y).toBeGreaterThan(sign.y);
  expect(sign.y).toBeGreaterThan(date.y);
  const red = recolored({ parts, name, color: [0, 0, 1] as const, width: 1, height: 1 }, [1, 0, 0]);
  for (const part of red.parts) expect('color' in part.content && part.content.color).toEqual([1, 0, 0]);
});

test('saves the words as text, on turned pages too', async () => {
  const document = await PDFDocument.create();
  const list: Overlay[][] = [];
  for (const [index, preset] of presets.entries()) {
    document.addPage([400, 300]);
    const content = layStamp({ text: preset.th, details: [preset.en], color: [1, 0, 0], shape: preset.shape }, fonts);
    list.push([{ content, x: 200, y: 150, width: content.width, height: content.height, turn: index % 4 * 90 }]);
  }
  await addOverlays(document, list);
  // The border says nothing, the words do.
  const page = document.getPage(0);
  expect(page.node.Resources()!.get(PDFName.of('Font'))).toBeDefined();
  const task = getDocument({ data: await document.save(), verbosity: 0 });
  const saved = await task.promise;
  for (const [index, preset] of presets.entries()) {
    const { items } = await (await saved.getPage(index + 1)).getTextContent();
    expect(items.map(item => 'str' in item ? item.str : '').join('')).toBe(preset.th + preset.en);
  }
  await task.destroy();
});
