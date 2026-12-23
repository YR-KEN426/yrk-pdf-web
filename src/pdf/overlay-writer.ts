import { PDFName, type PDFDocument, type PDFRef } from '@cantoo/pdf-lib';
import { number, operator } from './matrix';
import { asDict, asItems, key, toArray } from './objects';
import { place, symbols, type Overlay, type Shape, type SymbolContent } from './overlays';
import { stateGuards } from './resources';
import { embedPicture, orientations, type Picture } from './pictures';

function symbolOperators({ symbol, color }: SymbolContent): string {
  const parts = [`${color.map(number).join(' ')} rg ${color.map(number).join(' ')} RG 1 J 1 j`];
  for (const { steps, line } of symbols[symbol] as Shape[]) {
    if (line) parts.push(`${number(line)} w`);
    for (const [name, ...values] of steps) parts.push(name === 'Z' ? 'h' : `${values.map(number).join(' ')} ${name === 'M' ? 'm' : name === 'L' ? 'l' : 'c'}`);
    parts.push(line ? 'S' : 'f');
  }
  return parts.join('\n');
}

/** Puts overlays on the pages of a document. `overlays` has one list for each page, in order. The page tree must be flat. */
export async function addOverlays(document: PDFDocument, overlays: (readonly Overlay[])[]): Promise<void> {
  const { context } = document;
  const images = new Map<Picture, PDFRef>();
  const pages = asItems(document, document.catalog.Pages().get(key('Kids')));
  for (const [index, list] of overlays.entries()) {
    if (!list.length) continue;
    const leaf = asDict(document, pages[index])!;
    const resources = asDict(document, leaf.get(key('Resources')))?.clone() ?? context.obj({});
    const xobjects = asDict(document, resources.get(key('XObject')))?.clone() ?? context.obj({});
    const names = new Map<PDFRef, PDFName>();
    const parts: string[] = [];
    for (const overlay of list) {
      let content: string;
      if ('picture' in overlay.content) {
        const { picture } = overlay.content;
        const ref = images.get(picture) ?? await embedPicture(document, picture);
        images.set(picture, ref);
        let name = names.get(ref);
        for (let count = 1; !name; count++) {
          const free = PDFName.of(`YrkImage${count}`);
          if (!xobjects.has(free)) name = free;
        }
        names.set(ref, name);
        xobjects.set(name, ref);
        content = `${operator(orientations[picture.orientation]!)} ${name} Do`;
      } else {
        content = symbolOperators(overlay.content);
      }
      // Not part of the text a screen reader reads out.
      parts.push(`/Artifact BMC q ${operator(place(overlay))}\n${content}\nQ EMC`);
    }
    resources.set(key('XObject'), xobjects);
    leaf.set(key('Resources'), resources);
    // What the page itself leaves switched on must not reach the overlays.
    const contents = asItems(document, leaf.get(key('Contents')));
    const guards = stateGuards(document, contents);
    const open = context.register(context.stream('q '.repeat(guards.before)));
    const after = context.register(context.flateStream(`\n${'Q '.repeat(guards.after)}\n${parts.join('\n')}`));
    leaf.set(key('Contents'), toArray(document, [open, ...contents, after]));
  }
}
