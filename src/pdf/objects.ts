import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream, decodePDFRawStream, type PDFObject, type PDFRawStream } from '@cantoo/pdf-lib';

export const key = PDFName.of;

export interface Reachable {
  refs: Set<PDFRef>;
  dicts: PDFDict[];
  arrays: PDFArray[];
}

/** Every object that can be reached from the trailer, following references. */
export function reachable({ context }: PDFDocument): Reachable {
  const refs = new Set<PDFRef>();
  const dicts: PDFDict[] = [];
  const arrays: PDFArray[] = [];
  const waiting: (PDFObject | undefined)[] = [context.trailerInfo.Root, context.trailerInfo.Info];
  while (waiting.length) {
    const object = waiting.pop();
    if (object instanceof PDFRef) {
      if (refs.has(object)) continue;
      const target = context.lookup(object);
      if (!target) continue;
      refs.add(object);
      waiting.push(target);
    } else if (object instanceof PDFArray) {
      arrays.push(object);
      for (const item of object.asArray()) waiting.push(item);
    } else {
      const dict = object instanceof PDFStream ? object.dict : object;
      if (!(dict instanceof PDFDict)) continue;
      dicts.push(dict);
      for (const value of dict.values()) waiting.push(value);
    }
  }
  return { refs, dicts, arrays };
}

/**
 * Removes objects nothing points to. pdf-lib writes them to the new file otherwise, and they include the
 * check values of the old password and content that is no longer on any page.
 */
export function removeUnused(document: PDFDocument): Reachable {
  const found = reachable(document);
  for (const [ref] of document.context.enumerateIndirectObjects()) {
    if (!found.refs.has(ref)) document.context.delete(ref);
  }
  return found;
}

/** The dictionary behind a value, or undefined for anything else. */
export function asDict(document: PDFDocument, value: PDFObject | undefined): PDFDict | undefined {
  const object = value && document.context.lookup(value);
  return object instanceof PDFStream ? object.dict : object instanceof PDFDict ? object : undefined;
}

/** The items of an array value; a single object counts as one item. */
export function asItems(document: PDFDocument, value: PDFObject | undefined): PDFObject[] {
  const object = value && document.context.lookup(value);
  return object instanceof PDFArray ? object.asArray() : object ? [value!] : [];
}

export function toArray(document: PDFDocument, items: PDFObject[]): PDFArray {
  const array = PDFArray.withContext(document.context);
  for (const item of items) array.push(item);
  return array;
}

/** The leaf pairs of a name tree (`Names`) or number tree (`Nums`), in order. */
export function treePairs(document: PDFDocument, root: PDFObject | undefined, leaf: 'Names' | 'Nums'): [PDFObject, PDFObject][] {
  const pairs: [PDFObject, PDFObject][] = [];
  const seen = new Set<PDFDict>();
  const waiting = [root];
  while (waiting.length) {
    const node = asDict(document, waiting.pop());
    if (!node || seen.has(node)) continue;
    seen.add(node);
    const items = asItems(document, node.get(key(leaf)));
    for (let index = 0; index + 1 < items.length; index += 2) {
      if (leaf === 'Names' || items[index] instanceof PDFNumber) pairs.push([items[index]!, items[index + 1]!]);
    }
    waiting.push(...asItems(document, node.get(key('Kids'))).reverse());
  }
  return pairs;
}

/** The bytes of a stream. Some programs write an empty one and still call it compressed. */
export const decoded = (stream: PDFRawStream): Uint8Array => stream.contents.length ? decodePDFRawStream(stream).decode() : stream.contents;
