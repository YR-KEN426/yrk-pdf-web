import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFString, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { assemble } from '../src/pdf/assemble';
import { asDict, asItems } from '../src/pdf/objects';
import { readPageText } from '../src/pdf/page-text';
import { makeSheets } from '../src/pdf/sheets';
import { writePdf } from '../src/pdf/save';
import { changeLines } from '../src/pdf/text-edit';
import { loadFonts } from '../src/thai/text-box';

const name = PDFName.of;
const page = (index: number, rotation = 0) => ({ source: 0, index, rotation });

test('a page with an empty compressed stream is an empty page', async () => {
  const document = await PDFDocument.create();
  const { context } = document;
  const node = document.addPage([300, 400]).node;
  node.set(name('Contents'), context.register(PDFRawStream.of(context.obj({ Filter: 'FlateDecode' }), new Uint8Array())));
  expect(readPageText(document, node).lines).toEqual([]);
  document.addPage([300, 400]);
  expect(assemble([document], [page(0)]).complete).toBe(true);
  expect(makeSheets(document, { layout: 2, paper: 'a4' }).complete).toBe(true);
});

test('keeps what only a stamp or a form field on the page uses', async () => {
  const document = await PDFDocument.create();
  const { context } = document;
  const font = await document.embedFont(StandardFonts.Helvetica);
  await font.embed();
  const node = document.addPage([300, 400]).node;
  document.addPage([300, 400]);
  node.set(name('Contents'), context.register(context.stream('0 0 1 rg')));
  const list = (keys: string[]) => context.obj(Object.fromEntries(keys.map(key => [key, font.ref])));
  node.set(name('Resources'), context.obj({ Font: list(['Stamp', 'Off', 'Unused']) }));
  const look = (font: string) => context.register(context.stream(`BT /${font} 9 Tf (OK) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 50, 20] }));
  node.set(name('Annots'), context.obj([
    { Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 50, 20], AP: { N: look('Stamp') } },
    { Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 50, 20], AP: { N: { Off: look('Off') } } },
  ]));
  const saved = assemble([document], [page(0)]).document;
  const fonts = asDict(saved, asDict(saved, saved.getPage(0).node.get(name('Resources')))!.get(name('Font')))!;
  expect(fonts.keys().map(String).sort()).toEqual(['/Off', '/Stamp']);
});

test('links that count pages follow their page when pages move', async () => {
  const document = await PDFDocument.create();
  const { catalog, context } = document;
  const [first, second] = [document.addPage(), document.addPage()];
  const link = (extra: object) => context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], ...extra } as never));
  first.node.set(name('Annots'), context.obj([link({ Dest: [1, 'Fit'] }), link({ A: { S: 'GoTo', D: [0, 'Fit'] } })]));
  catalog.set(name('Dests'), context.obj({ Chapter: [1, 'Fit'] }));
  const saved = assemble([document], [page(1), page(0)]).document;
  const [direct, action] = asItems(saved, first.node.get(name('Annots'))).map(item => asDict(saved, item)!);
  expect((direct!.get(name('Dest')) as PDFArray).get(0)).toBe(second.ref);
  expect((asDict(saved, action!.get(name('A')))!.get(name('D')) as PDFArray).get(0)).toBe(first.ref);
  // Other files can link to a name, so it stays.
  expect((asDict(saved, saved.catalog.get(name('Dests')))!.get(name('Chapter')) as PDFArray).get(0)).toBe(second.ref);
});

test('a page that is listed twice turns each time from where it was', async () => {
  const document = await PDFDocument.create();
  document.addPage().setRotation(degrees(90));
  const saved = await PDFDocument.load(await writePdf(assemble([document], [page(0, 180), page(0, 90), page(0)]).document));
  expect(saved.getPages().map(({ node }) => (node.get(name('Rotate')) as PDFNumber).asNumber())).toEqual([270, 180, 90]);
});

test('the words of a changed line do not stay in the resources of the page', async () => {
  vi.stubGlobal('fetch', async (url: URL) => new Response(readFileSync(url)));
  const document = await PDFDocument.create();
  const { context } = document;
  const font = await document.embedFont(StandardFonts.Helvetica);
  await font.embed();
  const node = document.addPage([300, 400]).node;
  const said = (text: string) => context.register(context.obj({ ActualText: PDFString.of(text) }));
  node.set(name('Resources'), context.obj({ Font: { F1: font.ref }, Properties: { MC0: said('spoken otherwise'), MC1: said('stays'), Span: said('named like a tag'), MC2: said('said by a note') } }));
  const look = context.register(context.stream('/Span /MC2 BDC EMC', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] }));
  node.set(name('Annots'), context.obj([context.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 9, 9], AP: { N: look } })]));
  node.set(name('Contents'), context.register(context.stream('/Span /MC0 BDC /Span /MC2 BDC BT /F1 9 Tf 20 90 Td (Dr.) Tj ET EMC EMC /Span << /MC0 /Span >> BDC EMC /Span /MC1 BDC BT /F1 9 Tf 20 50 Td (St.) Tj ET EMC')));
  const flat = assemble([document], [page(0)]).document;
  await changeLines(flat, 0, [{ line: 0, text: 'new', bold: false, align: 'left' }], await loadFonts());
  await writePdf(flat);
  const left = flat.context.enumerateIndirectObjects().map(([, object]) => object.toString()).join('');
  expect(left).toContain('stays');
  expect(left).toContain('said by a note');
  expect(left).not.toContain('spoken otherwise');
  expect(left).not.toContain('named like a tag');
});
