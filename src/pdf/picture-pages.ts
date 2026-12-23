import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { multiply, operator } from './matrix';
import { picturePage, type PicturePaper } from './paper';
import { embedPicture, orientations, type Picture } from './pictures';

/** Makes a PDF with one picture on each page. */
export async function picturesToPdf(pictures: Picture[], paper: PicturePaper): Promise<Uint8Array<ArrayBuffer>> {
  const document = await PDFDocument.create({ updateMetadata: false });
  const { context } = document;
  for (const picture of pictures) {
    const place = picturePage(picture.width, picture.height, paper);
    const { node } = document.addPage(place.page);
    const image = await embedPicture(document, picture);
    const matrix = multiply(orientations[picture.orientation]!, [place.width, 0, 0, place.height, place.x, place.y]);
    node.set(PDFName.of('Resources'), context.obj({ XObject: { Im: image } }));
    node.set(PDFName.of('Contents'), context.register(context.flateStream(`q ${operator(matrix)} /Im Do Q`)));
  }
  return await document.save({ addDefaultPage: false }) as Uint8Array<ArrayBuffer>;
}
