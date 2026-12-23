import type { DrawnContent, PictureContent, SymbolContent } from './overlays';

/** Office stamps with the same words, shapes and sizes as in YRK PDF for Windows. */

export type StampShape = 'box' | 'doubleBox' | 'oval' | 'ribbon' | 'seal';
export type StampColor = 'red' | 'blue' | 'green' | 'black';
export type StampLanguage = 'th' | 'en' | 'both';
export type DateStyle = 'none' | 'thaiShort' | 'thaiLong' | 'thaiNumeric' | 'english';

export interface Preset {
  readonly th: string;
  readonly en: string;
  readonly color: StampColor;
  readonly shape: StampShape;
  readonly dated: boolean;
  /** "Certified copy" has a purpose and can have a signature. */
  readonly certified?: boolean;
}

export const presets: readonly Preset[] = [
  { th: 'อนุมัติ', en: 'APPROVED', color: 'green', shape: 'doubleBox', dated: true },
  { th: 'ได้รับแล้ว', en: 'RECEIVED', color: 'blue', shape: 'box', dated: true },
  { th: 'จ่ายแล้ว', en: 'PAID', color: 'red', shape: 'doubleBox', dated: true },
  { th: 'ตรวจสอบแล้ว', en: 'CHECKED', color: 'green', shape: 'box', dated: true },
  { th: 'ต้นฉบับ', en: 'ORIGINAL', color: 'red', shape: 'box', dated: false },
  { th: 'สำเนา', en: 'COPY', color: 'blue', shape: 'box', dated: false },
  { th: 'ด่วน', en: 'URGENT', color: 'red', shape: 'oval', dated: false },
  { th: 'ยกเลิก', en: 'CANCELLED', color: 'red', shape: 'doubleBox', dated: false },
  { th: 'ลับ', en: 'CONFIDENTIAL', color: 'red', shape: 'box', dated: false },
  { th: 'สำเนาถูกต้อง', en: 'CERTIFIED TRUE COPY', color: 'blue', shape: 'box', dated: true, certified: true },
];

export interface StampDesign {
  readonly text: string;
  /** Smaller lines under the word. */
  readonly details: readonly string[];
  readonly color: SymbolContent['color'];
  readonly shape: StampShape;
  /** Set for a certified copy: smaller letters, and room for a signature. */
  readonly certified?: boolean;
  readonly signature?: DrawnContent | PictureContent;
}

/** A date with a year of the Buddhist era for the Thai styles. */
export function formatDate(date: Date, style: DateStyle): string {
  if (style === 'none') return '';
  const thai = style !== 'english';
  // The parts put together here, because browsers do not agree on the rest, such as "พ.ศ.".
  const parts = new Intl.DateTimeFormat(thai ? 'th-TH-u-ca-buddhist-nu-latn' : 'en-US-u-ca-gregory-nu-latn', {
    day: 'numeric', month: style === 'thaiLong' ? 'long' : style === 'thaiNumeric' ? 'numeric' : 'short', year: 'numeric',
  }).formatToParts(date);
  const [day, month, year] = ['day', 'month', 'year'].map(type => parts.find(part => part.type === type)!.value) as [string, string, string];
  return style === 'thaiNumeric' ? `${day.padStart(2, '0')}/${month.padStart(2, '0')}/${year}` : `${day} ${month} ${year}`;
}

const isThai = (letter: string): boolean => letter >= '\u0e00' && letter <= '\u0e7f';

/** "สมัครงาน" becomes "ใช้สำหรับสมัครงานเท่านั้น". Words that are there already are not said twice. */
export function formatPurpose(purpose: string, language: StampLanguage): string {
  let text = purpose.trim();
  if (!text) return '';
  if (language === 'en') {
    if (!/^for\b/i.test(text)) text = `For ${text}`;
    return /\bonly$/i.test(text) ? text : `${text} only`;
  }
  // Thai has no spaces between words, but Latin letters and digits next to it need one.
  if (!text.startsWith('ใช้สำหรับ')) text = `ใช้สำหรับ${isThai(text[0]!) ? '' : ' '}${text}`;
  return text.endsWith('เท่านั้น') ? text : `${text}${isThai(text.at(-1)!) ? '' : ' '}เท่านั้น`;
}
