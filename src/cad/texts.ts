import { PDFDocument, PDFRef, type PDFDict } from '@cantoo/pdf-lib';
import { number, operator, turnBy } from '../pdf/matrix';
import { asDict, asItems, key, toArray } from '../pdf/objects';
import type { TextFont } from '../thai/font';
import { shapeText, type ShapedText } from '../thai/shape';
import { TextWriter } from '../thai/write';
import type { CadText, Drawing } from './messages';

/** The height of a capital letter, as a part of the font size. */
function capitalHeight({ shaper, unitsPerEm }: TextFont): number {
  const letter = shaper.glyphToJson(shaper.nominalGlyph('H'.codePointAt(0)!)!);
  return Math.max(...letter.flatMap(({ values }) => values.filter((_, index) => index % 2))) / unitsPerEm;
}

/** Where the baseline of a text starts, with its turn, for a font size. The anchor of a drawing's text can be at any side of it. */
export function textMatrix(text: CadText, { width }: ShapedText, size: number, font: TextFont): [number, number, number, number, number, number] {
  const [a, b, c, d] = turnBy(text.rotation);
  const along = -text.align * width * size * text.widthFactor;
  const up = text.vertical === 'top' ? -text.height : text.vertical === 'middle' ? -text.height / 2
    : text.vertical === 'bottom' ? -font.descent / font.unitsPerEm * size : 0;
  return [a * text.widthFactor, b * text.widthFactor, c, d, text.x + a * along + c * up, text.y + b * along + d * up];
}

/** Takes out scales that are only a guess. A saved file would pass them on as if they were known. The parts of the pages stay. */
function dropScales(document: PDFDocument): void {
  for (const { node } of document.getPages()) {
    for (const part of asItems(document, node.get(key('VP')))) asDict(document, part)?.delete(key('Measure'));
  }
}

/**
 * Writes the texts of a drawing into the PDF of the converter, each on its layer, as text that can be found and copied.
 * Resolves to undefined when it is cancelled. `missing` has the characters the font does not have.
 */
export async function finishDrawing({ pdf, texts, unitsKnown }: Pick<Drawing, 'pdf' | 'texts' | 'unitsKnown'>, font: TextFont, signal: AbortSignal): Promise<{ pdf: Uint8Array<ArrayBuffer>; missing: string[] } | undefined> {
  if (!texts.length && unitsKnown) return { pdf, missing: [] };
  const document = await PDFDocument.load(pdf, { updateMetadata: false });
  const { context } = document;
  if (!unitsKnown) dropScales(document);
  const writer = new TextWriter(document, font);
  const capital = capitalHeight(font);
  const missing = new Set<string>();
  const pages = document.getPages().map(({ node }) => {
    const resources = asDict(document, node.get(key('Resources')))!;
    const layers = asDict(document, resources.get(key('Properties')));
    return { node, resources, names: layerNames(layers), parts: [] as string[] };
  });
  for (const [index, text] of texts.entries()) {
    // Lets the page show that it is alive, and react to a cancel.
    if (index % 250 === 249) await new Promise(resolve => { setTimeout(resolve); });
    if (signal.aborted) return undefined;
    const size = text.height / capital;
    const page = pages[text.page];
    if (!page || !(size > 0) || !Number.isFinite(size)) continue;
    const shaped = shapeText(font, text.text);
    if (!shaped.glyphs.length) continue;
    for (const character of shaped.missing) missing.add(character);
    const layer = page.names.get(text.layer);
    const drawing = `q ${text.color.map(number).join(' ')} rg ${operator(textMatrix(text, shaped, size, font))}\n${writer.operators(shaped, size, 'YrkCad')}\nQ`;
    page.parts.push(layer ? `/OC ${layer} BDC\n${drawing}\nEMC` : drawing);
  }
  for (const { node, resources, parts } of pages) {
    if (!parts.length) continue;
    resources.set(key('Font'), context.obj({ YrkCad: writer.ref }));
    const contents = asItems(document, node.get(key('Contents')));
    node.set(key('Contents'), toArray(document, [
      context.register(context.stream('q')), ...contents, context.register(context.flateStream(`\nQ\n${parts.join('\n')}`)),
    ]));
  }
  if (pages.some(({ parts }) => parts.length)) writer.finish();
  return { pdf: await document.save({ addDefaultPage: false, updateFieldAppearances: false }) as Uint8Array<ArrayBuffer>, missing: [...missing] };
}

/** The names of the layers in the resources of a page, by object number. */
function layerNames(layers: PDFDict | undefined): Map<number, string> {
  return new Map(layers?.entries().flatMap(([name, ref]) => ref instanceof PDFRef ? [[ref.objectNumber, name.asString()] as const] : []));
}
