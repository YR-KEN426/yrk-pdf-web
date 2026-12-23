import { PDFNumber, PDFRef, type PDFDict, type PDFDocument } from '@cantoo/pdf-lib';
import { targetPage } from './destinations';
import { asDict, key } from './objects';

function children(document: PDFDocument, parent: PDFDict): PDFRef[] {
  const refs: PDFRef[] = [];
  const seen = new Set<PDFRef>();
  let next = parent.get(key('First'));
  while (next instanceof PDFRef && !seen.has(next)) {
    seen.add(next);
    const item = asDict(document, next);
    if (!item) break;
    refs.push(next);
    next = item.get(key('Next'));
  }
  return refs;
}

/** Links the items as the children of a bookmark or of the whole outline. */
function link(document: PDFDocument, parentRef: PDFRef, parent: PDFDict, items: PDFRef[]): void {
  const open = !((asDict(document, parentRef)?.get(key('Count')) as PDFNumber | undefined)?.asNumber?.()! < 0);
  for (const name of ['First', 'Last', 'Count']) parent.delete(key(name));
  if (!items.length) return;
  let visible = items.length;
  items.forEach((ref, index) => {
    const item = asDict(document, ref)!;
    item.set(key('Parent'), parentRef);
    for (const [name, other] of [['Prev', items[index - 1]], ['Next', items[index + 1]]] as const) {
      if (other) item.set(key(name), other);
      else item.delete(key(name));
    }
    const count = item.get(key('Count'));
    if (count instanceof PDFNumber && count.asNumber() > 0) visible += count.asNumber();
  });
  parent.set(key('First'), items[0]!);
  parent.set(key('Last'), items.at(-1)!);
  parent.set(key('Count'), PDFNumber.of(open ? visible : -visible));
}

/** Removes bookmarks to removed pages. What is left under one takes its place, because its title is text of the removed page. */
export function pruneOutline(document: PDFDocument, removed: Set<unknown>): void {
  const rootRef = document.catalog.get(key('Outlines'));
  const root = asDict(document, rootRef);
  if (!root || !(rootRef instanceof PDFRef)) return void document.catalog.delete(key('Outlines'));
  const seen = new Set<PDFRef>();
  const prune = (parent: PDFDict): PDFRef[] => children(document, parent).flatMap(ref => {
    if (seen.has(ref)) return [];
    seen.add(ref);
    const item = asDict(document, ref)!;
    const hadChildren = item.has(key('First'));
    const kept = hadChildren ? prune(item) : [];
    const target = targetPage(document, item);
    if (removed.has(target)) return kept;
    if (hadChildren) link(document, ref, item, kept);
    return kept.length || !hadChildren || target ? [ref] : [];
  });
  const kept = prune(root);
  if (kept.length) link(document, rootRef, root, kept);
  else dropOutline(document);
}

function dropOutline({ catalog }: PDFDocument): void {
  catalog.delete(key('Outlines'));
  if (catalog.get(key('PageMode')) === key('UseOutlines')) catalog.delete(key('PageMode'));
}

/** Puts the bookmarks of a joined file after the ones already there. */
export function appendOutline(document: PDFDocument, addedRef: unknown): void {
  const added = addedRef instanceof PDFRef ? asDict(document, addedRef) : undefined;
  if (!added) return;
  const rootRef = document.catalog.get(key('Outlines'));
  const root = asDict(document, rootRef);
  if (!root || !(rootRef instanceof PDFRef)) return document.catalog.set(key('Outlines'), addedRef as PDFRef);
  link(document, rootRef, root, [...children(document, root), ...children(document, added)]);
}
