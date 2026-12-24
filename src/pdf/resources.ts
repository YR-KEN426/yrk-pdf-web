import { PDFName, PDFRawStream, type PDFDict, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { asDict, asItems, decoded, key, reachable } from './objects';

/** The operators that use a resource by its name. Color spaces are left out: some work without being named, and they hold no content. */
const kindOf: Record<string, string> = {
  Do: 'XObject', gs: 'ExtGState', Tf: 'Font', scn: 'Pattern', SCN: 'Pattern', sh: 'Shading', BDC: 'Properties', DP: 'Properties',
};
const kinds = [...new Set(Object.values(kindOf))];

/** Every word a page may contain besides names and values. Anything else means the text was not understood. */
const operators = new Set(('b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EI EMC ET EX f F f* G g gs h i ID j J K k l M m MP n '
  + 'q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y \' " true false null').split(' '));

type Used = Map<string, Set<PDFName>>;

const regular = /[^\0\t\n\f\r ()<>[\]{}/%]+/y;

/** Collects the resources a content stream uses. Returns false when the text is damaged, so some may be missing. */
function scan(text: string, use: (kind: string, name: PDFName) => void, seen?: (operator: string) => void): boolean {
  let names: PDFName[] = [];
  let at = 0;
  const word = (): string => {
    regular.lastIndex = at;
    const found = regular.exec(text)?.[0] ?? '';
    at += found.length;
    return found;
  };
  while (at < text.length) {
    const char = text[at]!;
    if (char === '%') {
      while (at < text.length && text[at] !== '\n' && text[at] !== '\r') at++;
    } else if (char === '(') {
      let depth = 0;
      do {
        if (at >= text.length) return false;
        if (text[at] === '\\') at++;
        else if (text[at] === '(') depth++;
        else if (text[at] === ')') depth--;
        at++;
      } while (depth);
    } else if (char === '<' && text[at + 1] === '<') {
      at += 2;
    } else if (char === '>') {
      names = []; // What is written out in place names nothing in the resources.
      at++;
    } else if (char === '<') {
      // Text written as digits and the letters A to F.
      at = text.indexOf('>', at) + 1;
      if (!at) return false;
    } else if (char === '/') {
      at++;
      names.push(PDFName.of(word()));
    } else {
      const operator = word();
      if (!operator) {
        at++; // A space or a bracket.
        continue;
      }
      if (/^[-+.\d]/.test(operator)) continue;
      if (operator === 'ID') {
        // The bytes of a small image follow. They can hold its end mark by chance: then nobody can tell where it ends.
        const end = /[\0\t\n\f\r ]EI(?=[\0\t\n\f\r ]|$)/g;
        end.lastIndex = at;
        if (!end.test(text)) return false;
        const next = text.slice(end.lastIndex).search(/[\0\t\n\f\r ]BI[\0\t\n\f\r /]/);
        const until = next < 0 ? text.length : end.lastIndex + next;
        at = end.lastIndex;
        if (end.test(text) && end.lastIndex <= until) return false;
      } else if (!operators.has(operator)) {
        return false;
      }
      seen?.(operator);
      const kind = kindOf[operator];
      // The first name of marked content only says what kind it is. The list comes last.
      if (kind) for (const name of kind === 'Properties' ? names.slice(-1) : names) use(kind, name);
      if (operator !== 'true' && operator !== 'false' && operator !== 'null') names = [];
    }
  }
  return true;
}

const textOf = (stream: PDFRawStream): string => new TextDecoder('latin1').decode(decoded(stream));

/**
 * How often to save the state before the content of a page, and to restore it after, so that nothing it does reaches what
 * comes next. Damaged pages restore more or less often than they save.
 */
export function stateGuards(document: PDFDocument, contents: PDFObject[]): { before: number; after: number } {
  let depth = 0;
  let lowest = 0;
  try {
    const text = contents.map(item => document.context.lookup(item)).filter(stream => stream instanceof PDFRawStream).map(textOf).join('\n');
    scan(text, () => {}, operator => {
      if (operator === 'q') depth++;
      else if (operator === 'Q') lowest = Math.min(lowest, --depth);
    });
  } catch { /* Unreadable content draws nothing. */ }
  return { before: 1 - lowest, after: 1 - lowest + depth };
}

/** What the streams use, or undefined when they cannot be read. `sure` is false when more may be listed than is used. */
function usedNames(document: PDFDocument, streams: PDFObject[], resources: PDFDict, drawings: PDFObject[]): { used: Used; sure: boolean } | undefined {
  const used: Used = new Map(kinds.map(kind => [kind, new Set()]));
  const list = (kind: string): PDFDict | undefined => asDict(document, resources.get(key(kind)));
  const [xobjects, fonts] = [list('XObject'), list('Font')];
  const waiting = [...drawings];
  const seen = new Set<PDFObject>();
  const use = (kind: string, name: PDFName): void => {
    const names = used.get(kind)!;
    if (names.has(name)) return;
    names.add(name);
    // An old form or drawn font without resources of its own uses the ones of the page.
    const item = asDict(document, (kind === 'XObject' ? xobjects : kind === 'Font' ? fonts : undefined)?.get(name));
    if (!item || item.has(key('Resources'))) return;
    if (item.get(key('Subtype')) === key('Form')) waiting.push(xobjects!.get(name)!);
    else if (item.get(key('Subtype')) === key('Type3')) waiting.push(...asDict(document, item.get(key('CharProcs')))?.values() ?? []);
  };
  let sure = true;
  /** Reads streams as one text: a page may be cut anywhere between two words. */
  const read = (objects: PDFObject[]): boolean => {
    let text = '';
    for (const object of objects) {
      const stream = document.context.lookup(object);
      if (!stream) continue;
      if (!(stream instanceof PDFRawStream)) return false;
      try {
        text += `${textOf(stream)}\n`;
      } catch {
        return false;
      }
    }
    if (scan(text, use)) return true;
    // Keep everything that could be a name rather than break the page.
    sure = false;
    for (const [, name] of text.matchAll(/\/([^\s()<>[\]{}/%]+)/g)) for (const kind of kinds) use(kind, PDFName.of(name!));
    return true;
  };
  if (!read(streams)) return undefined;
  while (waiting.length) {
    const next = waiting.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    if (!read([next])) return undefined;
  }
  return { used, sure };
}

/** Drawings of the notes and fields on a page. Without resources of their own they use the ones of the page. */
function looksOf(document: PDFDocument, page: PDFDict): PDFObject[] {
  if (page.get(key('Type')) !== key('Page')) return [];
  return asItems(document, page.get(key('Annots')))
    .flatMap(item => asDict(document, asDict(document, item)?.get(key('AP')))?.values() ?? [])
    .flatMap(look => document.context.lookup(look) instanceof PDFRawStream ? [look] : asDict(document, look)?.values() ?? [])
    .filter(look => {
      const stream = document.context.lookup(look);
      return stream instanceof PDFRawStream && !stream.dict.has(key('Resources'));
    });
}

/** What marked content says can be listed in the resources of the page. Takes away what no mark names any more. */
export function dropProperties(document: PDFDocument, page: PDFDict): void {
  const resources = asDict(document, page.get(key('Resources')))?.clone();
  const properties = asDict(document, resources?.get(key('Properties')))?.clone();
  if (!resources || !properties) return;
  const content = asItems(document, page.get(key('Contents')));
  // A note that cannot be read must not keep what the page said before.
  const found = usedNames(document, content, resources, looksOf(document, page)) ?? usedNames(document, content, resources, []);
  if (!found) return;
  for (const name of properties.keys()) if (!found.used.get('Properties')!.has(name)) properties.delete(name);
  resources.set(key('Properties'), properties);
  page.set(key('Resources'), resources);
}

/**
 * Many files list the images of all pages on each page, or on a drawing inside it. Takes away what is listed but not used,
 * so nothing of a removed page stays that way. Returns false when content cannot be read: its list then stays whole.
 */
export function removeUnusedResources(document: PDFDocument): boolean {
  let complete = true;
  const streams = new Map<PDFDict, PDFRawStream>();
  for (const [, object] of document.context.enumerateIndirectObjects()) if (object instanceof PDFRawStream) streams.set(object.dict, object);
  for (const holder of reachable(document).dicts) {
    const resources = asDict(document, holder.get(key('Resources')));
    if (!resources) continue;
    const stream = streams.get(holder);
    const isFont = holder.get(key('Subtype')) === key('Type3');
    if (!stream && !isFont && holder.get(key('Type')) !== key('Page')) continue;
    const lists = kinds.flatMap(kind => {
      const list = asDict(document, resources.get(key(kind)));
      return list?.keys().length ? [[kind, list] as const] : [];
    });
    if (!lists.length) continue;
    const content = stream ? [stream] : isFont ? asDict(document, holder.get(key('CharProcs')))?.values() ?? [] : asItems(document, holder.get(key('Contents')));
    const found = usedNames(document, content, resources, looksOf(document, holder));
    if (!found?.sure) complete = false;
    if (!found) continue;
    const own = resources.clone();
    let changed = false;
    for (const [kind, list] of lists) {
      const unused = list.keys().filter(name => !found.used.get(kind)!.has(name));
      if (!unused.length) continue;
      const ownList = list.clone();
      for (const name of unused) ownList.delete(name);
      own.set(key(kind), ownList);
      changed = true;
    }
    if (changed) holder.set(key('Resources'), own);
  }
  return complete;
}
