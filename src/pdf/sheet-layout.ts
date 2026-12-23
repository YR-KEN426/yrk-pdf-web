import { papers, type Paper } from './paper';

export type Layout = 2 | 4 | 6 | 9 | 'booklet';

export interface SheetOptions {
  layout: Layout;
  paper: Paper;
}

const margin = 14.17; // 5 mm: most printers cannot print closer to the edge.
const gap = 8;

/**
 * Pages for each side, two by two: positions, or undefined for a blank half. Eight pages give 8 1 | 2 7 | 6 3 | 4 5.
 * Same order as the Windows program.
 */
export function bookletOrder(count: number): (number | undefined)[] {
  const padded = Math.ceil(count / 4) * 4;
  return Array.from({ length: padded / 4 }, (_, sheet) => [padded - 1 - 2 * sheet, 2 * sheet, 2 * sheet + 1, padded - 2 - 2 * sheet])
    .flat().map(position => position < count ? position : undefined);
}

export function sheetCount(pages: number, layout: Layout): number {
  return layout === 'booklet' ? Math.ceil(pages / 4) * 2 : Math.ceil(pages / layout);
}

interface Box { x: number; y: number; width: number; height: number }

/** The size of a sheet and its places for pages, from the top left. Two and six fit best with the paper turned against the pages. */
export function sheetPlaces(layout: Layout, paper: Paper, landscapePages: boolean): { sheet: [number, number]; places: Box[] } {
  const [short, long] = papers[paper];
  const turned = layout === 2 || layout === 6 ? !landscapePages : layout === 'booklet' || landscapePages;
  const sheet: [number, number] = turned ? [long, short] : [short, long];
  const [columns, rows] = layout === 'booklet' ? [2, 1] : layout === 2 ? (turned ? [2, 1] : [1, 2]) : layout === 6 ? (turned ? [3, 2] : [2, 3]) : layout === 4 ? [2, 2] : [3, 3];
  const space = layout === 'booklet' ? 2 * margin : gap; // Half on each side of the fold.
  const width = (sheet[0] - 2 * margin - space * (columns - 1)) / columns;
  const height = (sheet[1] - 2 * margin - space * (rows - 1)) / rows;
  return {
    sheet,
    places: Array.from({ length: columns * rows }, (_, index) => ({
      x: margin + (index % columns) * (width + space),
      y: sheet[1] - margin - height - Math.floor(index / columns) * (height + space),
      width, height,
    })),
  };
}
