export type RangeProblem = { kind: 'empty' } | { kind: 'text'; text: string } | { kind: 'page'; page: number };

/**
 * Reads page ranges as people type them: "1-3, 5, 8-". Gives one list of zero-based pages per part. "8-" runs to the
 * last page, "-3" starts at the first and "5-3" counts down. The rules are the ones of YRK PDF for Windows.
 */
export function parseRanges(text: string, pageCount: number): number[][] | RangeProblem {
  // Thai digits mean the same.
  const plain = text.replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - 0x0e50));
  const parts = plain.split(/[,;]/).map(part => part.trim()).filter(Boolean);
  if (!parts.length) return { kind: 'empty' };
  const ranges: number[][] = [];
  for (const part of parts) {
    const match = /^(\d*)\s*(?:([-–])\s*(\d*))?$/.exec(part);
    if (!match || (!match[1] && !match[2])) return { kind: 'text', text: part };
    const first = match[1] ? Number(match[1]) : 1;
    const last = match[2] ? match[3] ? Number(match[3]) : pageCount : first;
    for (const page of [first, last]) if (page < 1 || page > pageCount) return { kind: 'page', page };
    const step = first <= last ? 1 : -1;
    ranges.push(Array.from({ length: Math.abs(last - first) + 1 }, (_, index) => first - 1 + index * step));
  }
  return ranges;
}

export function everyPages(pageCount: number, size: number): number[][] {
  return Array.from({ length: Math.ceil(pageCount / size) }, (_, part) =>
    Array.from({ length: Math.min(size, pageCount - part * size) }, (_, index) => part * size + index));
}
