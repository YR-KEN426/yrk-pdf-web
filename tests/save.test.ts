import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, test } from 'vitest';
import { loadEditable, outputName, writePdf } from '../src/pdf/save';
import { baseName } from '../src/ui/download';
import { Unsaved } from '../src/ui/unsaved';

const read = (name: string): Uint8Array => new Uint8Array(readFileSync(`tests/fixtures/${name}`));

async function inspect(data: Uint8Array) {
  const task = getDocument({ data: data.slice(), verbosity: 0 });
  const pdf = await task.promise;
  const pages: string[] = [];
  for (let index = 1; index <= pdf.numPages; index++) {
    const { items } = await (await pdf.getPage(index)).getTextContent();
    pages.push(items.map(item => 'str' in item ? item.str : '').join(''));
  }
  const result = { pages, info: (await pdf.getMetadata()).info as Record<string, unknown>, permissions: await pdf.getPermissions() };
  await task.destroy();
  return result;
}

const pages = ['Sample page 1', 'Sample page 2', 'Sample page 3'];

describe.each([
  ['plain.pdf', undefined], ['owner-only.pdf', undefined],
  ['rc4-128.pdf', 'user-test'], ['aes-128.pdf', 'owner-test'], ['aes-256.pdf', 'user-test'],
])('%s', (name, password) => {
  test('saves every page without leaving anything of the old protection', async () => {
    const { document, signed } = await loadEditable(read(name), password, { Title: 'ชื่อเรื่อง', Producer: 7, CreationDate: "D:20261223120000+07'00'" });
    expect(signed).toBe(false);
    const saved = await writePdf(document);
    const result = await inspect(saved);
    expect(result.pages).toEqual(pages);
    expect(result.permissions).toBeNull();
    // Look inside object streams too.
    const { context } = await PDFDocument.load(saved, { updateMetadata: false });
    const objects = context.enumerateIndirectObjects().map(([, object]) => object.toString()).join('\n') + new TextDecoder('latin1').decode(saved);
    expect(objects).not.toMatch(/\/Encrypt|\/Standard\b|\/StdCF|\/AuthEvent/);
    if (name !== 'plain.pdf') expect(result.info).toMatchObject({ Title: 'ชื่อเรื่อง', CreationDate: "D:20261223120000+07'00'" });
  });
});

test('keeps the document information of a file without a password', async () => {
  const source = await PDFDocument.create();
  source.addPage();
  source.setTitle('ต้นฉบับ');
  const { document } = await loadEditable(await source.save(), undefined, { Title: 'other' });
  expect((await inspect(await writePdf(document))).info.Title).toBe('ต้นฉบับ');
});

test('drops content that no page uses', async () => {
  const source = await PDFDocument.create();
  source.addPage();
  source.context.register(PDFString.of('left over secret'));
  const { document } = await loadEditable(await source.save({ useObjectStreams: false }), undefined, {});
  const saved = await PDFDocument.load(await writePdf(document));
  expect(saved.context.enumerateIndirectObjects().map(([, object]) => object.toString()).join()).not.toContain('left over secret');
});

test('finds a digital signature, but not an empty signature field', async () => {
  for (const signed of [true, false]) {
    const source = await PDFDocument.create();
    source.addPage();
    const { context } = source;
    const value = context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 1, 2, 3], Contents: PDFString.of('synthetic') });
    const field = context.obj({ FT: 'Sig', T: PDFString.of('sig'), ...(signed ? { V: context.register(value) } : {}) });
    source.catalog.set(PDFName.of('AcroForm'), context.obj({ Fields: [context.register(field)], SigFlags: 3 }));
    expect((await loadEditable(await source.save(), undefined, {})).signed).toBe(signed);
  }
});

test('names the new file', () => {
  expect(outputName('ใบเสนอราคา.PDF', '-แก้ไข')).toBe('ใบเสนอราคา-แก้ไข.pdf');
  expect(baseName('logo.AI')).toBe('logo');
  expect(outputName('logo.ai', '-edited')).toBe('logo-edited.pdf');
  expect(outputName('a.b', '-edited')).toBe('a.b-edited.pdf');
  expect(outputName('.pdf', '-edited')).toBe('document-edited.pdf');
});

test('warns before the tab closes only while work is not downloaded', () => {
  const target = new EventTarget();
  const notice = { hidden: true };
  const unsaved = new Unsaved(notice, target);
  const warned = (): boolean => !target.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(warned()).toBe(false);
  unsaved.changed = true;
  unsaved.changed = true;
  expect([warned(), notice.hidden, unsaved.changed]).toEqual([true, false, true]);
  unsaved.changed = false;
  expect([warned(), notice.hidden, unsaved.changed]).toEqual([false, true, false]);
});
