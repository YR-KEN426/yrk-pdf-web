import { PDFArray, PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { OPS, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, test } from 'vitest';
import { assemble, pageCount } from '../src/pdf/assemble';
import { asDict, reachable } from '../src/pdf/objects';
import { writePdf } from '../src/pdf/save';
import { bookletOrder, sheetCount, sheetPlaces, type Layout } from '../src/pdf/sheet-layout';
import { makeSheets } from '../src/pdf/sheets';

const name = PDFName.of;

async function file(count: number, change?: (document: PDFDocument) => void | Promise<void>): Promise<PDFDocument> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 1; index <= count; index++) document.addPage([300, 400]).drawText(`P${index}`, { x: 100, y: 200, size: 50, font });
  await change?.(document);
  const loaded = await PDFDocument.load(await document.save());
  return assemble([loaded], Array.from({ length: count }, (_, index) => ({ source: 0, index, rotation: 0 }))).document;
}

/** The text of each sheet with its place on it. */
async function read(document: PDFDocument) {
  const task = getDocument({ data: await writePdf(document), verbosity: 0 });
  const pdf = await task.promise;
  const sheets = [];
  for (let index = 1; index <= pdf.numPages; index++) {
    const page = await pdf.getPage(index);
    const { items } = await page.getTextContent();
    sheets.push({
      size: page.view.slice(2).map(Math.round),
      text: items.flatMap(item => 'str' in item && item.str ? [{ text: item.str, x: Math.round(item.transform[4]), y: Math.round(item.transform[5]), up: Math.sign(Math.round(item.transform[3])) }] : []),
      operators: (await page.getOperatorList()).fnArray,
    });
  }
  await task.destroy();
  return sheets;
}

test('orders booklets like the Windows program', () => {
  expect(bookletOrder(8).map(page => page! + 1)).toEqual([8, 1, 2, 7, 6, 3, 4, 5]);
  expect(bookletOrder(5).map(page => page === undefined ? undefined : page + 1)).toEqual([undefined, 1, 2, undefined, undefined, 3, 4, 5]);
  expect([sheetCount(5, 'booklet'), sheetCount(9, 4), sheetCount(9, 9)]).toEqual([4, 3, 1]);
});

test('turns the paper where that makes the pages larger', () => {
  const shape = (layout: Layout, landscape: boolean) => {
    const { sheet, places } = sheetPlaces(layout, 'a4', landscape);
    for (const place of places) {
      expect(place.x).toBeGreaterThan(14);
      expect(place.y).toBeGreaterThan(14);
      expect(place.x + place.width).toBeLessThan(sheet[0] - 14);
      expect(place.y + place.height).toBeLessThan(sheet[1] - 14);
    }
    return [sheet[0] > sheet[1], new Set(places.map(place => place.x)).size, places.length];
  };
  expect(shape(2, false)).toEqual([true, 2, 2]);
  expect(shape(2, true)).toEqual([false, 1, 2]);
  expect(shape(4, false)).toEqual([false, 2, 4]);
  expect(shape(6, false)).toEqual([true, 3, 6]);
  expect(shape(9, true)).toEqual([true, 3, 9]);
  expect(shape('booklet', false)).toEqual([true, 2, 2]);
});

test('puts pages in rows on each sheet', async () => {
  const document = await file(5);
  expect(makeSheets(document, { layout: 4, paper: 'a4' })).toEqual({ complete: true });
  expect(pageCount(document)).toBe(2);
  const [first, second] = await read(document);
  expect(first!.size).toEqual([595, 842]);
  const at = Object.fromEntries(first!.text.map(item => [item.text, item]));
  expect(at.P1!.x).toBeLessThan(at.P2!.x);
  expect(at.P1!.y).toBe(at.P2!.y);
  expect(at.P3!.y).toBeLessThan(at.P1!.y);
  expect(second!.text.map(item => item.text)).toEqual(['P5']);
});

test('leaves the right halves of a booklet blank', async () => {
  const document = await file(6);
  makeSheets(document, { layout: 'booklet', paper: 'letter' });
  const sheets = await read(document);
  expect(sheets.map(({ size, text }) => [size[0], ...text.map(item => `${item.text}${item.x < 396 ? 'L' : 'R'}`)])).toEqual([[792, 'P1R'], [792, 'P2L'], [792, 'P6L', 'P3R'], [792, 'P4L', 'P5R']]);
});

test('puts turned, cropped and scaled pages the way they are shown', async () => {
  const document = await file(2, source => {
    const [first, second] = source.getPages();
    first!.setRotation(degrees(180));
    second!.setCropBox(100, 200, 60, 80);
    second!.node.set(name('UserUnit'), source.context.obj(2));
  });
  makeSheets(document, { layout: 2, paper: 'a4' });
  const [sheet] = await read(document);
  const [first, second] = sheet!.text;
  expect([first!.up, second!.up]).toEqual([-1, 1]);
  // The text starts at the corner of the cropped page, which touches the edge of its place.
  const place = sheetPlaces(2, 'a4', false).places[1]!;
  const scale = Math.min(place.width / 60, place.height / 80);
  expect(second!.x).toBe(Math.round(place.x + (place.width - 60 * scale) / 2));
  expect(second!.y).toBe(Math.round(place.y + (place.height - 80 * scale) / 2));
});

test('keeps what comments and fields show, and says when it cannot', async () => {
  const annotated = (look: boolean, flags = 4, again = false, value = true, subtype = 'Widget') => file(1, document => {
    const { context } = document;
    const page = document.getPage(0);
    const form = context.register(context.stream('0 0 10 10 re f', { BBox: [0, 0, 10, 10] }));
    const field = context.register(context.obj({
      Type: 'Annot', Subtype: subtype, FT: 'Tx', T: PDFString.of('f'), ...value && { V: PDFString.of('v') }, F: flags, Rect: [100, 100, 200, 200], ...look && { AP: { N: form } },
    }));
    page.node.set(name('Annots'), context.obj([field]));
    document.catalog.set(name('AcroForm'), context.obj({ Fields: [field], NeedAppearances: again }));
  });
  const shown = await annotated(true);
  expect(makeSheets(shown, { layout: 2, paper: 'a4' })).toEqual({ complete: true });
  expect(shown.catalog.has(name('AcroForm'))).toBe(false);
  const [sheet] = await read(shown);
  expect(sheet!.operators.filter(code => code === OPS.paintFormXObjectBegin)).toHaveLength(2);
  expect(makeSheets(await annotated(false), { layout: 2, paper: 'a4' })).toEqual({ complete: false });
  // The drawing can show an old value then.
  for (const value of [true, false]) expect(makeSheets(await annotated(true, 4, true, value), { layout: 2, paper: 'a4' })).toEqual({ complete: false });
  expect(makeSheets(await annotated(false, 4, true, false), { layout: 2, paper: 'a4' })).toEqual({ complete: true });
  // A link can have a drawing, but most have none and show nothing.
  for (const [look, forms] of [[true, 2], [false, 1]] as const) {
    const link = await annotated(look, 4, false, false, 'Link');
    expect(makeSheets(link, { layout: 2, paper: 'a4' })).toEqual({ complete: true });
    expect((await read(link))[0]!.operators.filter(code => code === OPS.paintFormXObjectBegin)).toHaveLength(forms);
  }
  const invisible = await annotated(true, 2);
  expect(makeSheets(invisible, { layout: 2, paper: 'a4' })).toEqual({ complete: true });
  expect((await read(invisible))[0]!.operators.filter(code => code === OPS.paintFormXObjectBegin)).toHaveLength(1);
});

test('keeps every byte of the page content', async () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
  const document = await file(1, source => {
    const { node } = source.getPage(0);
    node.set(name('Contents'), source.context.obj([source.context.register(source.context.flateStream(bytes)), node.get(name('Contents'))!]));
  });
  makeSheets(document, { layout: 2, paper: 'a4' });
  await writePdf(document);
  const forms = document.context.enumerateIndirectObjects().flatMap(([, object]) => object instanceof PDFRawStream && object.dict.has(name('FormType')) ? [object] : []);
  const { decodePDFRawStream } = await import('@cantoo/pdf-lib');
  expect([...decodePDFRawStream(forms[0]!).decode().subarray(2, 258)]).toEqual([...bytes]);
});

test('drops what no longer works', async () => {
  const document = await file(3);
  makeSheets(document, { layout: 9, paper: 'a4' });
  const pages = reachable(document).dicts.filter(dict => dict.get(name('Type')) === name('Page'));
  expect(pages).toHaveLength(1);
  expect((asDict(document, pages[0])!.get(name('MediaBox')) as PDFArray).size()).toBe(4);
});
