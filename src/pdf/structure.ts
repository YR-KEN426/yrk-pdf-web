import { PDFDict, PDFNumber, PDFRef, type PDFDocument, type PDFName, type PDFObject } from '@cantoo/pdf-lib';
import { asDict, asItems, key, reachable, toArray, treePairs } from './objects';

/** Takes the parts that describe removed pages out of the structure for screen readers. Their text can be in it. */
export function pruneStructure(document: PDFDocument, removed: Set<unknown>): void {
  const { catalog, context } = document;
  const root = asDict(document, catalog.get(key('StructTreeRoot')));
  if (!root) return;
  const seen = new Set<PDFDict>();

  const changed = new Set<PDFDict>();

  /** Returns whether anything of the element is left. */
  const prune = (element: PDFDict, inherited: PDFObject | undefined): boolean => {
    if (seen.has(element)) return true;
    seen.add(element);
    const page = element.get(key('Pg')) ?? inherited;
    const kids = asItems(document, element.get(key('K')));
    let lost = false;
    const kept = kids.filter(kid => {
      const dict = asDict(document, kid);
      const type = dict?.get(key('Type'));
      const isContent = !dict || type === key('MCR') || type === key('OBJR');
      const keep = isContent
        ? !removed.has(dict?.get(key('Pg')) ?? page) && !(dict?.has(key('Obj')) && !context.lookup(dict.get(key('Obj'))))
        : prune(dict, page);
      if (!keep) {
        lost = true;
        if (kid instanceof PDFRef) context.delete(kid);
      } else if (dict && changed.has(dict)) {
        lost = true;
      }
      return keep;
    });
    if (removed.has(element.get(key('Pg')))) element.delete(key('Pg'));
    // Text for the whole element would still hold the words from the removed page.
    if (lost) {
      changed.add(element);
      for (const name of ['ActualText', 'Alt', 'E', 'T']) element.delete(key(name));
      element.set(key('K'), toArray(document, kept));
    }
    return kept.length > 0 || (!kids.length && page !== undefined && !removed.has(page));
  };
  const hasContent = prune(root, undefined);
  root.delete(key('IDTree'));
  if (!hasContent) {
    catalog.delete(key('StructTreeRoot'));
    catalog.delete(key('MarkInfo'));
  }
}

function numbers(document: PDFDocument, root: PDFDict): [PDFObject, PDFObject][] {
  return treePairs(document, root.get(key('ParentTree')), 'Nums');
}

function nextKey(document: PDFDocument, root: PDFDict): number {
  return numbers(document, root).reduce((next, [number]) => Math.max(next, (number as PDFNumber).asNumber() + 1), 0);
}

/** Moves the numbers that tie page content to the structure, so two files do not use the same ones. */
export function shiftStructure(target: PDFDocument, source: PDFDocument): void {
  const root = asDict(source, source.catalog.get(key('StructTreeRoot')));
  const into = asDict(target, target.catalog.get(key('StructTreeRoot')));
  if (!root || !into) return;
  const offset = nextKey(target, into);
  for (const dict of reachable(source).dicts) {
    for (const name of ['StructParent', 'StructParents']) {
      const value = dict.get(key(name));
      if (value instanceof PDFNumber) dict.set(key(name), PDFNumber.of(value.asNumber() + offset));
    }
  }
  const moved = numbers(source, root).flatMap(([number, value]) => [PDFNumber.of((number as PDFNumber).asNumber() + offset), value]);
  root.set(key('ParentTree'), source.context.obj({ Nums: toArray(source, moved) }));
}

/** Joins the structure of an added file, already in this document, to the one that is there. */
export function appendStructure(document: PDFDocument, addedRef: PDFObject | undefined, markInfo: PDFObject | undefined): void {
  const { catalog, context } = document;
  const added = asDict(document, addedRef);
  if (!added) return;
  let rootRef = catalog.get(key('StructTreeRoot'));
  const root = asDict(document, rootRef);
  if (!root) {
    catalog.set(key('StructTreeRoot'), addedRef!);
    if (markInfo) catalog.set(key('MarkInfo'), markInfo);
    return;
  }
  // Its children point back at it, so it must be an object of its own, also when the file did not make it one.
  if (!(rootRef instanceof PDFRef)) catalog.set(key('StructTreeRoot'), rootRef = context.register(root));
  const kids = asItems(document, added.get(key('K')));
  for (const kid of kids) asDict(document, kid)?.set(key('P'), rootRef);
  joinMaps(document, root, added, kids);
  root.set(key('K'), toArray(document, [...asItems(document, root.get(key('K'))), ...kids]));
  root.set(key('ParentTree'), context.obj({ Nums: toArray(document, [...numbers(document, root), ...numbers(document, added)].flat()) }));
  root.delete(key('IDTree'));
  root.delete(key('ParentTreeNextKey'));
}

/** Joins the lists that explain a file's own names for headings and styles. Names both files use differently get a new one. */
function joinMaps(document: PDFDocument, root: PDFDict, added: PDFDict, kids: PDFObject[]): void {
  const join = (list: string): Map<PDFObject, PDFName> => {
    const renamed = new Map<PDFObject, PDFName>();
    const extra = asDict(document, added.get(key(list)));
    const map = asDict(document, root.get(key(list)));
    if (!extra) return renamed;
    if (!map) {
      root.set(key(list), extra);
      return renamed;
    }
    const same = (one: PDFObject | undefined, other: PDFObject): boolean => String(document.context.lookup(one)) === String(document.context.lookup(other));
    for (const [name, value] of extra.entries()) {
      let free = name;
      for (let number = 2; (map.has(free) && !same(map.get(free), value)) || (free !== name && extra.has(free)); number++) free = key(`${name.decodeText()}_${number}`);
      if (free !== name) renamed.set(name, free);
    }
    for (const [name, value] of extra.entries()) map.set(renamed.get(name) ?? name, renamed.get(value) ?? value);
    return renamed;
  };
  const roles = join('RoleMap');
  const classes = join('ClassMap');
  if (!roles.size && !classes.size) return;
  const seen = new Set<PDFDict>();
  const waiting = [...kids];
  while (waiting.length) {
    const element = asDict(document, waiting.pop());
    if (!element || seen.has(element)) continue;
    seen.add(element);
    const role = roles.get(element.get(key('S'))!);
    if (role) element.set(key('S'), role);
    const styles = asItems(document, element.get(key('C')));
    if (styles.some(style => classes.has(style))) element.set(key('C'), toArray(document, styles.map(style => classes.get(style) ?? style)));
    waiting.push(...asItems(document, element.get(key('K'))));
  }
}
