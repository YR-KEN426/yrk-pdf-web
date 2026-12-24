import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFString, decodePDFRawStream } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, test } from 'vitest';
import { assemble, pageCount, type PagePlan } from '../src/pdf/assemble';
import { asDict, asItems, reachable, treePairs } from '../src/pdf/objects';
import { writePdf } from '../src/pdf/save';
import { everything, mark, richPdf } from './rich-pdf';

const name = PDFName.of;
const load = (bytes: Uint8Array) => PDFDocument.load(bytes, { updateMetadata: false });
const plan = (...pages: (number | [source: number, page: number, rotation?: number])[]): PagePlan[] =>
  pages.map(page => typeof page === 'number' ? { source: 0, index: page - 1, rotation: 0 } : { source: page[0], index: page[1] - 1, rotation: page[2] ?? 0 });

test.each([[plan(1, 2)], [plan(1)]])('drops Illustrator artwork on save %#', async (pages) => {
  const source = await PDFDocument.create();
  const { context, catalog } = source;
  const first = source.addPage().node;
  const second = source.addPage().node;
  for (const [index, node] of [catalog, first, second].entries()) {
    const data = context.register(context.stream('private artwork ' + index));
    const info = context.obj({ Illustrator: { Private: { AIPrivateData: data } } });
    if (node === first) info.set(name('Other'), context.obj({ Version: 1 }));
    node.set(name('PieceInfo'), context.register(info));
  }
  const bytes = await build([await source.save()], pages);
  expect(new TextDecoder().decode(bytes)).not.toContain('private artwork');
  const saved = await load(bytes);
  expect(saved.catalog.has(name('PieceInfo'))).toBe(false);
  const info = asDict(saved, saved.getPage(0).node.get(name('PieceInfo')));
  expect(info?.keys()).toEqual([name('Other')]);
  expect(saved.getPages()[1]?.node.has(name('PieceInfo'))).toBeFalsy();
});

async function build(files: Uint8Array[], pages: PagePlan[], unreadable = false): Promise<Uint8Array> {
  const { document, complete } = assemble(await Promise.all(files.map(load)), pages);
  expect(complete).toBe(!unreadable);
  expect(pageCount(document)).toBe(pages.length);
  const bytes = await writePdf(document);
  await expectSound(bytes, pages.length);
  return bytes;
}

/** Checks the file itself: nothing dangles, every page object is in use and every link and bookmark works. */
async function expectSound(bytes: Uint8Array, count: number): Promise<void> {
  const document = await load(bytes);
  const { context } = document;
  const { dicts, arrays } = reachable(document);
  for (const value of [...dicts.flatMap(dict => dict.values()), ...arrays.flatMap(array => array.asArray())]) {
    if (value instanceof PDFRef) expect(context.lookup(value), value.toString()).toBeDefined();
  }
  expect(dicts.filter(dict => dict.get(name('Type')) === name('Page'))).toHaveLength(count);
  expect(document.getPages()).toHaveLength(count);
}

async function view(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  const pdf = await task.promise;
  const pages = [];
  for (let index = 1; index <= pdf.numPages; index++) {
    const page = await pdf.getPage(index);
    const { items } = await page.getTextContent();
    const annotations = await page.getAnnotations();
    pages.push({
      text: items.map(item => 'str' in item ? item.str : '').join('|'),
      rotate: page.rotate,
      links: await Promise.all(annotations.filter(item => item.subtype === 'Link').map(async item => {
        const target = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest as unknown[];
        return await pdf.getPageIndex(target![0] as never) + 1;
      })),
      fields: Object.fromEntries(annotations.filter(item => item.subtype === 'Widget').map(item => [item.fieldName, item.fieldValue])) as Record<string, string>,
    });
  }
  type Item = Awaited<ReturnType<typeof pdf.getOutline>>[number];
  const outline = async (items: Item[]): Promise<unknown[]> => Promise.all(items.map(async item => [
    item.title, item.dest ? await pdf.getPageIndex((item.dest as unknown[])[0] as never) + 1 : undefined, ...await outline(item.items),
  ]));
  const result = { pages, outline: await outline(await pdf.getOutline() ?? []), labels: await pdf.getPageLabels() };
  await task.destroy();
  return result;
}

describe('one file', () => {
  test('leaves nothing of a removed page in the file', async () => {
    const source = await richPdf('A');
    for (const kept of [[1, 2], [1], [4, 1, 2], [2, 4], [3]]) {
      const all = await everything(await build([source], plan(...kept)));
      for (let page = 1; page <= 4; page++) {
        if (kept.includes(page)) expect(all).toContain(mark('A', page));
        else expect(all.includes(mark('A', page)), `page ${page} is gone`).toBe(false);
      }
    }
  });

  test('keeps links, bookmarks, form values and labels of the pages that stay', async () => {
    const { pages, outline, labels } = await view(await build([await richPdf('A')], plan(4, 2, 1)));
    expect(pages.map(page => page.text)).toEqual([4, 2, 1].map(page => `${mark('A', page)}|${mark('A', page)} image`));
    expect(pages.map(page => page.rotate)).toEqual([90, 90, 90]);
    expect(pages.map(page => page.links)).toEqual([[3], [], [2]]);
    expect(pages[2]!.fields).toEqual({ field1: mark('A', 1), both: 'A-both' });
    expect(outline).toEqual([[mark('A', 1), 3], [mark('A', 2), 2], [mark('A', 4), 1]]);
    expect(labels).toEqual(['A-2', 'ii', 'i']);
  });

  test('puts a bookmark in the place of its heading when only the heading goes away', async () => {
    const { outline } = await view(await build([await richPdf('A')], plan(3, 4)));
    expect(outline).toEqual([[mark('A', 3), 1], [mark('A', 4), 2]]);
  });

  test('turns pages on top of their own rotation', async () => {
    const { pages } = await view(await build([await richPdf('A')], plan([0, 1, 270], [0, 2, 90], [0, 3, -180], [0, 4])));
    expect(pages.map(page => page.rotate)).toEqual([0, 180, 270, 90]);
  });

  test('keeps the structure for screen readers of kept pages only', async () => {
    const document = await load(await build([await richPdf('A')], plan(1, 2)));
    const root = asDict(document, document.catalog.get(name('StructTreeRoot')))!;
    const [section, second] = asItems(document, root.get(name('K'))).map(kid => asDict(document, kid)!);
    expect(section!.has(name('ActualText'))).toBe(false);
    expect(asItems(document, section!.get(name('K')))).toHaveLength(1);
    expect(second!.get(name('Pg'))).toBe(document.getPage(1).ref);
  });

  test('still works when content cannot be read, and when a file lists one page twice', async () => {
    const source = await load(await richPdf('A'));
    const [first] = source.getPages();
    source.context.assign(first!.node.get(name('Contents')) as PDFRef, PDFRawStream.of(source.context.obj({ Filter: 'Unknown' }), new Uint8Array([1])));
    const tree = source.catalog.Pages();
    tree.Kids().push(first!.ref);
    tree.set(name('Count'), PDFNumber.of(5));
    const saved = await load(await build([await source.save()], plan(1, 5, 2), true));
    expect(new Set(saved.getPages().map(page => page.ref)).size).toBe(3);
  });
});

describe('several files', () => {
  test('joins pages in any order and keeps what belongs to them', async () => {
    const bytes = await build([await richPdf('A'), await richPdf('B', 3)], plan([1, 1], [0, 1], [0, 2], [1, 2, 90]));
    const all = await everything(bytes);
    for (const gone of [mark('A', 3), mark('A', 4), mark('B', 3)]) expect(all).not.toContain(gone);
    const { pages, outline } = await view(bytes);
    expect(pages.map(page => page.text.split('|')[0])).toEqual([mark('B', 1), mark('A', 1), mark('A', 2), mark('B', 2)]);
    expect(pages.map(page => page.rotate)).toEqual([90, 90, 90, 180]);
    expect(pages.map(page => page.links)).toEqual([[4], [3], [], []]);
    expect(outline).toEqual([[mark('B', 1), 1], [mark('B', 2), 4], [mark('A', 1), 2], [mark('A', 2), 3]]);
    // Both files have fields with the same names. Each keeps its own value.
    expect(pages[0]!.fields).toEqual({ field1: mark('B', 1), both: 'B-both' });
    expect(pages[1]!.fields).toEqual({ field1_2: mark('A', 1), both_2: 'A-both' });
  });

  test('says when formulas of a joined form may use the wrong fields', async () => {
    const form = async (field: string, calculated = true) => {
      const document = await PDFDocument.create();
      const { context } = document;
      const page = document.addPage([100, 100]);
      const ref = context.register(context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of(field), Rect: [0, 0, 10, 10], P: page.ref }));
      page.node.set(name('Annots'), context.obj([ref]));
      document.catalog.set(name('AcroForm'), context.obj({ Fields: [ref], ...calculated && { CO: [ref] } }));
      return document;
    };
    const joined = async (...files: Promise<PDFDocument>[]) => assemble(await Promise.all(files), plan([0, 1], [1, 1])).formulas;
    expect(await joined(form('total'), form('total'))).toBe(false);
    expect(await joined(form('total'), form('sum'))).toBe(true);
    expect(await joined(form('total'), form('total', false))).toBe(true);
  });

  test('ties every page to its own structure', async () => {
    const document = await load(await build([await richPdf('A'), await richPdf('B')], plan(1, 2, [1, 1], [1, 2])));
    const root = asDict(document, document.catalog.get(name('StructTreeRoot')))!;
    const parents = new Map(treePairs(document, root.get(name('ParentTree')), 'Nums').map(([number, value]) => [(number as PDFNumber).asNumber(), value]));
    const numbers = document.getPages().map(page => (page.node.get(name('StructParents')) as PDFNumber).asNumber());
    expect(new Set(numbers).size).toBe(4);
    document.getPages().forEach((page, index) => {
      const [element] = asItems(document, parents.get(numbers[index]!));
      expect(asDict(document, element)!.get(name('Pg'))).toBe(page.ref);
    });
    expect(asDict(document, root.get(name('RoleMap')))!.keys().map(String).sort()).toEqual(['/ARole', '/BRole']);
  });

  test('keeps hidden layers hidden', async () => {
    const layered = async (config: (layer: PDFRef) => object) => {
      const document = await PDFDocument.create();
      document.addPage();
      const layer = document.context.register(document.context.obj({ Type: 'OCG', Name: 'Layer' }));
      document.catalog.set(name('OCProperties'), document.context.obj({ OCGs: [layer], D: config(layer) } as never));
      return document.save();
    };
    const files = [await layered(() => ({})), await layered(layer => ({ OFF: [layer] })), await layered(() => ({ BaseState: 'OFF' }))];
    const document = await load(await build(files, plan([0, 1], [1, 1], [2, 1])));
    const layers = asDict(document, document.catalog.get(name('OCProperties')))!;
    const all = asItems(document, layers.get(name('OCGs')));
    expect(all).toHaveLength(3);
    expect(asItems(document, asDict(document, layers.get(name('D')))!.get(name('OFF')))).toEqual(all.slice(1));
  });

  test('joins a long list of bookmarks and pages', async () => {
    const long = async () => {
      const document = await PDFDocument.create();
      const { context, catalog } = document;
      const refs = Array.from({ length: 3000 }, () => document.addPage([200, 200]).ref);
      const root = context.nextRef();
      const items = refs.map(() => context.nextRef());
      items.forEach((ref, index) => context.assign(ref, context.obj({
        Title: 'x', Parent: root, Dest: [refs[index]!, 'Fit'], ...(items[index + 1] ? { Next: items[index + 1]! } : {}), ...(index ? { Prev: items[index - 1]! } : {}),
      })));
      context.assign(root, context.obj({ First: items[0]!, Last: items.at(-1)!, Count: 3000 }));
      catalog.set(name('Outlines'), root);
      return document.save();
    };
    const file = await long();
    const pages = [0, 1].flatMap(source => Array.from({ length: 2999 }, (_, index) => ({ source, index, rotation: 0 })));
    const { document } = assemble([await load(file), await load(file)], pages);
    expect(pageCount(document)).toBe(5998);
    expect((asDict(document, document.catalog.get(name('Outlines')))!.get(name('Count')) as PDFNumber).asNumber()).toBe(5998);
  }, 20_000);
});

test('the test file really has the content that must go away', async () => {
  const source = await richPdf('A');
  const all = await everything(source);
  expect(all.split(mark('A', 3)).length).toBeGreaterThan(8);
  const document = await load(source);
  expect(document.catalog.get(name('Threads'))).toBeInstanceOf(PDFArray);
  expect(document.getPage(0).node.get(name('Contents'))).toBeInstanceOf(PDFRef);
  expect(asDict(document, document.catalog.get(name('AcroForm')))).toBeInstanceOf(PDFDict);
});

test('drops masks and fonts only removed pages use, and keeps what glyphs draw', async () => {
  const source = await PDFDocument.create();
  const { context } = source;
  const stream = (text: string, dict = {}) => context.register(context.stream(text, dict));
  const form = (text: string) => stream(`% ${text}`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] });
  const mask = (text: string) => context.register(context.obj({ SMask: { S: 'Alpha', G: form(text) } }));
  const font = (text: string) => context.register(context.obj({
    Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 1, 1], FontMatrix: [1, 0, 0, 1, 0, 0], FirstChar: 65, LastChar: 65, Widths: [1],
    Encoding: { Differences: [65, 'a'] }, CharProcs: { a: stream(`1 0 d0 /Glyph Do % ${text}`) },
  }));
  const resources = context.register(context.obj({
    ExtGState: { G1: mask('MASK-ONE'), G2: mask('MASK-TWO') }, Font: { F1: font('FONT-ONE'), F2: font('FONT-TWO') }, XObject: { Glyph: form('GLYPH-IMAGE') },
  }));
  for (const number of [1, 2]) {
    const { node } = source.addPage();
    node.set(PDFName.of('Resources'), resources);
    node.set(PDFName.of('Contents'), stream(`/G${number} gs BT /F${number} 9 Tf (A) Tj ET`));
  }
  const { document, complete } = assemble([await load(await source.save())], [{ source: 0, index: 0, rotation: 0 }]);
  expect(complete).toBe(true);
  const text = document.context.enumerateIndirectObjects()
    .map(([, object]) => object instanceof PDFRawStream ? new TextDecoder('latin1').decode(decodePDFRawStream(object).decode()) : '').join('\n');
  for (const kept of ['MASK-ONE', 'FONT-ONE', 'GLYPH-IMAGE']) expect(text).toContain(kept);
  for (const gone of ['MASK-TWO', 'FONT-TWO']) expect(text).not.toContain(gone);
});

describe('what Codex found in review', () => {
  const contents = (document: PDFDocument) => document.context.enumerateIndirectObjects().map(([, object]) => object instanceof PDFRawStream
    ? `${object.dict} ${new TextDecoder('latin1').decode(decodePDFRawStream(object).decode())}` : object.toString()).join('\n');
  const first: PagePlan[] = [{ source: 0, index: 0, rotation: 0 }];
  const both: PagePlan[] = [{ source: 0, index: 0, rotation: 0 }, { source: 1, index: 0, rotation: 0 }];

  test('drops images that are listed on a kept page, or named only in text there', async () => {
    const source = await PDFDocument.create();
    const { context } = source;
    const stream = (text: string, dict = {}) => context.register(context.stream(text, dict));
    const form = (text: string, dict = {}) => stream(text, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], ...dict });
    const [one, two, three, inline] = ['IMAGE-ONE', 'IMAGE-TWO', 'IMAGE-THREE', 'IMAGE-FOUR'].map(text => form(`% ${text}`));
    const outer = form('/In Do', { Resources: { XObject: { In: inline, Two: two } } });
    for (const text of [
      'q /One Do /Outer Do Q % /Two Do\n(/Two Do \\) \\( /Three) Tj BI /W 1 /H 1 /BPC 8 /CS /G ID (\xff EI(\xfe\xff EI Q /Span <</K /Two>> BDC EMC', '/Two Do /Three Do',
    ]) {
      const { node } = source.addPage();
      node.set(name('Resources'), context.obj({ XObject: { One: one, Two: two, Three: three, Outer: outer } }));
      node.set(name('Contents'), context.register(context.flateStream(Uint8Array.from(text, char => char.charCodeAt(0)))));
    }
    const { document, complete } = assemble([await load(await source.save())], first);
    expect(complete).toBe(true);
    const text = contents(document);
    for (const kept of ['IMAGE-ONE', 'IMAGE-FOUR']) expect(text).toContain(kept);
    for (const gone of ['IMAGE-TWO', 'IMAGE-THREE']) expect(text).not.toContain(gone);
  });

  test.each(['(never closed /One Do', 'BI /W 1 /H 1 /BPC 8 /CS /G ID \xff EI %abcdefghijkl /Q EI /One Do', '\x01\x02 /One Do'])('keeps everything a damaged page may use, and says so: %j', async content => {
    const source = await PDFDocument.create();
    const { context } = source;
    const form = context.register(context.stream('% IMAGE', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] }));
    for (let index = 0; index < 2; index++) {
      const { node } = source.addPage();
      node.set(name('Resources'), context.obj({ XObject: { One: form } }));
      node.set(name('Contents'), context.register(context.stream(content)));
    }
    const { document, complete } = assemble([await load(await source.save())], first);
    expect(complete).toBe(false);
    expect(contents(document)).toContain('% IMAGE');
  });

  test('drops the second copy of a form and the text of a group that lost a page', async () => {
    const source = await PDFDocument.create();
    const { context, catalog } = source;
    const pages = [source.addPage(), source.addPage()];
    const fields = pages.map((page, index) => {
      const field = context.register(context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', Rect: [0, 0, 9, 9], T: PDFString.of(`f${index}`), P: page.ref }));
      page.node.set(name('Annots'), context.obj([field]));
      return field;
    });
    catalog.set(name('AcroForm'), context.obj({ Fields: fields, XFA: context.register(context.stream('SECRET-XFA')) }));
    const paragraph = context.register(context.obj({ S: 'P', K: pages.map((page, index) => ({ Type: 'MCR', Pg: page.ref, MCID: index })) }));
    const group = context.register(context.obj({ S: 'Sect', ActualText: PDFString.of('SECRET-GROUP'), K: context.register(context.obj({ S: 'Div', K: [paragraph] })) }));
    catalog.set(name('StructTreeRoot'), context.register(context.obj({ Type: 'StructTreeRoot', K: [group] })));
    const text = contents(assemble([await load(await source.save())], first).document);
    expect(text).toContain('/S /Sect');
    expect(text).not.toMatch(/SECRET/);
  });

  test('drops the second copy of a form of an added file, also when the first has no form', async () => {
    const [one, two] = [await PDFDocument.create(), await PDFDocument.create()];
    one.addPage();
    const page = two.addPage();
    const field = two.context.register(two.context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', Rect: [0, 0, 9, 9], T: PDFString.of('f'), P: page.ref }));
    page.node.set(name('Annots'), two.context.obj([field]));
    two.catalog.set(name('AcroForm'), two.context.obj({ Fields: [field], XFA: two.context.register(two.context.stream('SECRET-XFA')) }));
    const { document } = assemble([await load(await one.save()), await load(await two.save())], both);
    expect(document.catalog.has(name('AcroForm'))).toBe(true);
    expect(contents(document)).not.toContain('SECRET-XFA');
  });

  test('opens at a named place, and survives wrong types in number trees', async () => {
    const source = await PDFDocument.create();
    const { context, catalog } = source;
    const pages = [source.addPage(), source.addPage()];
    catalog.set(name('Dests'), context.obj({ Start: [pages[0]!.ref, 'Fit'] }));
    catalog.set(name('OpenAction'), name('Start'));
    catalog.set(name('PageLabels'), context.obj({ Nums: ['Wrong', { S: 'r' }] }));
    catalog.set(name('StructTreeRoot'), context.obj({ K: [{ S: 'P', Pg: pages[0]!.ref, K: 0 }], ParentTree: { Nums: ['Wrong', null] } }));
    const file = await source.save();
    const { document } = assemble([await load(file)], first);
    expect((document.catalog.lookup(name('OpenAction')) as PDFArray).get(0)).toBe(document.getPages()[0]!.ref);
    expect(pageCount(assemble([await load(file), await load(file)], both).document)).toBe(2);
  });

  test('keeps fonts and heading names of joined files apart', async () => {
    const file = async (font: string, role: string) => {
      const source = await PDFDocument.create();
      const { context, catalog } = source;
      const page = source.addPage();
      const field = context.register(context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', Rect: [0, 0, 9, 9], T: PDFString.of(font), DA: PDFString.of('/Helv 9 %size\nTf 0 g'), P: page.ref }));
      page.node.set(name('Annots'), context.obj([field]));
      catalog.set(name('AcroForm'), context.obj({ Fields: [field], DR: { Font: { Helv_2: { Type: 'Font', BaseFont: 'Times-Roman' }, Helv: context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: font })) } } }));
      const element = context.register(context.obj({ Type: 'StructElem', S: 'Title', Pg: page.ref, K: 0 }));
      catalog.set(name('StructTreeRoot'), context.register(context.obj({ K: [element], RoleMap: { Title: role, Title_2: 'H2' } })));
      return load(await source.save());
    };
    const { document } = assemble([await file('Helvetica', 'H1'), await file('Courier', 'P')], both);
    const { dicts } = reachable(document);
    const styles = dicts.filter(dict => dict.has(name('DA'))).map(dict => String(dict.get(name('DA')))).sort();
    expect(styles).toEqual(['(/Helv 9 %size\nTf 0 g)', '(/Helv_3 9 %size\nTf 0 g)']);
    const fonts = asDict(document, asDict(document, asDict(document, document.catalog.get(name('AcroForm')))!.get(name('DR')))!.get(name('Font')))!;
    expect(String(asDict(document, fonts.get(name('Helv_3')))!.get(name('BaseFont')))).toBe('/Courier');
    expect(dicts.filter(dict => dict.get(name('Type')) === name('StructElem')).map(dict => String(dict.get(name('S')))).sort()).toEqual(['/Title', '/Title_3']);
    const roles = asDict(document, asDict(document, document.catalog.get(name('StructTreeRoot')))!.get(name('RoleMap')))!;
    expect(roles.entries().map(String).sort()).toEqual(['/Title,/H1', '/Title_2,/H2', '/Title_3,/P']);
  });
});

describe('what Kimi found in review', () => {
  const at = (source: number, index: number): PagePlan => ({ source, index, rotation: 0 });

  /** Each page has a layer of its own, named after it. */
  async function layered(tag: string, configuration: object | undefined) {
    const document = await PDFDocument.create();
    const { context, catalog } = document;
    const groups = [1, 2].map(number => context.register(context.obj({ Type: 'OCG', Name: PDFString.of(`${tag}${number}`) })));
    for (const group of groups) {
      const { node } = document.addPage();
      node.set(name('Resources'), context.obj({ Properties: { L: group } }));
      node.set(name('Contents'), context.register(context.stream('/OC /L BDC EMC')));
    }
    catalog.set(name('OCProperties'), context.obj({ OCGs: groups, ...configuration && { D: { Order: [PDFString.of('Top'), [PDFString.of(`Group${tag}`), groups[1]!], groups[0]!], ON: groups, ...configuration } } }));
    return load(await document.save());
  }
  const layers = (document: PDFDocument, list: string) => {
    const properties = asDict(document, document.catalog.get(name('OCProperties')))!;
    const holder = list === 'OCGs' ? properties : asDict(document, properties.get(name('D')))!;
    return asItems(document, holder.get(name(list))).map(ref => (asDict(document, ref)?.get(name('Name')) as PDFString | undefined)?.decodeText() ?? String(document.context.lookup(ref)));
  };

  test('drops the names of layers that were only on removed pages', async () => {
    const { document } = assemble([await layered('Layer', {})], [at(0, 0)]);
    const text = reachable(document).arrays.join(' ') + reachable(document).dicts.join(' ');
    expect(text).not.toMatch(/Layer2|GroupLayer/);
    expect([layers(document, 'OCGs'), layers(document, 'ON'), layers(document, 'Order')]).toEqual([['Layer1'], ['Layer1'], ['(Top)', 'Layer1']]);
  });

  test('keeps hidden layers hidden when the first file has no settings', async () => {
    const hidden = await layered('B', { ON: [], BaseState: 'OFF' });
    const { document } = assemble([await layered('A', undefined), hidden], [at(0, 0), at(0, 1), at(1, 0), at(1, 1)]);
    expect(layers(document, 'OFF')).toEqual(['B1', 'B2']);
  });

  test('keeps links to a page that a broken file lists twice', async () => {
    const source = await PDFDocument.create();
    const page = source.addPage();
    source.catalog.set(name('OpenAction'), source.context.obj([page.ref, 'Fit']));
    source.catalog.Pages().set(name('Kids'), source.context.obj([page.ref, page.ref]));
    source.catalog.Pages().set(name('Count'), PDFNumber.of(2));
    const { document } = assemble([await load(await source.save({ addDefaultPage: false }))], [at(0, 0)]);
    expect([pageCount(document), document.catalog.has(name('OpenAction'))]).toEqual([1, true]);
  });

  test('keeps how added fields are aligned and drawn, and reads long names', async () => {
    const file = async (settings: object) => {
      const source = await PDFDocument.create();
      const page = source.addPage();
      const field = source.context.register(source.context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', Rect: [0, 0, 9, 9], T: PDFString.of('f'), P: page.ref }));
      page.node.set(name('Annots'), source.context.obj([field]));
      source.catalog.set(name('AcroForm'), source.context.obj({ Fields: [field], ...settings }));
      source.catalog.set(name('Names'), source.context.obj({ Dests: { Names: [PDFString.of('x'.repeat(300_000)), [page.ref, 'Fit']] } }));
      return load(await source.save());
    };
    const { document } = assemble([await file({ Q: 1, NeedAppearances: false }), await file({ NeedAppearances: true })], [at(0, 0), at(1, 0)]);
    const form = asDict(document, document.catalog.get(name('AcroForm')))!;
    expect(String(form.get(name('NeedAppearances')))).toBe('true');
    expect(asItems(document, form.get(name('Fields'))).map(field => String(asDict(document, field)!.get(name('Q'))))).toEqual(['undefined', '0']);
  });
});
