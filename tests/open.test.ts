import { readFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, test } from 'vitest';
import { pdfjsAssets } from '../build/pdfjs-assets';
import { hasPdfHeader, illustratorWarning, maxFileBytes, OpenProblem, openPdf, problemKind } from '../src/pdf/open';
import en from '../src/i18n/en.json';
import th from '../src/i18n/th.json';

const read = (name: string): Uint8Array => new Uint8Array(readFileSync(`tests/fixtures/${name}`));

async function texts(data: Uint8Array, password?: string): Promise<string[]> {
  const task = getDocument({ data, password, verbosity: 0 });
  try {
    const pdf = await task.promise;
    const result: string[] = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const content = await (await pdf.getPage(index)).getTextContent();
      result.push(content.items.map(item => 'str' in item ? item.str : '').join(''));
    }
    return result;
  } finally {
    await task.destroy();
  }
}

const expected = ['Sample page 1', 'Sample page 2', 'Sample page 3'];

describe.each(['rc4-128.pdf', 'aes-128.pdf', 'aes-256.pdf'])('%s', name => {
  test.each(['user-test', 'owner-test'])('opens in both libraries with %s, and saves without a password', async password => {
    expect(await texts(read(name), password)).toEqual(expected);
    const saved = await (await PDFDocument.load(read(name), { password })).save();
    expect(await texts(saved)).toEqual(expected);
  });
  test('both libraries reject a wrong password', async () => {
    await expect(texts(read(name), 'wrong')).rejects.toMatchObject({ name: 'PasswordException' });
    await expect(PDFDocument.load(read(name), { password: 'wrong' })).rejects.toThrow();
  });
});

test('a file with only an owner password opens without asking', async () => {
  expect(await texts(read('owner-only.pdf'))).toEqual(expected);
  const saved = await (await PDFDocument.load(read('owner-only.pdf'), { password: '' })).save();
  expect(await texts(saved)).toEqual(expected);
});

test('finds the PDF header within the first 1024 bytes', () => {
  const bytes = (before: number) => new TextEncoder().encode(' '.repeat(before) + '%PDF-1.7');
  expect(hasPdfHeader(bytes(0))).toBe(true);
  expect(hasPdfHeader(bytes(1019))).toBe(true);
  expect(hasPdfHeader(bytes(1020))).toBe(false);
  expect(hasPdfHeader(new Uint8Array())).toBe(false);
});

test('recognizes the warning across PDF text fragments', () => {
  expect(illustratorWarning('Adobe® Illus trator® File that was SAVED withoutPDF Content.')).toBe(true);
  expect(illustratorWarning('Created with Adobe Illustrator')).toBe(false);
  expect(illustratorWarning('Saved without PDF content')).toBe(false);
});

test('explains a PostScript Illustrator file', async () => {
  const file = new File(['%!PS-Adobe-3.0'], 'old.AI');
  const options = { askPassword: async () => undefined, signal: new AbortController().signal };
  await expect(openPdf(file, options)).rejects.toMatchObject({ kind: 'aiWithoutPdf' });
});

test('names the reason a file did not open', () => {
  const named = (name: string, message = '') => Object.assign(new Error(message), { name });
  expect(problemKind(new OpenProblem('tooLarge'))).toBe('tooLarge');
  expect(problemKind(named('InvalidPDFException'))).toBe('corrupt');
  expect(problemKind(named('NotReadableError'))).toBe('unreadable');
  expect(problemKind(new RangeError('Array buffer allocation failed'))).toBe('memory');
  expect(problemKind(new TypeError('Failed to fetch dynamically imported module: /assets/x.js'))).toBe('connection');
  expect(problemKind('something else')).toBe('unknown');
});

test('checks the size before reading, and shows the same limit', async () => {
  const file = { size: maxFileBytes + 1 } as File;
  await expect(openPdf(file, { askPassword: async () => undefined, signal: new AbortController().signal })).rejects.toMatchObject({ kind: 'tooLarge' });
  for (const text of [th.tooLargeDetail, en.tooLargeDetail]) expect(text).toContain(`${maxFileBytes / 1024 / 1024} MB`);
});

test('ships only the pdf.js files with an allowed license', () => {
  const names = [...pdfjsAssets('.').keys()];
  expect(names.filter(name => !name.startsWith('cmaps/')).sort()).toEqual([
    'standard_fonts/FoxitDingbats.pfb', 'standard_fonts/FoxitSymbol.pfb',
    'wasm/jbig2.wasm', 'wasm/openjpeg.wasm', 'wasm/qcms_bg.wasm',
  ]);
  expect(names.length).toBeGreaterThan(100);
});
