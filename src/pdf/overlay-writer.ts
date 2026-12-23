import { PDFName, type PDFDict, type PDFDocument, type PDFRef } from '@cantoo/pdf-lib';
import type { TextWriter } from '../thai/write';
import type { TextFont } from '../thai/font';
import { number, operator } from './matrix';
import { asDict, asItems, key, toArray } from './objects';
import { boxed, linePlaces, place, scaled, shapesOf, type DrawnContent, type Overlay, type SymbolContent, type TextContent } from './overlays';
import { stateGuards } from './resources';
import { embedPicture, orientations, type Picture } from './pictures';

function shapeOperators(content: SymbolContent | DrawnContent): string {
  const { color } = content;
  const parts = [`${color.map(number).join(' ')} rg ${color.map(number).join(' ')} RG 1 J 1 j`];
  for (const { steps, line } of shapesOf(content)) {
    if (line) parts.push(`${number(line)} w`);
    for (const [name, ...values] of steps) parts.push(name === 'Z' ? 'h' : `${values.map(number).join(' ')} ${name === 'M' ? 'm' : name === 'L' ? 'l' : 'c'}`);
    parts.push(line ? 'S' : 'f');
  }
  return parts.join('\n');
}

function textOperators(content: TextContent, size: number, writer: TextWriter, name: string): string {
  const places = linePlaces(content);
  const lines = content.lines.flatMap((line, index) => {
    const [x, y] = places[index]!;
    return line.glyphs.length ? [`q ${operator([1, 0, 0, 1, x * size, y * size])}\n${writer.operators(line, size, name)}\nQ`] : [];
  });
  return [`${content.color.map(number).join(' ')} rg`, ...lines].join('\n');
}

/** Only text in a box or a stamp is part of what the page says. A screen reader passes over the rest. */
const artifact = (drawing: string): string => `/Artifact BMC ${drawing} EMC`;

/** Puts overlays on the pages of a document. `overlays` has one list for each page, in order. The page tree must be flat. */
export async function addOverlays(document: PDFDocument, overlays: (readonly Overlay[])[]): Promise<void> {
  const { context } = document;
  const images = new Map<Picture, PDFRef>();
  const writers = new Map<TextFont, TextWriter>();
  const states = new Map<number, PDFRef>();
  const pages = asItems(document, document.catalog.Pages().get(key('Kids')));
  for (const [index, list] of overlays.entries()) {
    if (!list.length) continue;
    const leaf = asDict(document, pages[index])!;
    const resources = asDict(document, leaf.get(key('Resources')))?.clone() ?? context.obj({});
    const lists = new Map<string, PDFDict>();
    const names = new Map<PDFRef, PDFName>();
    /** The name of something in the resources of this page. A name the page uses itself stays as it is. */
    const nameOf = (kind: string, start: string, ref: PDFRef): PDFName => {
      const known = names.get(ref);
      if (known) return known;
      let entries = lists.get(kind);
      if (!entries) {
        lists.set(kind, entries = asDict(document, resources.get(key(kind)))?.clone() ?? context.obj({}));
        resources.set(key(kind), entries);
      }
      let count = 1;
      while (entries.has(PDFName.of(start + count))) count++;
      const name = PDFName.of(start + count);
      entries.set(name, ref);
      names.set(ref, name);
      return name;
    };
    const parts: string[] = [];
    const draw = async (content: Overlay['content'], width: number, height: number): Promise<string> => {
      if ('parts' in content) {
        const size = width / content.width;
        const drawings: string[] = [];
        for (const part of content.parts) {
          const drawing = `q ${operator([1, 0, 0, 1, part.x * size, part.y * size])}\n${await draw(part.content, part.width * size, part.height * size)}\nQ`;
          drawings.push('lines' in part.content ? drawing : artifact(drawing));
        }
        return drawings.join('\n');
      }
      if ('picture' in content) {
        const { picture } = content;
        const ref = images.get(picture) ?? await embedPicture(document, picture);
        images.set(picture, ref);
        return `${operator(boxed(width, height))}\n${operator(orientations[picture.orientation]!)} ${nameOf('XObject', 'YrkImage', ref)} Do`;
      }
      if ('lines' in content) {
        let writer = writers.get(content.font);
        // Loaded only for text: it brings a large file along.
        if (!writer) writers.set(content.font, writer = new (await import('../thai/write')).TextWriter(document, content.font));
        return textOperators(content, width / content.width, writer, nameOf('Font', 'YrkFont', writer.ref).decodeText());
      }
      return `${operator(scaled(width, height))}\n${shapeOperators(content)}`;
    };
    for (const overlay of list) {
      let content = await draw(overlay.content, overlay.width, overlay.height);
      const { opacity = 1 } = overlay;
      if (opacity < 1) {
        let state = states.get(opacity);
        if (!state) states.set(opacity, state = context.register(context.obj({ Type: 'ExtGState', ca: opacity, CA: opacity })));
        content = `${nameOf('ExtGState', 'YrkState', state)} gs\n${content}`;
      }
      const drawing = `q ${operator(place(overlay))}\n${content}\nQ`;
      const says = 'lines' in overlay.content || 'parts' in overlay.content;
      parts.push(says && !overlay.repeated ? drawing : artifact(drawing));
    }
    leaf.set(key('Resources'), resources);
    // What the page itself leaves switched on must not reach the overlays.
    const contents = asItems(document, leaf.get(key('Contents')));
    const guards = stateGuards(document, contents);
    const open = context.register(context.stream('q '.repeat(guards.before)));
    const after = context.register(context.flateStream(`\n${'Q '.repeat(guards.after)}\n${parts.join('\n')}`));
    leaf.set(key('Contents'), toArray(document, [open, ...contents, after]));
  }
  for (const writer of writers.values()) writer.finish();
}
