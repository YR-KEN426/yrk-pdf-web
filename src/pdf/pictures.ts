import type { PDFDocument, PDFRef } from '@cantoo/pdf-lib';
import type { Matrix } from './matrix';
import { OpenProblem } from './open';

/** pdf.js leaves out larger ones, and one of this size already needs 600 MB to draw. */
export const maxPicturePixels = 150_000_000;

export interface Picture {
  readonly name: string;
  readonly kind: 'jpeg' | 'png';
  readonly bytes: Uint8Array;
  /** Size in pixels, the right way up. */
  readonly width: number;
  readonly height: number;
  /** How a camera says to turn the stored picture, 1 to 8. */
  readonly orientation: number;
}

export type PictureFormat = 'jpeg' | 'png' | 'other';

/** Looks at the first bytes, because names and types can be wrong. */
export function pictureFormat(start: Uint8Array): PictureFormat | undefined {
  const text = String.fromCharCode(...start.subarray(0, 16));
  if (text.startsWith('\xff\xd8\xff')) return 'jpeg';
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (/^GIF8|^BM|^RIFF[^]{4}WEBP/.test(text) || /^[^]{4}ftyp(avif|avis|heic|heix|mif1|msf1)/.test(text)) return 'other';
  return undefined;
}

function exifOrientation(view: DataView, start: number): number {
  const little = view.getUint16(start) === 0x4949;
  const directory = start + view.getUint32(start + 4, little);
  for (let index = 0; index < view.getUint16(directory, little); index++) {
    const entry = directory + 2 + index * 12;
    if (view.getUint16(entry, little) !== 0x0112) continue;
    const value = view.getUint16(entry + 8, little);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/** The orientation a camera wrote into a JPEG, or 1. */
export function jpegOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    for (let at = 2; view.getUint8(at) === 0xff && view.getUint8(at + 1) !== 0xda;) {
      if (view.getUint8(at + 1) === 0xff) {
        at++;
        continue;
      }
      const length = view.getUint16(at + 2);
      if (view.getUint8(at + 1) === 0xe1 && view.getUint32(at + 4) === 0x45786966) { // "Exif"
        return exifOrientation(view, at + 10);
      }
      at += 2 + length;
    }
  } catch { /* A cut-off header has no orientation. */ }
  return 1;
}

/**
 * Leaves out what a camera or program wrote about a JPEG, such as the place and time it was taken. The picture stays as it is.
 * Phones also add more pictures after the end, with the same details in them. Those go too.
 */
export function withoutDetails(bytes: Uint8Array): Uint8Array {
  const parts = [bytes.subarray(0, 2)];
  const says = (at: number, text: string): boolean => [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));
  for (let at = 2; at + 1 < bytes.length;) {
    const marker = bytes[at + 1]!;
    // Before a marker there can be any number of these bytes.
    if (bytes[at] !== 0xff || marker === 0xff || !marker) {
      at++;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(bytes.subarray(at, at + 2));
      break;
    }
    const alone = marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);
    let end = at + 2 + (alone ? 0 : Math.max(2, (bytes[at + 2] ?? 0) << 8 | (bytes[at + 3] ?? 0)));
    if (marker === 0xda) {
      // The picture itself goes on to the next marker.
      while (end < bytes.length && !(bytes[end] === 0xff && bytes[end + 1]! > 0 && bytes[end + 1] !== 0xff && !(bytes[end + 1]! >= 0xd0 && bytes[end + 1]! <= 0xd7))) end++;
    }
    // Of what programs add, only this is needed for the size and the colors.
    const added = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    const needed = (marker === 0xe0 && says(at + 4, 'JFIF')) || (marker === 0xe2 && says(at + 4, 'ICC_PROFILE')) || (marker === 0xee && says(at + 4, 'Adobe'));
    if (marker === 0xe0 && needed && end - at > 18) {
      // Behind the size there can be a small copy of the picture, maybe from before it was edited.
      const size = bytes.slice(at, at + 18);
      size.set([0, 16], 2);
      size.set([0, 0], 16);
      parts.push(size);
    } else if (!added || needed) parts.push(bytes.subarray(at, end));
    at = end;
  }
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/** Where a stored picture goes in a square of 1 by 1, for each orientation. */
export const orientations: Record<number, Matrix> = {
  1: [1, 0, 0, 1, 0, 0], 2: [-1, 0, 0, 1, 1, 0], 3: [-1, 0, 0, -1, 1, 1], 4: [1, 0, 0, -1, 0, 1],
  5: [0, -1, -1, 0, 1, 1], 6: [0, -1, 1, 0, 0, 1], 7: [0, 1, 1, 0, 0, 0], 8: [0, 1, -1, 0, 1, 0],
};

/** Draws a picture on a canvas and gives it back as a file PDF can hold. */
async function convert(bitmap: ImageBitmap, photo: boolean): Promise<{ kind: Picture['kind']; bytes: Uint8Array }> {
  const canvas = document.createElement('canvas');
  try {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0);
    let opaque = photo;
    for (let top = 0; opaque && top < canvas.height; top += 256) {
      const { data } = context.getImageData(0, top, canvas.width, Math.min(256, canvas.height - top));
      for (let index = 3; index < data.length; index += 4) if (data[index] !== 255) { opaque = false; break; }
    }
    const kind = opaque ? 'jpeg' : 'png';
    const blob = await new Promise<Blob | null>(resolve => { canvas.toBlob(resolve, `image/${kind}`, 0.92); });
    if (!blob) throw new OpenProblem('memory');
    return { kind, bytes: new Uint8Array(await blob.arrayBuffer()) };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** Firefox shows a cut-off PNG as far as it goes, but it cannot go into a PDF. */
export function pngComplete(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 12 <= bytes.length; at += 12 + view.getUint32(at)) if (view.getUint32(at + 4) === 0x49454e44) return true; // "IEND"
  return false;
}

/** A PNG can say how to turn it, too. Browsers do that and PDF does not. */
export function pngTurned(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    for (let at = 8; at + 12 <= bytes.length; at += 12 + view.getUint32(at)) if (view.getUint32(at + 4) === 0x65584966) return exifOrientation(view, at + 8) !== 1; // "eXIf"
  } catch { /* Damaged: not turned. */ }
  return false;
}

/** The size a picture says it has, to refuse a huge one before it fills the memory. 0 when it does not say. */
export function statedPixels(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (bytes[0] === 0x89) return view.getUint32(16) * view.getUint32(20);
    const start = String.fromCharCode(...bytes.subarray(0, 16));
    if (start.startsWith('GIF8')) return view.getUint16(6, true) * view.getUint16(8, true);
    if (start.startsWith('BM') && view.getUint32(14, true) === 12) return view.getUint16(18, true) * view.getUint16(20, true); // The oldest kind.
    if (start.startsWith('BM')) return Math.abs(view.getInt32(18, true) * view.getInt32(22, true));
    if (start.endsWith('WEBPVP8 ')) return (view.getUint16(26, true) & 0x3fff) * (view.getUint16(28, true) & 0x3fff);
    if (start.endsWith('WEBPVP8L')) {
      const sides = view.getUint32(21, true);
      return ((sides & 0x3fff) + 1) * ((sides >>> 14 & 0x3fff) + 1);
    }
    if (start.endsWith('WEBPVP8X')) return ((view.getUint32(24, true) & 0xffffff) + 1) * ((view.getUint32(26, true) >>> 8) + 1);
    if (start.slice(4, 8) === 'ftyp') { // AVIF and HEIC list the size of each picture inside.
      let [at, most] = [0, 0];
      while (view.getUint32(at + 4) !== 0x6d657461) { // "meta"
        const size = view.getUint32(at);
        if (size < 8) return 0; // Up to the end of the file, or longer than 4 GB.
        at += size;
      }
      const end = Math.min(bytes.length, at + view.getUint32(at)) - 16;
      // "ispe" with the length it always has.
      for (at += 12; at <= end; at++) if (view.getUint32(at) === 0x69737065 && view.getUint32(at - 4) === 20) most = Math.max(most, view.getUint32(at + 8) * view.getUint32(at + 12));
      return most;
    }
    for (let at = 2; bytes[at] === 0xff; at += bytes[at + 1] === 0xff ? 1 : 2 + view.getUint16(at + 2)) {
      const marker = bytes[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return view.getUint16(at + 5) * view.getUint16(at + 7);
      if (marker === 0xda) break;
    }
  } catch { /* Cut off: the browser decides. */ }
  return 0;
}

/** Reads a picture and checks that the browser can show it. */
export async function readPicture(file: File): Promise<Picture> {
  const source = new Uint8Array(await file.arrayBuffer());
  const format = pictureFormat(source);
  if (!format) throw new OpenProblem('unsupported');
  if (format === 'png' && !pngComplete(source)) throw new OpenProblem('corrupt');
  if (statedPixels(source) > maxPicturePixels) throw new OpenProblem('tooLarge');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    // Only Safari reads HEIC, for example.
    throw new OpenProblem(format === 'other' ? 'unsupported' : 'corrupt', { cause: error });
  }
  try {
    const { width, height } = bitmap;
    if (width * height > maxPicturePixels) throw new OpenProblem('tooLarge');
    if (format === 'png' && pngTurned(source)) return { name: file.name, ...await convert(bitmap, false), width, height, orientation: 1 };
    if (format !== 'other') return { name: file.name, kind: format, bytes: source, width, height, orientation: format === 'jpeg' ? jpegOrientation(source) : 1 };
    const photo = !/^GIF8|^BM/.test(String.fromCharCode(...source.subarray(0, 4)));
    return { name: file.name, ...await convert(bitmap, photo), width, height, orientation: 1 };
  } finally {
    bitmap.close();
  }
}

export async function embedPicture(target: PDFDocument, picture: Picture): Promise<PDFRef> {
  const image = await (picture.kind === 'jpeg' ? target.embedJpg(withoutDetails(picture.bytes)) : target.embedPng(picture.bytes));
  await image.embed();
  return image.ref;
}
