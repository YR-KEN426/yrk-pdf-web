import { PDFArray, PDFDict, PDFRef, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { asDict, asItems, key, reachable, toArray } from './objects';

/** Removes layers that nothing on the pages uses. Their names can be text of a removed page. */
export function pruneLayers(document: PDFDocument): void {
  const { catalog, context } = document;
  const properties = catalog.get(key('OCProperties'));
  const layers = asDict(document, properties);
  if (!layers) return;
  catalog.delete(key('OCProperties'));
  const { refs } = reachable(document);
  const all = asItems(document, layers.get(key('OCGs')));
  const kept = new Set(all.filter(layer => layer instanceof PDFRef && refs.has(layer)));
  if (!kept.size) return;
  catalog.set(key('OCProperties'), properties!);
  layers.set(key('OCGs'), toArray(document, [...kept]));

  /** The list of layers people see. It has groups inside groups, with a text or a layer before them. */
  const prune = (items: PDFObject[], depth: number): PDFObject[] => items.flatMap(item => {
    const inner = context.lookup(item);
    if (!(inner instanceof PDFArray)) return kept.has(item) || !(item instanceof PDFRef) ? [item] : [];
    const left = depth < 50 ? prune(inner.asArray(), depth + 1) : [];
    return left.some(value => kept.has(value) || value instanceof PDFArray) ? [toArray(document, left)] : [];
  });
  const configurations = [layers.get(key('D')), ...asItems(document, layers.get(key('Configs')))].flatMap(value => asDict(document, value) ?? []);
  for (const configuration of configurations) {
    for (const name of ['ON', 'OFF', 'Locked', 'Order', 'RBGroups']) {
      if (configuration.has(key(name))) configuration.set(key(name), toArray(document, prune(asItems(document, configuration.get(key(name))), 0)));
    }
    for (const usage of asItems(document, configuration.get(key('AS')))) {
      const dict = asDict(document, usage);
      // Without a list the rule is for every layer.
      if (dict?.has(key('OCGs'))) dict.set(key('OCGs'), toArray(document, prune(asItems(document, dict.get(key('OCGs'))), 0)));
    }
  }
}

/** Joins the layers of an added file, already in this document. Hidden layers stay hidden. */
export function appendLayers(document: PDFDocument, addedRef: PDFObject | undefined): void {
  const added = asDict(document, addedRef);
  if (!added) return;
  const layers = asDict(document, document.catalog.get(key('OCProperties')));
  if (!layers) return document.catalog.set(key('OCProperties'), addedRef!);
  const join = (into: PDFDict, from: PDFDict, name: string): void => {
    const items = [...asItems(document, into.get(key(name))), ...asItems(document, from.get(key(name)))];
    if (items.length) into.set(key(name), toArray(document, items));
  };
  join(layers, added, 'OCGs');
  let into = asDict(document, layers.get(key('D')));
  if (!into) layers.set(key('D'), into = document.context.obj({}));
  const from = asDict(document, added.get(key('D'))) ?? document.context.obj({});
  const all = asItems(document, added.get(key('OCGs')));
  const state = (config: PDFDict): unknown => config.get(key('BaseState')) ?? key('ON');
  // The starting state is one setting for the whole file, so write it out for layers that had another one.
  const on = new Set(asItems(document, from.get(key('ON'))));
  const off = new Set(asItems(document, from.get(key('OFF'))));
  const hidden = all.filter(layer => off.has(layer) || (state(from) === key('OFF') && !on.has(layer)));
  const shown = all.filter(layer => !hidden.includes(layer));
  const append = (name: string, items: PDFObject[]): void => {
    if (items.length) into.set(key(name), toArray(document, [...asItems(document, into.get(key(name))), ...items]));
  };
  append('OFF', hidden);
  append('ON', shown);
  for (const name of ['Order', 'AS', 'RBGroups', 'Locked']) join(into, from, name);
}
