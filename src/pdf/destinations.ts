import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { asDict, asItems, key, reachable, treePairs } from './objects';

function nameOf(object: PDFObject | undefined): string | undefined {
  if (object instanceof PDFName) return `/${object.asString()}`;
  if (object instanceof PDFString || object instanceof PDFHexString) return Array.from(object.asBytes(), byte => String.fromCharCode(byte)).join('');
  return undefined;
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
    const first = value.size() ? value.get(0) : undefined;
    // Some files give a page number where the page itself belongs. It would be wrong once pages move.
    const page = first instanceof PDFNumber ? pages[first.asNumber()] : undefined;
    const direct = value.clone();
    if (page) direct.set(0, page);
    holder.set(key(entry), direct);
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
