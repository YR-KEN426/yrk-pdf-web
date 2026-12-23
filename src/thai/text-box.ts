import type { TextContent } from '../pdf/overlays';
import { loadFont, type FontWeight, type TextFont } from './font';
import { shapeText } from './shape';
import { wrapText } from './wrap';

export type Fonts = Readonly<Record<FontWeight, TextFont>>;

export async function loadFonts(): Promise<Fonts> {
  const [regular, bold] = await Promise.all([loadFont('regular'), loadFont('bold')]);
  return { regular, bold };
}

export type TextStyle = Pick<TextContent, 'text' | 'weight' | 'color' | 'align'>;

/** Breaks text into the lines of a box. `width` is in parts of the font size. */
export function layText(fonts: Fonts, { text, weight, color, align }: TextStyle, width: number): TextContent {
  const font = fonts[weight];
  return { text, weight, color, align, font, width, lines: wrapText(font, text, width).map(line => shapeText(font, line)) };
}

/** The width of the longest line, when only the user breaks lines. */
export const naturalWidth = (font: TextFont, text: string): number => Math.max(...text.split(/\r\n|[\r\n]/).map(line => shapeText(font, line).width));
