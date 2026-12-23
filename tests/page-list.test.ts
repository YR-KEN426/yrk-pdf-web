import { expect, test } from 'vitest';
import type { OpenedPdf } from '../src/pdf/open';
import { History, insert, move, pagesOf, rotate, type Pages } from '../src/ui/page-list';

const file = (numPages: number) => ({ document: { numPages } }) as OpenedPdf;
const list = (count: number) => {
  const pages = pagesOf(file(count));
  return { pages, ids: (...positions: number[]) => new Set(positions.map(position => pages[position - 1]!.id)) };
};
const order = (pages: Pages) => pages.map(page => page.index + 1).join('');

test('moves a group one place and stops at the ends', () => {
  const { pages, ids } = list(6);
  expect(order(move(pages, ids(2, 3, 5), -1))).toBe('231546');
  expect(order(move(pages, ids(1, 2, 4), -1))).toBe('124356');
  expect(order(move(pages, ids(2, 4), 1))).toBe('132546');
  expect(order(move(pages, ids(5, 6), 1))).toBe('123456');
  expect(order(move(pages, ids(3, 6), 1))).toBe('124356');
});

test('turns only the selected pages and keeps the angle between 0 and 270', () => {
  const { pages, ids } = list(2);
  expect(rotate(pages, ids(2), -90).map(page => page.rotation)).toEqual([0, 270]);
  expect(rotate(rotate(pages, ids(2), -90), ids(1, 2), 90).map(page => page.rotation)).toEqual([90, 0]);
});

test('inserts after the last selected page, or at the end', () => {
  const { pages, ids } = list(3);
  const added = pagesOf(file(1));
  expect(insert(pages, ids(1, 2), added).indexOf(added[0]!)).toBe(2);
  expect(insert(pages, new Set(), added).indexOf(added[0]!)).toBe(3);
});

test('undoes and redoes, and knows what was saved', () => {
  const { pages, ids } = list(3);
  const history = new History(pages, true);
  expect(history.changed).toBe(false);
  const turned = rotate(pages, ids(1), 90);
  history.set(turned);
  expect([history.changed, history.canUndo, history.canRedo]).toEqual([true, true, false]);
  history.undo();
  expect([history.current, history.changed, history.canRedo]).toEqual([pages, false, true]);
  history.redo();
  history.markSaved(turned);
  expect(history.changed).toBe(false);
  history.undo();
  expect(history.changed).toBe(true); // The user's file has the page turned.
  history.set(turned.slice(1));
  expect(history.canRedo).toBe(false);
  expect(new History(pages, false).changed).toBe(true);
});

test('knows which files can still come back', () => {
  const [one, two] = [pagesOf(file(1)), pagesOf(file(1))];
  const history = new History(one, true);
  history.set([...one, ...two]);
  expect(history.sources().size).toBe(2);
  history.undo();
  expect(history.sources().size).toBe(2); // Redo brings the second one back.
  history.set(rotate(one, new Set([one[0]!.id]), 90));
  expect(history.sources().size).toBe(1);
});
