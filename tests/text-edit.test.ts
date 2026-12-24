import { PDFDocument, PDFName, PDFString, StandardFonts, type PDFObject } from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, expect, test, vi } from 'vitest';
import { assemble } from '../src/pdf/assemble';
import { asDict, removeUnused } from '../src/pdf/objects';
import { UnreadablePage, alignmentOf, bytesToText, readPageText, tokenize } from '../src/pdf/page-text';
import { changeLines, withoutLines } from '../src/pdf/text-edit';
import { loadFonts, naturalWidth, type Fonts } from '../src/thai/text-box';

let fonts: Fonts;
beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: URL) => new Response(readFileSync(url)));
  fonts = await loadFonts();
});

/** A page with the given content. F1 is Helvetica, F2 has two bytes for each letter. */
async function made(content: string | Uint8Array, change?: (document: PDFDocument, resources: Map<string, PDFObject>) => void): Promise<PDFDocument> {
  const document = await PDFDocument.create();
  const { context } = document;
  const page = document.addPage([400, 300]);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const codes = context.register(context.stream('1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfrange <8081> <8083> <0041> endbfrange 1 beginbfchar <0028> <0E01> endbfchar'));
  const wide = context.register(context.obj({
    Type: 'Font', Subtype: 'Type0', BaseFont: 'Test-Bold', Encoding: 'Identity-H', ToUnicode: codes,
    DescendantFonts: [{ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'Test-Bold', DW: 500, W: [0x8081, [600, 700]] }],
  }));
  await document.flush();
  const resources = new Map<string, PDFObject>([['Font', context.obj({ F1: font.ref, F2: wide })]]);
  change?.(document, resources);
  page.node.set(PDFName.of('Resources'), context.obj(Object.fromEntries(resources)));
  page.node.set(PDFName.of('Contents'), context.register(context.stream(content)));
  return assemble([document], [{ source: 0, index: 0, rotation: 0 }]).document;
}
const textOf = async (...args: Parameters<typeof made>) => {
  const document = await made(...args);
  return readPageText(document, document.getPage(0).node);
};

async function read(document: PDFDocument): Promise<{ text: string; x: number; y: number }[]> {
  const task = getDocument({ data: await document.save(), verbosity: 0 });
  const { items } = await (await (await task.promise).getPage(1)).getTextContent();
  await task.destroy();
  return items.flatMap(item => 'str' in item && item.str.trim() ? [{ text: item.str, x: item.transform[4] as number, y: item.transform[5] as number }] : []);
}

test('reads every way to write a string', () => {
  const strings = tokenize('(a\\(b\\)(c)\\101\\\n\\n) <4 1 4> (\\\\)').flatMap(token => token.kind === 'string' ? [String.fromCharCode(...token.value)] : []);
  expect(strings).toEqual(['a(b)(c)A\n', 'A@', '\\']);
  expect(bytesToText(new Uint8Array([0x80, 0x9f, 0xff]))).toBe('\x80\x9f\xff');
  expect(tokenize('-.5 +3 4. --6').map(token => token.kind === 'number' && token.value)).toEqual([-0.5, 3, 4, -6]);
  expect(() => tokenize('(open')).toThrow(UnreadablePage);
});

test('finds lines, spaces that are only room, and cells next to each other', async () => {
  const { lines } = await textOf(`BT /F1 10 Tf 50 200 Td [(Two) -400 (words)] TJ ET
    /TD <</MCID 0>> BDC BT /F1 10 Tf 50 150 Td (1) Tj ET EMC /TD <</MCID 1>> BDC BT /F1 10 Tf 61 150 Td (800.00) Tj ET EMC
    BT /F1 10 Tf 12 TL 50 100 Td (first) Tj (next) ' 0 1 (last) " ET`);
  expect(lines.map(line => line.text)).toEqual(['Two words', '1', '800.00', 'first', 'next', 'last']);
  expect(lines[4]).toMatchObject({ x: 50, y: 88, size: 10, bold: false, incomplete: false });
  expect(lines.every(line => !line.refusal)).toBe(true);
});

test('reads two-byte fonts whose bytes are not plain letters', async () => {
  const content = Uint8Array.from('BT /F2 10 Tf 50 200 Td (\x80\x81\x80\x82\x00\\() Tj ET', char => char.charCodeAt(0));
  const document = await made(content);
  const page = readPageText(document, document.getPage(0).node);
  expect(page.lines).toMatchObject([{ text: 'ABก', bold: true, length: 18 }]);
  expect(withoutLines(page, page.lines)).toContain('[-600 -700 -500] TJ');
});

test.each([
  ['hidden', '3 Tr'], ['style', '1 Tr'], ['style', '/Ink cs 1 scn'], ['style', '/P1 scn'], ['style', '/Faint gs'], ['style', '1 0 .3 1 0 0 cm'], ['style', '-1 0 0 1 200 0 cm'],
  ['unreadable', '/F3 10 Tf'], ['unreadable', '/F4 10 Tf'],
] as const)('leaves text alone that is %s after "%s"', async (refusal, before) => {
  const { lines } = await textOf(`q /F1 10 Tf ${before} BT 50 200 Td (Words) Tj ET Q BT /F1 10 Tf 50 100 Td (Plain) Tj ET`, ({ context }, resources) => {
    resources.set('ColorSpace', context.obj({ Ink: ['Separation', 'Gold', 'DeviceCMYK', {}] }));
    resources.set('ExtGState', context.obj({ Faint: { ca: 0.5 } }));
    const list = asDict({ context } as PDFDocument, resources.get('Font'))!;
    list.set(PDFName.of('F3'), context.obj({ Type: 'Font', Subtype: 'Type3' }));
  });
  expect(lines.map(line => line.refusal)).toEqual([refusal, undefined]);
});

test('knows the colors text can have', async () => {
  const { lines } = await textOf(`BT /F1 10 Tf 50 200 Td 1 0 0 rg (red) Tj 0 -20 Td 0 0 0 1 k (ink) Tj 0 -20 Td /Own cs (new) Tj .5 scn (gray) Tj ET`, ({ context }, resources) => {
    resources.set('ColorSpace', context.obj({ Own: ['ICCBased', context.register(context.stream('x', { N: 1 }))] }));
  });
  expect(lines.map(line => line.color)).toEqual([[1, 0, 0], [0, 0, 0], [0, 0, 0]]);
});

test('does not take content apart that it does not understand', async () => {
  for (const content of ['BI /W 1 /H 1 ID x EI BT /F1 10 Tf (a) Tj ET', 'BT /F1 Tf (a) Tj ET', '(open']) await expect(textOf(content)).rejects.toThrow(UnreadablePage);
});

test('changes one line and nothing else', async () => {
  const document = await made('q BT /F1 10 Tf 50 200 Td (Total ) Tj (1,250.00) Tj ( THB) Tj 0 -30 Td [(Keep) -5000 (Old words)-3000(End)] TJ ET Q');
  const { lines } = readPageText(document, document.getPage(0).node);
  expect(lines.map(line => line.text)).toEqual(['Total 1,250.00 THB', 'Keep', 'Old words', 'End']);
  const before = await read(document);
  const result = await changeLines(document, 0, [{ line: 2, text: 'ข้อความใหม่ น้ำ', bold: true, align: 'left' }], fonts);
  expect(result).toMatchObject({ left: false, removed: 'Old words' });
  const after = await read(document);
  expect(after.map(item => item.text).join('|')).not.toContain('Old');
  for (const text of ['Total 1,250.00 THB', 'Keep', 'End']) {
    const [old, now] = [before, after].map(items => items.find(item => item.text.includes(text)));
    expect(now!.x).toBeCloseTo(old!.x, 1);
  }
  removeUnused(document);
  const again = readPageText(document, document.getPage(0).node).lines;
  expect(again.at(-1)).toMatchObject({ text: 'ข้อความใหม่ น้ำ', bold: true, incomplete: false });
  expect(again.at(-1)!.x).toBeCloseTo(lines[2]!.x, 1);
  expect(again.at(-1)!.y).toBeCloseTo(lines[2]!.y, 1);
});

test('changes several lines, takes one out, and holds the right edge', async () => {
  const document = await made('BT /F1 10 Tf 50 200 Td [(One) -5000 (Two)] TJ 0 1 -1 0 300 50 Tm (Turned) Tj ET');
  const { lines } = readPageText(document, document.getPage(0).node);
  await changeLines(document, 0, [{ line: 0, text: '', bold: false, align: 'left' }, { line: 1, text: 'Longer', bold: false, align: 'right' }, { line: 2, text: 'Up', bold: false, align: 'center' }], fonts);
  const again = readPageText(document, document.getPage(0).node).lines;
  expect(again.map(line => line.text)).toEqual(['Longer', 'Up']);
  expect(again[0]!.x + again[0]!.length).toBeCloseTo(lines[1]!.x + lines[1]!.length, 0);
  expect(again[1]!.angle).toBeCloseTo(Math.PI / 2, 3);
  expect(again[1]!.x).toBeCloseTo(300, 1);
});

test('takes the old words out of marked content, or leaves the line alone', async () => {
  const document = await made('/Span <</ActualText (Secret words)>> BDC BT /F1 10 Tf 50 200 Td (Secret words) Tj ET EMC');
  await changeLines(document, 0, [{ line: 0, text: 'Open', bold: false, align: 'left' }], fonts);
  expect(readPageText(document, document.getPage(0).node).content).not.toContain('Secret');
  const { lines } = await textOf('/Span <</ActualText (Secret words)>> BDC BT /F1 10 Tf 50 200 Td (Secret) Tj 0 -50 Td (words) Tj ET EMC');
  expect(lines.map(line => line.refusal)).toEqual(['shared', 'shared']);
  const tagged = await textOf('BT /F1 10 Tf 50 200 Td (Secret words) Tj ET', ({ context, catalog }) => {
    catalog.set(PDFName.of('StructTreeRoot'), context.obj({ K: { ActualText: PDFString.of('The Secret words') } }));
  });
  expect(tagged.lines[0]!.refusal).toBe('shared');
});

test('says when the old text is still somewhere else', async () => {
  for (const [text, left] of [['Other', true], ['My Secret words', false]] as const) {
    const document = await made('BT /F1 10 Tf 50 200 Td (Secret words) Tj ET', ({ context, catalog }) => {
      catalog.set(PDFName.of('Outlines'), context.register(context.obj({ First: { Title: PDFString.of('1. Secret  words') } })));
    });
    expect((await changeLines(document, 0, [{ line: 0, text, bold: false, align: 'left' }], fonts)).left).toBe(left);
  }
});

test('holds the edge that lines share', async () => {
  const { lines } = await textOf('BT /F1 10 Tf 50 200 Td (Name) Tj 0 -20 Td (Longer name) Tj 200 20 Td (Words) Tj -11.12 -20 Td (11Words) Tj ET BT /F1 10 Tf 300 50 Td (12.50) Tj ET');
  expect(lines.map(line => alignmentOf(line, lines))).toEqual(['left', 'left', 'right', 'right', 'right']);
});

test('keeps what follows in place when letters and words are spaced', async () => {
  const document = await made('BT /F1 10 Tf 20 Tc 7 Tw 80 Tz 50 200 Td (A ) Tj (B) Tj 0 Tc 0 Tw 0 -30 Td (End) Tj ET');
  const x = () => readPageText(document, document.getPage(0).node).glyphs.find(glyph => glyph.text === 'B')!.x;
  // Room between letters is not multiplied by the size of the font.
  const before = (await read(document)).find(item => item.text === 'B')!.x;
  expect(x()).toBeCloseTo(before, 1);
  await changeLines(document, 0, [{ line: 0, text: 'X', bold: false, align: 'left' }], fonts);
  // Not read with pdf.js: it counts the room between letters once more for a number at the start, though it draws B in place.
  expect(x()).toBeCloseTo(before, 1);
});

test('leaves text alone that is cut off by its surroundings', async () => {
  const text = 'BT /F1 10 Tf 50 200 Td (Secret) Tj ET Q';
  const refusalOf = async (clip: string) => (await textOf(`q ${clip} ${text}`)).lines[0]!.refusal;
  for (const clip of ['0 0 5 5 re W n', '0 0 60 400 re W n', '0 0 400 400 re W n 0 0 5 5 re W n', '0 0 m 9 0 l 9 9 l h W n', 'W n']) expect(await refusalOf(clip)).toBe('hidden');
  for (const clip of ['0 0 400 400 re W n', '40 190 100 30 re W* n', '40 230 100 -40 re W n', '0 0 5 5 re f', 'q 0 0 5 5 re W n Q']) expect(await refusalOf(clip)).toBeUndefined();
});

test('keeps a mask that a later state does not mention', async () => {
  const { lines } = await textOf('/F1 10 Tf /Mask gs /Full gs BT 50 200 Td (Masked) Tj ET /Clear gs BT 50 100 Td (Plain) Tj ET', ({ context }, resources) => {
    resources.set('ExtGState', context.obj({ Mask: { SMask: { S: 'Alpha' } }, Full: { ca: 1 }, Clear: { SMask: 'None' } }));
  });
  expect(lines.map(line => line.refusal)).toEqual(['style', undefined]);
});

test('does not hang on fonts with impossible ranges', async () => {
  for (const widths of [[-1e20, 65535, 500], [0.5, 9, 500], Array.from({ length: 30 }, () => [0, 65535, 500]).flat(), Array.from({ length: 30 }, () => [0, Array<number>(9000).fill(500)]).flat()]) {
    const { lines } = await textOf('BT /F2 10 Tf 50 200 Td <8081> Tj ET', ({ context }, resources) => {
      const font = asDict({ context } as PDFDocument, asDict({ context } as PDFDocument, resources.get('Font'))!.get(PDFName.of('F2')))!;
      font.set(PDFName.of('DescendantFonts'), context.obj([{ W: widths }]));
    });
    expect(lines[0]!.refusal).toBe('unreadable');
  }
});

test('does not guess widths, and knows text that cuts off what follows', async () => {
  const { lines } = await textOf('BT /F5 10 Tf 50 200 Td (Mac) Tj ET q BT /F1 10 Tf 7 Tr 50 150 Td (I) Tj ET BT 0 Tr 100 100 Td (Cut) Tj ET Q /Array gs BT /F1 10 Tf 50 50 Td (Plain) Tj ET', ({ context }, resources) => {
    resources.set('ExtGState', context.obj({ Array: { BM: ['Normal', 'Multiply'], SMask: context.register(PDFName.of('None')) } }));
    asDict({ context } as PDFDocument, resources.get('Font'))!.set(PDFName.of('F5'), context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'MacRomanEncoding' }));
  });
  expect(lines.map(line => line.refusal)).toEqual(['unreadable', 'style', 'hidden', undefined]);
});

test('keeps cells apart, by the room between them or by a border', async () => {
  const cells = (draw: string, gap: number) => textOf(`${draw} BT /F1 10 Tf 50 200 Td (Item) Tj ET BT /F1 10 Tf ${50 + 19.45 + gap} 200 Td (Price) Tj ET`);
  const texts = async (...args: Parameters<typeof cells>) => (await cells(...args)).lines.map(line => line.text);
  expect(await texts('', 8)).toEqual(['Item', 'Price']);
  expect(await texts('', 3)).toEqual(['Item Price']);
  // A frame, a line and a thin filled shape between the words. Also a frame drawn from its right side.
  for (const border of ['45 195 24.9 15 re S', '70 190 m 70 215 l S', '69.5 190 1 25 re f', '70 190 m 70.5 190 l 70.5 215 l 70 215 l h f', '45 195 m 70 195 l 70 210 l 45 210 l s']) {
    expect(await texts(border, 3)).toEqual(['Item', 'Price']);
  }
  // Close to the border.
  expect(await texts('70 190 m 70 215 l S', 1)).toEqual(['Item', 'Price']);
  // Below, elsewhere, not painted, the background of a word, and cut off.
  for (const other of ['q 0 0 100 100 re W n 70 190 m 70 215 l S Q', '70 175 m 70 225 115 175 y S', '70 190 m 50 190 l 50 215 l 70 215 l 100 100 m 120 100 l s', '45 198 60 .5 re f', '70 100 25 15 re S', '70 190 1 25 re n', '69 195 30 15 re f']) expect(await texts(other, 3)).toEqual(['Item Price']);
  // In a layer that shows, and in one that does not.
  for (const [state, found] of [[{ OFF: 1 }, ['Item Price']], [{}, ['Item', 'Price']], [{ BaseState: 'OFF' }, ['Item Price']], [{ BaseState: 'OFF', ON: 1 }, ['Item', 'Price']]] as const) {
    const { lines } = await textOf('/OC /Guides BDC 70 190 m 70 215 l S EMC BT /F1 10 Tf 50 200 Td (Item) Tj ET BT /F1 10 Tf 72.45 200 Td (Price) Tj ET', ({ context, catalog }, resources) => {
      const layer = context.register(context.obj({ Type: 'OCG', Name: PDFString.of('Guides') }));
      resources.set('Properties', context.obj({ Guides: layer }));
      catalog.set(PDFName.of('OCProperties'), context.obj({ OCGs: [layer], D: Object.fromEntries(Object.entries(state).map(([name, value]) => [name, value === 1 ? [layer] : context.register(PDFName.of(value))])) }));
    });
    expect(lines.map(line => line.text)).toEqual(found);
  }
  // On a turned page, a line and a thin filled shape.
  for (const border of ['70 190 m 70 215 l S', '69.5 190 1 25 re f']) {
    const { lines } = await textOf(`.7071 .7071 -.7071 .7071 200 -50 cm ${border} BT /F1 10 Tf 50 200 Td (Item) Tj ET BT /F1 10 Tf 72.45 200 Td (Price) Tj ET`);
    expect(lines.map(line => line.text)).toEqual(['Item', 'Price']);
  }
  // Words of one line that fills its column.
  const { lines } = await textOf('BT /F1 10 Tf 50 200 Td (Far ) Tj 28 0 Td (apart) Tj ET');
  expect(lines.map(line => line.text)).toEqual(['Far apart']);
});

test('writes as large as the old font looks', async () => {
  const widths = (scale: number) => ({ context }: PDFDocument, resources: Map<string, PDFObject>) => {
    const list = asDict({ context } as PDFDocument, resources.get('Font'))!;
    list.set(PDFName.of('F6'), context.obj({
      Type: 'Font', Subtype: 'TrueType', BaseFont: 'Small', Encoding: 'WinAnsiEncoding', FirstChar: 97, LastChar: 101,
      Widths: [...'abcde'].map(letter => Math.round(naturalWidth(fonts.regular, letter) * 1000 * scale)),
    }));
  };
  for (const [scale, size, old] of [[0.7, 14, 'abcde'], [1, 20, 'abcde'], [1.3, 20, 'abcde'], [0.1, 10, 'abcde'], [0.7, 14, 'aaaa']] as const) {
    const document = await made(`BT /F6 20 Tf 50 200 Td (${old}) Tj ET`, widths(scale));
    // The same size each time a line is changed.
    for (const text of ['ข้อความ', 'ใหม่กว่า']) {
      const lines = readPageText(document, document.getPage(0).node).lines;
      await changeLines(document, 0, [{ line: 0, text, bold: false, align: 'left' }], fonts);
      expect(lines).toHaveLength(1);
      expect(readPageText(document, document.getPage(0).node).lines[0]!.size).toBeCloseTo(size, 0);
    }
  }
});

test('reads a page with very many drawn lines quickly', async () => {
  const drawn = Array.from({ length: 50_000 }, (_, at) => `${300 + at % 90} 10 m ${300 + at % 90} 20 l S`).join('\n');
  const words = Array.from({ length: 1000 }, (_, at) => `BT /F1 2 Tf ${10 + at % 20 * 5} ${290 - Math.floor(at / 20) * 5} Td (a) Tj 1.6 0 Td (b) Tj ET`).join('\n');
  const document = await made(`${drawn}\n${words}`);
  const start = performance.now();
  expect(readPageText(document, document.getPage(0).node).glyphs).toHaveLength(2000);
  expect(performance.now() - start).toBeLessThan(2500);
});
