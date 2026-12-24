import {
  PDFArray, PDFDict, PDFNull, PDFNumber, PDFPageLeaf, PDFPageTree, PDFRef, PDFStream,
  type PDFDocument, type PDFObject,
} from '@cantoo/pdf-lib';
import { pinDestinations, resolveDestinations, targetPage } from './destinations';
import { appendForm, pruneForm } from './form';
import { appendLayers, pruneLayers } from './layers';
import { asDict, asItems, key, reachable, removeUnused, toArray, treePairs } from './objects';
import { appendOutline, pruneOutline } from './outline';
import { removeUnusedResources } from './resources';
import { appendStructure, pruneStructure, shiftStructure } from './structure';

export interface PagePlan {
  /** Which of the given documents the page comes from. */
  source: number;
  /** Zero-based page number in that document. */
  index: number;
  /** Clockwise turn to add, in degrees. */
  rotation: number;
}

type Leaf = readonly [ref: PDFRef, leaf: PDFPageLeaf];

/** The pages of a document, each with what it takes from the page tree written on itself. */
function leaves(document: PDFDocument): Leaf[] {
  return document.getPages().map(({ ref, node }) => {
    for (const name of PDFPageLeaf.InheritableEntries) {
      const value = node.get(key(name)) ?? node.getInheritableAttribute(key(name));
      if (value) node.set(key(name), value);
    }
    return [ref, node];
  });
}

/** Removes what is left of references to deleted objects. */
function removeDangling(document: PDFDocument, removed: Set<unknown>): void {
  const { context } = document;
  const gone = (value: PDFObject | undefined): boolean => value instanceof PDFRef && !context.lookup(value);
  const { dicts, arrays } = reachable(document);
  const deadActions = new Set(dicts.filter(dict =>
    dict.get(key('S')) === key('GoTo') && removed.has(asItems(document, dict.get(key('D')))[0])));
  const lists = ['Annots', 'Kids', 'Fields', 'CO', 'Next'].map(key);
  for (const dict of dicts) {
    for (const [name, value] of dict.entries()) {
      const action = asDict(document, value);
      const direct = context.lookup(value);
      if (gone(value) || (action && deadActions.has(action))
        || (direct instanceof PDFArray && (name === key('Dest') || name === key('OpenAction')) && removed.has(direct.asArray()[0]))) {
        dict.delete(name);
      } else if (direct instanceof PDFArray && lists.includes(name)) {
        const items = direct.asArray().filter(item => !gone(item) && !deadActions.has(asDict(document, item)!));
        if (items.length < direct.size()) dict.set(name, toArray(document, items));
      }
    }
  }
  for (const array of arrays) {
    array.asArray().forEach((item, index) => { if (gone(item)) array.set(index, PDFNull); });
  }
}

/** Removes every page not listed, and everything in the file that belongs only to them. */
function keepPages(document: PDFDocument, pages: Leaf[], indexes: Set<number>): void {
  const kept = pages.filter((_, index) => indexes.has(index));
  const keptRefs = new Set(kept.map(([ref]) => ref));
  const dropped = pages.filter(([ref]) => !keptRefs.has(ref));
  if (!dropped.length) return;
  const { catalog, context } = document;
  const removed = new Set<unknown>(dropped.map(([ref]) => ref));

  const annotations = ([, leaf]: Leaf): PDFObject[] => asItems(document, leaf.get(key('Annots')));
  const keptAnnotations = new Set(kept.flatMap(annotations));
  for (const annotation of dropped.flatMap(annotations)) {
    if (annotation instanceof PDFRef && !keptAnnotations.has(annotation)) context.delete(annotation);
  }
  for (const [, leaf] of kept) {
    leaf.delete(key('B')); // Article threads run through several pages.
    const items = annotations([leaf as never, leaf]);
    const left = items.filter(item => {
      const annotation = asDict(document, item);
      return !(annotation?.get(key('Subtype')) === key('Link') && removed.has(targetPage(document, annotation)));
    });
    if (left.length < items.length) leaf.set(key('Annots'), toArray(document, left));
  }
  catalog.delete(key('Threads'));
  pruneForm(document, removed);
  pruneStructure(document, removed);
  pruneOutline(document, removed);
  for (const [ref] of dropped) context.delete(ref);
}

/** Moves every object of a file into another one. Returns where each of them went. */
function moveObjects(target: PDFDocument, source: PDFDocument): Map<PDFRef, PDFRef> {
  const moved = new Map<PDFRef, PDFRef>();
  for (const [ref] of source.context.enumerateIndirectObjects()) moved.set(ref, target.context.nextRef());
  const convert = (object: PDFObject): PDFObject => {
    if (object instanceof PDFRef) return moved.get(object) ?? PDFNull;
    if (object instanceof PDFArray) return toArray(target, object.asArray().map(convert));
    if (object instanceof PDFStream || object instanceof PDFDict) {
      const copy = object.clone(target.context);
      const dict = copy instanceof PDFStream ? copy.dict : copy;
      for (const [name, value] of dict.entries()) dict.set(name, convert(value));
      return copy;
    }
    return object;
  };
  for (const [ref, object] of source.context.enumerateIndirectObjects()) target.context.assign(moved.get(ref)!, convert(object));
  return moved;
}

/** Keeps the printed page numbers (i, ii, 1, 2) with their pages. */
function moveLabels(document: PDFDocument, indexes: number[]): void {
  const { catalog, context } = document;
  const pairs = treePairs(document, catalog.get(key('PageLabels')), 'Nums')
    .map(([start, label]) => ({ start: (start as PDFNumber).asNumber(), label: asDict(document, label) }));
  if (!pairs.length) return;
  const nums: PDFObject[] = [];
  let expected: { label: PDFDict | undefined; number: number } | undefined;
  indexes.forEach((index, position) => {
    const { start, label } = pairs.filter(pair => pair.start <= index).at(-1) ?? { start: 0, label: undefined };
    const first = label?.get(key('St'));
    const number = (first instanceof PDFNumber ? first.asNumber() : 1) + index - start;
    if (!expected || expected.label !== label || expected.number !== number) {
      const own = label?.clone() ?? context.obj({ S: 'D' });
      own.set(key('St'), PDFNumber.of(number));
      nums.push(PDFNumber.of(position), own);
    }
    expected = { label, number: number + 1 };
  });
  catalog.set(key('PageLabels'), context.obj({ Nums: toArray(document, nums) }));
}

function setPages(document: PDFDocument, pages: { ref: PDFRef; rotation: number }[]): void {
  const { catalog, context } = document;
  const tree = PDFPageTree.withContext(context);
  const treeRef = context.register(tree);
  const used = new Set<PDFRef>();
  const before = new Map(pages.map(({ ref }) => {
    const angle = context.lookup((context.lookup(ref) as PDFPageLeaf).get(key('Rotate')));
    return [ref, angle instanceof PDFNumber ? angle.asNumber() : 0];
  }));
  const refs = pages.map(({ ref, rotation }) => {
    let leaf = context.lookup(ref) as PDFPageLeaf;
    const turned = before.get(ref)! + rotation;
    if (used.has(ref)) ref = context.register(leaf = leaf.clone()); // A broken file can list one page twice.
    used.add(ref);
    leaf.set(key('Parent'), treeRef);
    if (rotation || leaf.has(key('Rotate'))) leaf.set(key('Rotate'), PDFNumber.of(((turned % 360) + 360) % 360));
    return ref;
  });
  tree.set(key('Kids'), toArray(document, refs));
  tree.set(key('Count'), PDFNumber.of(refs.length));
  catalog.set(key('Pages'), treeRef);
}

export function pageCount(document: PDFDocument): number {
  return document.catalog.Pages().Count().asNumber();
}

export interface Assembled {
  document: PDFDocument;
  /** False when images of removed pages may still be in the file, because the content of a kept page cannot be read. */
  complete: boolean;
  /** False when formulas of joined forms may use a field of another file, because both files had the same names. */
  formulas: boolean;
}

/**
 * Builds one file from pages of one or more documents, in the given order. It changes the documents, so load them again
 * for another result. Nothing of a page that is left out stays in the file, unless `complete` is false. Links, bookmarks, form fields and the
 * structure for screen readers that belong to kept pages stay.
 */
export function assemble(documents: PDFDocument[], plan: PagePlan[]): Assembled {
  const order = [...new Set(plan.map(page => page.source))];
  const target = documents[order[0]!]!;
  const refs = new Map<number, PDFRef[]>();
  let complete = true;
  let formulas = true;
  for (const source of order) {
    const document = documents[source]!;
    const pages = leaves(document);
    const own = pages.map(([ref]) => ref);
    const indexes = plan.filter(page => page.source === source).map(page => page.index);
    // A broken file can list one page twice. It is only gone when no place of it is kept.
    const wanted = new Set(indexes.map(index => own[index]));
    const removed = new Set<unknown>(own.filter(ref => !wanted.has(ref)));
    if (removed.size || order.length > 1) resolveDestinations(document, own);
    else if (indexes.some((index, place) => index !== place)) pinDestinations(document, own);
    // A second copy of the whole form, with the values of every page of this file.
    if (removed.size || order.length > 1) asDict(document, document.catalog.get(key('AcroForm')))?.delete(key('XFA'));
    keepPages(document, pages, new Set(indexes));
    if (order.length > 1) document.catalog.delete(key('PageLabels'));
    else moveLabels(document, indexes);
    setPages(document, indexes.map(index => ({ ref: own[index]!, rotation: 0 })));
    removeDangling(document, removed);
    if (removed.size) {
      if (!removeUnusedResources(document)) complete = false;
      pruneLayers(document);
    }
    removeUnused(document);
    if (document === target) {
      refs.set(source, own);
      continue;
    }
    shiftStructure(target, document);
    const moved = moveObjects(target, document);
    refs.set(source, own.map(ref => moved.get(ref)!));
    const added = target.context.lookup(moved.get(document.context.trailerInfo.Root as PDFRef)!) as PDFDict;
    if (!appendForm(target, added.get(key('AcroForm')), [...moved.values()])) formulas = false;
    appendOutline(target, added.get(key('Outlines')));
    appendStructure(target, added.get(key('StructTreeRoot')), added.get(key('MarkInfo')));
    appendLayers(target, added.get(key('OCProperties')));
  }
  setPages(target, plan.map(({ source, index, rotation }) => ({ ref: refs.get(source)![index]!, rotation })));
  removeUnused(target);
  return { document: target, complete, formulas };
}
