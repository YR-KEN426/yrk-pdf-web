import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFStream, PDFString, type PDFObject } from '@cantoo/pdf-lib';

export interface EditablePdf {
  document: PDFDocument;
  /** The original carries a digital signature. Writing the file again makes it invalid. */
  signed: boolean;
}

/** The parts of the document information that pdf.js reads. */
export type DocumentInfo = Partial<Record<string, unknown>>;

/** Every object that can be reached from the trailer, following references. */
function reachable({ context }: PDFDocument): { refs: Set<PDFRef>; dicts: PDFDict[] } {
  const refs = new Set<PDFRef>();
  const dicts: PDFDict[] = [];
  const { Root, Info } = context.trailerInfo;
  const waiting: (PDFObject | undefined)[] = [Root, Info];
  while (waiting.length) {
    const object = waiting.pop();
    if (object instanceof PDFRef) {
      if (refs.has(object)) continue;
      refs.add(object);
      waiting.push(context.lookup(object));
    } else if (object instanceof PDFArray) {
      for (const item of object.asArray()) waiting.push(item);
    } else {
      const dict = object instanceof PDFStream ? object.dict : object;
      if (!(dict instanceof PDFDict)) continue;
      dicts.push(dict);
      for (const value of dict.values()) waiting.push(value);
    }
  }
  return { refs, dicts };
}

/**
 * Removes objects nothing points to. pdf-lib writes them to the new file otherwise, and they include the
 * check values of the old password and copies of content that is no longer on any page.
 */
export function removeUnused(document: PDFDocument): PDFDict[] {
  const { refs, dicts } = reachable(document);
  for (const [ref] of document.context.enumerateIndirectObjects()) {
    if (!refs.has(ref)) document.context.delete(ref);
  }
  return dicts;
}

/** pdf-lib loses the title, author and dates of a protected file, so put back what the viewer read. */
function restoreInfo(document: PDFDocument, info: DocumentInfo): void {
  if (document.context.trailerInfo.Info) return;
  const dict = document.context.obj({});
  for (const key of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer']) {
    const value = info[key];
    if (typeof value === 'string' && value) dict.set(PDFName.of(key), PDFHexString.fromText(value));
  }
  for (const key of ['CreationDate', 'ModDate']) {
    const value = info[key];
    if (typeof value === 'string' && /^D:[\d+\-Z']+$/.test(value)) dict.set(PDFName.of(key), PDFString.of(value));
  }
  if (dict.keys().length) document.context.trailerInfo.Info = document.context.register(dict);
}

export async function loadEditable(bytes: Uint8Array, password: string | undefined, info: DocumentInfo): Promise<EditablePdf> {
  const document = await PDFDocument.load(bytes, { password: password ?? '', updateMetadata: false });
  restoreInfo(document, info);
  const signed = removeUnused(document).some(dict => dict.has(PDFName.of('ByteRange')) && dict.has(PDFName.of('Contents')));
  return { document, signed };
}

export async function writePdf(document: PDFDocument): Promise<Uint8Array<ArrayBuffer>> {
  removeUnused(document);
  return await document.save({ addDefaultPage: false, updateFieldAppearances: false }) as Uint8Array<ArrayBuffer>;
}

export function outputName(name: string, suffix: string): string {
  return `${name.replace(/\.pdf$/i, '') || 'document'}${suffix}.pdf`;
}
