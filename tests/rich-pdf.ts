import { deflateSync } from 'node:zlib';
import {
  PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream, type PDFObject, type PDFRef,
} from '@cantoo/pdf-lib';

const name = PDFName.of;

/** Marker for everything that belongs to one page. */
export const mark = (tag: string, page: number): string => `${tag}-page-${page}-only`;

/**
 * A synthetic file with everything that can keep a removed page's content alive: shared resources, links, named
 * destinations, bookmarks, form fields, structure for screen readers, threads and page labels.
 */
export async function richPdf(tag: string, count = 4): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const { catalog, context } = document;
  const font = await document.embedFont(StandardFonts.Helvetica);
  await font.embed();
  const images: Record<string, PDFRef> = {};
  for (let page = 1; page <= count; page++) {
    const form = context.stream(`BT /F1 8 Tf (${mark(tag, page)} image) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 20], Resources: { Font: { F1: font.ref } } });
    images[`Im${page}`] = context.register(form);
  }
  const resources = context.register(context.obj({ Font: { F1: font.ref }, XObject: images }));
  const pages: PDFRef[] = [];
  const root = context.nextRef();
  const structure: PDFRef[] = [];
  const text = (value: string): PDFString => PDFString.of(value);
  for (let page = 1; page <= count; page++) {
    const sheet = document.addPage(page === 2 ? [842, 595] : [595, 842]);
    pages.push(sheet.ref);
    const content = `/P <</MCID 0>> BDC BT /F1 20 Tf 60 500 Td (${mark(tag, page)}) Tj ET EMC q /Im${page} Do Q`;
    sheet.node.set(name('Contents'), context.register(PDFRawStream.of(context.obj({ Filter: 'FlateDecode' }), new Uint8Array(deflateSync(content)))));
    sheet.node.set(name('Resources'), resources);
    sheet.node.set(name('StructParents'), PDFNumber.of(page - 1));
    structure.push(context.register(context.obj({ Type: 'StructElem', S: 'P', P: root, Pg: sheet.ref, K: 0, ActualText: text(mark(tag, page)) })));
  }
  const both = context.register(context.obj({
    Type: 'StructElem', S: 'Sect', P: root, ActualText: text(`${mark(tag, 1)} ${mark(tag, 3)}`), K: [structure[0]!, structure[2]!],
  }));
  context.assign(root, context.obj({
    Type: 'StructTreeRoot', K: [both, structure[1]!, ...structure.slice(3)], RoleMap: { [`${tag}Role`]: 'P' },
    ParentTree: { Nums: structure.flatMap((ref, index) => [index, [ref]]) }, IDTree: { Names: [text(mark(tag, 3)), structure[2]!] },
  }));
  catalog.set(name('StructTreeRoot'), root);
  catalog.set(name('MarkInfo'), context.obj({ Marked: true }));

  // Named destinations: page 1 links to pages 2 and 3, page 4 links to page 1.
  catalog.set(name('Names'), context.obj({ Dests: { Names: pages.flatMap((ref, index) => [text(mark(tag, index + 1)), [ref, 'Fit']]) } }));
  const link = (to: number, action: boolean): PDFRef => context.register(context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [10, 10, 90, 30],
    ...(action ? { A: { S: 'GoTo', D: text(mark(tag, to)) } } : { Dest: text(mark(tag, to)) }),
  }));
  const annotations: PDFObject[][] = pages.map(() => []);
  annotations[0]!.push(link(2, false), link(3, true));
  if (count > 3) annotations[3]!.push(link(1, true));

  const widget = (page: number, extra: Record<string, PDFObject | string>): PDFRef => {
    const ref = context.register(context.obj({ Type: 'Annot', Subtype: 'Widget', Rect: [60, 100, 200, 120], P: pages[page - 1]!, ...extra }));
    annotations[page - 1]!.push(ref);
    return ref;
  };
  const fields: PDFRef[] = [];
  for (let page = 1; page <= count; page++) {
    fields.push(widget(page, { FT: 'Tx', T: text(`field${page}`), V: PDFHexString.fromText(mark(tag, page)) }));
  }
  const group = context.nextRef();
  context.assign(group, context.obj({ FT: 'Tx', T: text('both'), V: text(`${tag}-both`), Kids: [widget(1, { Parent: group }), widget(3, { Parent: group })] }));
  catalog.set(name('AcroForm'), context.obj({ Fields: [...fields, group], CO: [fields[2]!, fields[0]!], DA: text('/F1 9 Tf'), DR: { Font: { F1: font.ref } } }));
  pages.forEach((_, index) => document.getPages()[index]!.node.set(name('Annots'), context.obj(annotations[index]!)));

  // Bookmarks: one per page, and page 3 under page 1.
  const outline = context.nextRef();
  const items = pages.map(() => context.nextRef());
  const top = items.filter((_, index) => index !== 2);
  items.forEach((ref, index) => {
    const place = top.indexOf(ref);
    context.assign(ref, context.obj({
      Title: text(mark(tag, index + 1)), Dest: [pages[index]!, 'Fit'], Parent: index === 2 ? items[0]! : outline,
      ...(place > 0 ? { Prev: top[place - 1]! } : {}), ...(place >= 0 && place < top.length - 1 ? { Next: top[place + 1]! } : {}),
      ...(index === 0 ? { First: items[2]!, Last: items[2]!, Count: 1 } : {}),
    }));
  });
  context.assign(outline, context.obj({ Type: 'Outlines', First: top[0]!, Last: top.at(-1)!, Count: count }));
  catalog.set(name('Outlines'), outline);
  catalog.set(name('OpenAction'), context.obj([pages[2]!, 'Fit']));
  catalog.set(name('Threads'), context.obj([{ I: { Title: text(mark(tag, 3)) } }]));
  catalog.set(name('PageLabels'), context.obj({ Nums: [0, { S: 'r' }, 2, { S: 'D', P: text('A-') }] }));

  // Put the sizes on the page tree, as many programs do.
  const tree = catalog.Pages();
  tree.set(name('Resources'), resources);
  tree.set(name('Rotate'), PDFNumber.of(90));
  for (const { node } of document.getPages()) node.delete(name('Resources'));
  return document.save();
}

/** All text in a file: every object, also in compressed streams, and the bytes themselves. */
export async function everything(bytes: Uint8Array): Promise<string> {
  const { context } = await PDFDocument.load(bytes, { updateMetadata: false });
  const latin1 = new TextDecoder('latin1');
  const parts = [latin1.decode(bytes)];
  for (const [, object] of context.enumerateIndirectObjects()) {
    const text = object.toString();
    parts.push(text, text.replace(/<([0-9A-Fa-f]{8,})>/g, (_, hex: string) => PDFHexString.of(hex).decodeText()));
    if (object instanceof PDFRawStream) parts.push(latin1.decode(decodePDFRawStream(object).decode()));
  }
  return parts.join('\n');
}
