import {
  PDFName, PDFNumber, PDFPageTree, PDFRawStream, PDFRef, decodePDFRawStream, type PDFDict, type PDFDocument, type PDFObject,
} from '@cantoo/pdf-lib';
import { apply, multiply, operator, quarterTurn, type Matrix } from './matrix';
import { stateGuards } from './resources';
import { asDict, asItems, key, toArray } from './objects';
import { bookletOrder, sheetPlaces, type SheetOptions } from './sheet-layout';

function numbers(document: PDFDocument, value: PDFObject | undefined, count: number): number[] | undefined {
  const items = asItems(document, value).map(item => document.context.lookup(item));
  return items.length === count && items.every(item => item instanceof PDFNumber) ? items.map(item => (item as PDFNumber).asNumber()) : undefined;
}

type Rect = [left: number, bottom: number, right: number, top: number];

function rect(document: PDFDocument, value: PDFObject | undefined): Rect | undefined {
  const found = numbers(document, value, 4);
  if (!found) return undefined;
  const [a, b, c, d] = found as Rect;
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/** The part of a page that readers show. */
function visibleBox(document: PDFDocument, leaf: PDFDict): Rect {
  const media = rect(document, leaf.get(key('MediaBox')));
  const page: Rect = media && media[2] > media[0] && media[3] > media[1] ? media : [0, 0, 612, 792];
  const crop = rect(document, leaf.get(key('CropBox'))) ?? page;
  const box: Rect = [Math.max(page[0], crop[0]), Math.max(page[1], crop[1]), Math.min(page[2], crop[2]), Math.min(page[3], crop[3])];
  return box[2] > box[0] && box[3] > box[1] ? box : page;
}

/** What a comment, stamp or form field shows now, and the matrix that puts it on the page. */
function appearance(document: PDFDocument, annotation: PDFDict): { ref: PDFObject; matrix: Matrix } | undefined {
  let ref = asDict(document, annotation.get(key('AP')))?.get(key('N'));
  if (ref && !(document.context.lookup(ref) instanceof PDFRawStream)) {
    const state = annotation.get(key('AS'));
    ref = state instanceof PDFName ? asDict(document, ref)?.get(state) : undefined;
  }
  const stream = ref && document.context.lookup(ref);
  const target = rect(document, annotation.get(key('Rect')));
  if (!(stream instanceof PDFRawStream) || !target) return undefined;
  const box = rect(document, stream.dict.get(key('BBox')));
  if (!box) return undefined;
  const own = (numbers(document, stream.dict.get(key('Matrix')), 6) ?? [1, 0, 0, 1, 0, 0]) as unknown as Matrix;
  const corners = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => apply(own, x!, y!));
  const [left, right] = [Math.min(...corners.map(([x]) => x)), Math.max(...corners.map(([x]) => x))];
  const [bottom, top] = [Math.min(...corners.map(([, y]) => y)), Math.max(...corners.map(([, y]) => y))];
  if (right <= left || top <= bottom) return undefined;
  const [sx, sy] = [(target[2] - target[0]) / (right - left), (target[3] - target[1]) / (top - bottom)];
  return { ref: ref!, matrix: [sx, 0, 0, sy, target[0] - left * sx, target[1] - bottom * sy] };
}

const hidden = 2 | 32; // Hidden, and not shown on screen.

/**
 * Turns a page into a drawing that can be put on another page, with its comments and form fields as they look now.
 * `outdated` says that the file asks readers to draw its fields again.
 */
function pageAsDrawing(document: PDFDocument, leaf: PDFDict, box: Rect, outdated: boolean): { ref: PDFRef; complete: boolean } {
  const { context } = document;
  const resources = asDict(document, leaf.get(key('Resources')))?.clone() ?? context.obj({});
  const xobjects = asDict(document, resources.get(key('XObject')))?.clone() ?? context.obj({});
  let complete = true;
  const extra: string[] = [];
  for (const item of asItems(document, leaf.get(key('Annots')))) {
    const annotation = asDict(document, item);
    const type = annotation?.get(key('Subtype'));
    const flags = annotation && context.lookup(annotation.get(key('F')));
    if (!annotation || type === key('Popup') || (flags instanceof PDFNumber && flags.asNumber() & hidden)) continue;
    const look = appearance(document, annotation);
    if (!look && type === key('Link')) continue; // Most links show nothing of their own.
    if (!look || (outdated && type === key('Widget'))) {
      // A field with a value but no drawing of it, or a drawing that can be old: a reader would make one, and this file cannot.
      let field: PDFDict | undefined = annotation;
      for (let level = 0; field && !field.has(key('V')) && level < 50; level++) field = asDict(document, field.get(key('Parent')));
      if (look || type !== key('Widget') || field) complete = false;
    }
    if (!look) continue;
    let count = extra.length + 1;
    while (xobjects.has(key(`YrkLook${count}`))) count++;
    xobjects.set(key(`YrkLook${count}`), look.ref);
    const dict = asDict(document, look.ref)!;
    dict.set(key('Type'), key('XObject'));
    dict.set(key('Subtype'), key('Form')); // Some files leave these out here.
    extra.push(`q ${operator(look.matrix)} /YrkLook${count} Do Q`);
  }
  resources.set(key('XObject'), xobjects);

  const decoder = new TextDecoder('latin1');
  const contents = asItems(document, leaf.get(key('Contents')));
  const guards = stateGuards(document, contents);
  const text = contents.map(item => {
    const stream = context.lookup(item);
    return stream instanceof PDFRawStream ? decoder.decode(decodePDFRawStream(stream).decode()) : '';
  }).join('\n');
  // Windows-1252 is what "latin1" means here, so write the bytes back the same way.
  const bytes = encode(`${'q\n'.repeat(guards.before)}${text}\n${'Q '.repeat(guards.after)}\n${extra.join('\n')}`);
  const dict = { Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: box, Resources: resources };
  const drawing = context.flateStream(bytes, dict);
  const group = leaf.get(key('Group'));
  if (group) drawing.dict.set(key('Group'), group);
  return { ref: context.register(drawing), complete };
}

const windows1252 = new Map(Array.from({ length: 32 }, (_, index) => [new TextDecoder('latin1').decode(Uint8Array.of(128 + index)), 128 + index]));

function encode(text: string): Uint8Array {
  return Uint8Array.from(text, char => windows1252.get(char) ?? char.charCodeAt(0));
}

/**
 * Puts several pages on each sheet, or in the order that makes a booklet. Links, bookmarks and form fields do not work on
 * such a sheet, so they go, but what fields and comments show stays. `complete` is false when some of that could not be drawn.
 * The page tree must be flat.
 */
export function makeSheets(document: PDFDocument, { layout, paper }: SheetOptions): { complete: boolean } {
  const { catalog, context } = document;
  const leaves = asItems(document, catalog.Pages().get(key('Kids'))).map(ref => asDict(document, ref)!);
  let complete = true;
  const outdated = String(context.lookup(asDict(document, catalog.get(key('AcroForm')))?.get(key('NeedAppearances')))) === 'true';
  const pages = leaves.map(leaf => {
    const box = visibleBox(document, leaf);
    const rotation = context.lookup(leaf.get(key('Rotate')));
    const turn = rotation instanceof PDFNumber ? ((rotation.asNumber() % 360) + 360) % 360 : 0;
    const drawing = pageAsDrawing(document, leaf, box, outdated);
    complete &&= drawing.complete;
    const unit = context.lookup(leaf.get(key('UserUnit')));
    const scale = unit instanceof PDFNumber && unit.asNumber() > 0 ? unit.asNumber() : 1;
    const [width, height] = [(box[2] - box[0]) * scale, (box[3] - box[1]) * scale];
    const sideways = turn % 180 !== 0;
    // Middle of the page to 0,0, then turned the way it is shown.
    const upright = multiply(multiply([1, 0, 0, 1, -(box[0] + box[2]) / 2, -(box[1] + box[3]) / 2], [scale, 0, 0, scale, 0, 0]), quarterTurn(-turn));
    return { ref: drawing.ref, upright, width: sideways ? height : width, height: sideways ? width : height };
  });
  const { sheet, places } = sheetPlaces(layout, paper, pages[0]!.width > pages[0]!.height * 1.01);
  const order = layout === 'booklet' ? bookletOrder(pages.length) : pages.map((_, index) => index);

  const tree = PDFPageTree.withContext(context);
  const treeRef = context.register(tree);
  const sheets: PDFRef[] = [];
  for (let first = 0; first < order.length; first += places.length) {
    const xobjects = context.obj({});
    const parts: string[] = [];
    order.slice(first, first + places.length).forEach((position, index) => {
      if (position === undefined) return;
      const page = pages[position]!;
      const place = places[index]!;
      const scale = Math.min(place.width / page.width, place.height / page.height);
      xobjects.set(key(`P${index + 1}`), page.ref);
      const matrix = multiply(page.upright, [scale, 0, 0, scale, place.x + place.width / 2, place.y + place.height / 2]);
      parts.push(`q ${operator(matrix)} /P${index + 1} Do Q`);
    });
    sheets.push(context.register(context.obj({
      Type: 'Page', Parent: treeRef, MediaBox: [0, 0, ...sheet], Resources: { XObject: xobjects }, Contents: context.register(context.stream(parts.join('\n'))),
    })));
  }
  tree.set(key('Kids'), toArray(document, sheets));
  tree.set(key('Count'), PDFNumber.of(sheets.length));
  catalog.set(key('Pages'), treeRef);
  for (const name of ['Outlines', 'AcroForm', 'StructTreeRoot', 'MarkInfo', 'PageLabels', 'Dests', 'OpenAction', 'AA', 'Threads', 'PageMode', 'PageLayout', 'ViewerPreferences']) {
    catalog.delete(key(name));
  }
  const names = asDict(document, catalog.get(key('Names')));
  for (const name of ['Dests', 'JavaScript']) names?.delete(key(name));
  return { complete };
}
