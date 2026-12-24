import { PDFBool, PDFDict, PDFHexString, PDFNumber, PDFRef, PDFString, type PDFName, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { asDict, asItems, key, toArray } from './objects';

/** Removes form fields that were only on removed pages, with the values typed in them. */
export function pruneForm(document: PDFDocument, removed: Set<unknown>): void {
  const form = asDict(document, document.catalog.get(key('AcroForm')));
  if (!form) return;
  const seen = new Set<PDFDict>();
  const keep = (value: PDFObject): boolean => {
    const field = asDict(document, value);
    if (!field || seen.has(field)) return false;
    seen.add(field);
    const kids = asItems(document, field.get(key('Kids')));
    const kept = kids.filter(keep);
    if (kids.length) field.set(key('Kids'), toArray(document, kept));
    const stays = kids.length ? kept.length > 0 : !removed.has(field.get(key('P')));
    if (!stays && value instanceof PDFRef) document.context.delete(value);
    return stays;
  };
  const fields = asItems(document, form.get(key('Fields'))).filter(keep);
  form.set(key('Fields'), toArray(document, fields));
  if (!fields.length) document.catalog.delete(key('AcroForm'));
}

function fieldName(document: PDFDocument, field: PDFDict | undefined): string {
  const name = field && document.context.lookup(field.get(key('T')));
  return name instanceof PDFString || name instanceof PDFHexString ? name.decodeText() : '';
}

/**
 * Joins the form of an added file, already in this document. Fields with a name that is taken get a new one and
 * keep their value. Returns false when formulas of the added file may still ask for the old names.
 */
export function appendForm(document: PDFDocument, addedRef: PDFObject | undefined, addedObjects: PDFRef[]): boolean {
  const { catalog } = document;
  const added = asDict(document, addedRef);
  if (!added) return true;
  const form = asDict(document, catalog.get(key('AcroForm')));
  if (!form) {
    catalog.set(key('AcroForm'), addedRef!);
    return true;
  }

  const fields = asItems(document, form.get(key('Fields')));
  const extra = asItems(document, added.get(key('Fields')));
  const taken = new Set(fields.map(field => fieldName(document, asDict(document, field))));
  // The form's defaults apply to every field, so an added field must carry its own.
  const defaults = ['DA', 'Q'].flatMap(name => added.has(key(name)) ? [[key(name), added.get(key(name))!] as const] : []);
  if (form.has(key('Q')) && !added.has(key('Q'))) defaults.push([key('Q'), PDFNumber.of(0)]);
  let renamed = false;
  for (const value of extra) {
    const field = asDict(document, value);
    if (!field) continue;
    for (const [name, object] of defaults) if (!field.has(name)) field.set(name, object);
    const name = fieldName(document, field);
    if (!name) continue;
    let free = name;
    for (let number = 2; taken.has(free); number++) free = `${name}_${number}`;
    if (free !== name) {
      field.set(key('T'), PDFHexString.fromText(free));
      renamed = true;
    }
    taken.add(free);
  }
  form.set(key('Fields'), toArray(document, [...fields, ...extra]));
  const calculated = asItems(document, added.get(key('CO')));
  const order = [...asItems(document, form.get(key('CO'))), ...calculated];
  const right = !renamed || !calculated.length;
  if (order.length) form.set(key('CO'), toArray(document, order));
  const flags = [form, added].map(dict => dict.get(key('SigFlags'))).filter(value => value instanceof PDFNumber);
  if (flags.length) form.set(key('SigFlags'), PDFNumber.of(flags.reduce((sum, value) => sum | value.asNumber(), 0)));
  const appearances = key('NeedAppearances');
  if (document.context.lookup(added.get(appearances)) === PDFBool.True) form.set(appearances, PDFBool.True);

  const extraResources = asDict(document, added.get(key('DR')));
  if (!extraResources) return right;
  const resources = asDict(document, form.get(key('DR')));
  if (!resources) {
    form.set(key('DR'), extraResources);
    return right;
  }
  const fonts = new Map<PDFName, PDFName>();
  for (const [kind, value] of extraResources.entries()) {
    const from = asDict(document, value);
    const into = asDict(document, resources.get(kind));
    if (!into) resources.set(kind, value);
    else {
      for (const [name, object] of from?.entries() ?? []) {
        let free = name;
        // Two files often give different fonts the same name.
        if (kind === key('Font')) for (let number = 2; into.has(free) || (free !== name && from!.has(free)); number++) free = key(`${name.decodeText()}_${number}`);
        if (free !== name) fonts.set(name, free);
        if (!into.has(free)) into.set(free, object);
      }
    }
  }
  if (!fonts.size) return right;
  for (const ref of addedObjects) {
    const dict = asDict(document, ref);
    const style = document.context.lookup(dict?.get(key('DA')));
    if (!dict || !(style instanceof PDFString || style instanceof PDFHexString)) continue;
    const text = (style instanceof PDFString ? style.asString() : style.decodeText())
      .replace(/\/([^\s()<>[\]{}/%]+)(?=(?:\s|%[^\r\n]*[\r\n])+[-+.\d]+(?:\s|%[^\r\n]*[\r\n])+Tf)/g, (all, name: string) => fonts.get(key(name))?.toString() ?? all);
    dict.set(key('DA'), PDFString.of(text));
  }
  return right;
}
