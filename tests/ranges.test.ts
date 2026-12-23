import { expect, test } from 'vitest';
import { everyPages, parseRanges } from '../src/pdf/ranges';

test('reads page ranges with the rules of the Windows program', () => {
  expect(parseRanges('1-3, 5; 8-', 9)).toEqual([[0, 1, 2], [4], [7, 8]]);
  expect(parseRanges('-3,5–4', 9)).toEqual([[0, 1, 2], [4, 3]]);
  expect(parseRanges('๑-๒ , ,๙', 9)).toEqual([[0, 1], [8]]);
  expect(parseRanges('-', 2)).toEqual([[0, 1]]);
});

test('says what is wrong with a range', () => {
  expect(parseRanges(' , ', 9)).toEqual({ kind: 'empty' });
  for (const text of ['a', '1-2-3', '1.5', '1 2']) expect(parseRanges(`1,${text}`, 9)).toEqual({ kind: 'text', text });
  expect(parseRanges('2-10', 9)).toEqual({ kind: 'page', page: 10 });
  expect(parseRanges('0', 9)).toEqual({ kind: 'page', page: 0 });
  expect(parseRanges('1-99999999999999999999', 9)).toMatchObject({ kind: 'page' });
});

test('splits into parts of a fixed size', () => {
  expect(everyPages(5, 2)).toEqual([[0, 1], [2, 3], [4]]);
  expect(everyPages(2, 5)).toEqual([[0, 1]]);
});
