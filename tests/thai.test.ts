import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, test } from 'vitest';
import { readFont, subsetFont } from '../src/thai/font';
import { shapeText } from '../src/thai/shape';
import { wrapText } from '../src/thai/wrap';
import { TextWriter } from '../src/thai/write';
import { sentences } from './fixtures/thai-sentences';

const fonts = (['Regular', 'Bold'] as const).map(weight => readFont(`Sarabun-${weight}`, new Uint8Array(readFileSync(`src/assets/fonts/Sarabun-${weight}.ttf`))));
const [regular] = fonts as [typeof fonts[0]];

async function write(lines: string[], font = regular): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const { context } = document;
  const writer = new TextWriter(document, font);
  const page = document.addPage([595, 40 + lines.length * 26]);
  const content = lines.map((line, index) => `q 1 0 0 1 40 ${page.getHeight() - 40 - index * 26} cm ${writer.operators(shapeText(font, line), 16, 'T')} Q`);
  page.node.set(PDFName.of('Resources'), context.obj({ Font: { T: writer.ref } }));
  page.node.set(PDFName.of('Contents'), context.register(context.flateStream(content.join('\n'))));
  writer.finish();
  return document.save();
}

async function read(bytes: Uint8Array): Promise<string[]> {
  const document = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const { items } = await (await document.getPage(1)).getTextContent();
  const text = items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join('');
  await document.loadingTask.destroy();
  return text.split('\n');
}

describe('Thai text in a PDF', () => {
  test.each(fonts)('reads back exactly as written in $name', async font => {
    expect(await read(await write(sentences, font))).toEqual(sentences);
  });

  test('every glyph is where HarfBuzz puts it', () => {
    // The ring and the tone mark sit on the letter, and only the width of น and า counts.
    const { glyphs, width, missing } = shapeText(regular, 'น้ำ');
    expect(glyphs.map(glyph => glyph.text)).toEqual(['น', '้', 'ำ']);
    expect(width).toBeCloseTo(shapeText(regular, 'นา').width, 5);
    expect(missing).toEqual([]);
    for (const line of sentences) expect(shapeText(regular, line).missing).toEqual([]);
  });

  test('names characters the font does not have', () => {
    expect(shapeText(regular, 'ก 漢 😀 ข').missing).toEqual(['漢', '😀']);
    expect(shapeText(regular, '').glyphs).toEqual([]);
    // Marks for direction and word breaks are not missing characters.
    expect(shapeText(regular, '\u202eกข\u202c\u061c\u200bค').missing).toEqual([]);
    expect(shapeText(regular, '\u202eกข').width).toBe(shapeText(regular, 'กข').width);
  });

  test('keeps only the used outlines, and stays small', () => {
    const glyphs = shapeText(regular, 'น้ำ').glyphs.map(glyph => glyph.id);
    const part = subsetFont(regular.bytes, glyphs);
    expect(part.length).toBeLessThan(regular.bytes.length / 4);
    const [before, after] = [regular, readFont('part', part)];
    for (const id of glyphs) expect(after.shaper.glyphToPath(id)).toBe(before.shaper.glyphToPath(id));
    const other = regular.shaper.nominalGlyph('ก'.codePointAt(0)!)!;
    expect([before.shaper.glyphToPath(other) !== '', after.shaper.glyphToPath(other)]).toEqual([true, '']);
    expect(after.shaper.glyphHAdvance(other)).toBe(before.shaper.glyphHAdvance(other));
    // The whole file must add up to this number.
    let sum = 0;
    const view = new DataView(part.buffer);
    for (let at = 0; at < part.length; at += 4) sum = (sum + view.getUint32(at)) >>> 0;
    expect(sum).toBe(0xb1b0afba);
  });

  test('takes in the parts of glyphs made of others', () => {
    const id = regular.shaper.nominalGlyph('é'.codePointAt(0)!)!;
    const part = readFont('part', subsetFont(regular.bytes, [id]));
    expect(part.shaper.glyphToPath(id)).toBe(regular.shaper.glyphToPath(id));
  });
});

describe('wrapping', () => {
  const text = 'พระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล (ฉบับทดลอง) กำหนดให้ผู้ควบคุมข้อมูลต้องแจ้งวัตถุประสงค์ ต่าง ๆ แก่เจ้าของข้อมูล';

  test.each([6, 10, 20])('fits in %i, between words and without losing text', width => {
    const lines = wrapText(regular, text, width);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(shapeText(regular, line).width).toBeLessThanOrEqual(width + 0.05);
      expect(line).not.toMatch(/^[\u0e30-\u0e3a\u0e45-\u0e4e)\s]|\($|\s$/);
    }
    expect(lines.join('').replace(/ /g, '')).toBe(text.replace(/ /g, ''));
  });

  test('keeps the lines of the user, also empty ones', () => {
    expect(wrapText(regular, 'หนึ่ง\n\r\nสอง ', 50)).toEqual(['หนึ่ง', '', 'สอง']);
  });

  test('breaks a word that is longer than the line between letters, never before a mark', () => {
    const lines = wrapText(regular, 'น้ำ'.repeat(12), 3);
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines) expect(line).toMatch(/^(น้ำ)+$/);
    expect(wrapText(regular, 'กขค', 0.1)).toEqual(['ก', 'ข', 'ค']);
  });
});
