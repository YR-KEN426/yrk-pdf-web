export type Paper = 'a4' | 'letter';
export type PicturePaper = Paper | 'match';

/** Width and height in points, standing up. */
export const papers: Record<Paper, readonly [number, number]> = { a4: [595.276, 841.89], letter: [612, 792] };

const margin = 28.35;
const matchDpi = 150;

/** Page size and the place of the picture on it. Same rules as the Windows program. */
export function picturePage(width: number, height: number, paper: PicturePaper): { page: [number, number]; x: number; y: number; width: number; height: number } {
  if (paper === 'match') {
    // Readers do not accept pages under 3 or over 14,400 points.
    const scale = Math.min(14_400 / Math.max(width, height), Math.max(72 / matchDpi, 3 / Math.min(width, height)));
    return { page: [width * scale, height * scale], x: 0, y: 0, width: width * scale, height: height * scale };
  }
  const [short, long] = papers[paper];
  const page: [number, number] = width > height ? [long, short] : [short, long];
  const scale = Math.min((page[0] - 2 * margin) / width, (page[1] - 2 * margin) / height);
  return { page, x: (page[0] - width * scale) / 2, y: (page[1] - height * scale) / 2, width: width * scale, height: height * scale };
}
