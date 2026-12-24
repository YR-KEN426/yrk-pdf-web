import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { asDict, asItems, key, reachable, toArray, treePairs } from './objects';

function nameOf(object: PDFObject | undefined): string | undefined {
  if (object instanceof PDFName) return `/${object.asString()}`;
  if (object instanceof PDFString || object instanceof PDFHexString) return Array.from(object.asBytes(), byte => String.fromCharCode(byte)).join('');
  return undefined;
}

/** Some files give a page number where the page itself belongs. It would be wrong once pages move. */
function pinned(value: PDFArray, pages: PDFRef[]): PDFArray {
  const first = value.size() ? value.get(0) : undefined;
  const page = first instanceof PDFNumber ? pages[first.asNumber()] : undefined;
  const direct = value.clone();
  if (page) direct.set(0, page);
  return direct;
}

/** Points links, bookmarks and names that count pages at the page itself. For a file whose pages only change places. */
export function pinDestinations(document: PDFDocument, pages: PDFRef[]): void {
  const { catalog, context } = document;
  const pin = (value: PDFObject | undefined, put: (value: PDFArray) => void): void => {
    const target = context.lookup(value);
    if (target instanceof PDFArray) put(pinned(target, pages));
    else if (target instanceof PDFDict) pin(target.get(key('D')), array => target.set(key('D'), array));
  };
  for (const dict of reachable(document).dicts) {
    if (dict.get(key('S')) === key('GoTo')) pin(dict.get(key('D')), array => dict.set(key('D'), array));
    else if (dict.has(key('Dest'))) pin(dict.get(key('Dest')), array => dict.set(key('Dest'), array));
  }
  const opening = context.lookup(catalog.get(key('OpenAction')));
  if (opening instanceof PDFArray) catalog.set(key('OpenAction'), pinned(opening, pages));
  const old = asDict(document, catalog.get(key('Dests')));
  for (const [name, value] of old?.entries() ?? []) pin(value, array => old!.set(name, array));
  const names = asDict(document, catalog.get(key('Names')));
  const pairs = treePairs(document, names?.get(key('Dests')), 'Names');
  if (!pairs.length) return;
  for (const pair of pairs) pin(pair[1], array => { pair[1] = array; });
  names!.set(key('Dests'), context.obj({ Names: toArray(document, pairs.flat()) }));
}

/**
 * Points every link and bookmark straight at its page. Named destinations are then not needed: their names can
 * give away headings of removed pages, and they clash when files are joined.
 */
export function resolveDestinations(document: PDFDocument, pages: PDFRef[]): void {
  const { catalog, context } = document;
  const named = new Map<string, PDFObject>();
  const old = asDict(document, catalog.get(key('Dests')));
  for (const [name, value] of old?.entries() ?? []) named.set(nameOf(name)!, value);
  const names = asDict(document, catalog.get(key('Names')));
  for (const [name, value] of treePairs(document, names?.get(key('Dests')), 'Names')) {
    const text = nameOf(context.lookup(name));
    if (text !== undefined) named.set(text, value);
  }

  const resolve = (holder: PDFDict, entry: string): void => {
    let value = context.lookup(holder.get(key(entry)));
    const name = nameOf(value);
    if (name !== undefined) {
      value = context.lookup(named.get(name));
      if (value instanceof PDFDict) value = context.lookup(value.get(key('D')));
    }
    if (!(value instanceof PDFArray)) return void holder.delete(key(entry));
    holder.set(key(entry), pinned(value, pages));
  };
  for (const dict of reachable(document).dicts) {
    if (dict.get(key('S')) === key('GoTo')) {
      dict.delete(key('SD'));
      if (dict.has(key('D'))) resolve(dict, 'D');
    } else if (dict.has(key('Dest'))) {
      resolve(dict, 'Dest');
    }
  }
  const opening = context.lookup(catalog.get(key('OpenAction')));
  if (opening && !(opening instanceof PDFDict)) resolve(catalog, 'OpenAction');
  catalog.delete(key('Dests'));
  names?.delete(key('Dests'));
}

/** The page a link, bookmark or action goes to inside this file. */
export function targetPage(document: PDFDocument, holder: PDFDict): PDFObject | undefined {
  const action = asDict(document, holder.get(key('A')));
  const value = holder.get(key('Dest')) ?? (action?.get(key('S')) === key('GoTo') ? action.get(key('D')) : undefined);
  return asItems(document, value)[0];
}
