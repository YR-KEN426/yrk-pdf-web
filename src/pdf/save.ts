import { PDFDocument, PDFHexString, PDFName, PDFString } from '@cantoo/pdf-lib';
import { asDict, removeUnused } from './objects';

export interface EditablePdf {
  document: PDFDocument;
  /** The original carries a digital signature. Writing the file again makes it invalid. */
  signed: boolean;
  /** The file has other files inside it. */
  attachments: boolean;
}

/** The parts of the document information that pdf.js reads. */
export type DocumentInfo = Partial<Record<string, unknown>>;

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
  const signed = removeUnused(document).dicts.some(dict => dict.has(PDFName.of('ByteRange')) && dict.has(PDFName.of('Contents')));
  const attachments = asDict(document, document.catalog.get(PDFName.of('Names')))?.has(PDFName.of('EmbeddedFiles')) ?? false;
  return { document, signed, attachments };
}

export async function writePdf(document: PDFDocument): Promise<Uint8Array<ArrayBuffer>> {
  // Illustrator would reopen its private copy of the artwork, including deleted content.
  const piece = PDFName.of('PieceInfo');
  for (const node of [document.catalog, ...document.getPages().map(page => page.node)]) {
    const info = asDict(document, node.get(piece));
    if (!info) continue;
    info.delete(PDFName.of('Illustrator'));
    if (!info.keys().length) node.delete(piece);
  }
  removeUnused(document);
  return await document.save({ addDefaultPage: false, updateFieldAppearances: false }) as Uint8Array<ArrayBuffer>;
}

export function outputName(name: string, suffix: string): string {
  return `${name.replace(/\.(pdf|ai|dwg|dxf)$/i, '') || 'document'}${suffix}.pdf`;
}
