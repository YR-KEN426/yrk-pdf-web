import { expect, test } from 'vitest';
import { amountInEnglish, amountInThai, parseAmount } from '../src/thai/amount-in-words';

// The cases of AmountInWordsTests in the Windows program, and a few more.
test.each([
  ['10000', 'หนึ่งหมื่นบาทถ้วน'], ['0', 'ศูนย์บาทถ้วน'], ['1', 'หนึ่งบาทถ้วน'], ['11', 'สิบเอ็ดบาทถ้วน'], ['21', 'ยี่สิบเอ็ดบาทถ้วน'],
  ['101', 'หนึ่งร้อยเอ็ดบาทถ้วน'], ['120', 'หนึ่งร้อยยี่สิบบาทถ้วน'], ['1234.50', 'หนึ่งพันสองร้อยสามสิบสี่บาทห้าสิบสตางค์'],
  ['230,585.00', 'สองแสนสามหมื่นห้าร้อยแปดสิบห้าบาทถ้วน'], ['1000000', 'หนึ่งล้านบาทถ้วน'], ['1000001', 'หนึ่งล้านเอ็ดบาทถ้วน'],
  ['21000000', 'ยี่สิบเอ็ดล้านบาทถ้วน'], ['0.25', 'ยี่สิบห้าสตางค์'], ['0.01', 'หนึ่งสตางค์'], ['฿๑๒๕ บาท', 'หนึ่งร้อยยี่สิบห้าบาทถ้วน'],
  ['-50', 'ลบห้าสิบบาทถ้วน'], ['1.005', 'หนึ่งบาทหนึ่งสตางค์'], ['0.995', 'หนึ่งบาทถ้วน'], ['2000000000000', 'สองล้านล้านบาทถ้วน'],
])('writes %s in Thai', (typed, words) => expect(amountInThai(parseAmount(typed)!)).toBe(words));

test.each([
  ['10000', 'Ten Thousand Baht Only'], ['1234.50', 'One Thousand Two Hundred Thirty-Four Baht and Fifty Satang'],
  ['2000015', 'Two Million Fifteen Baht Only'], ['0.75', 'Seventy-Five Satang'], ['0', 'Zero Baht Only'], ['-0.004', 'Zero Baht Only'],
  ['999999999999999.99', 'Nine Hundred Ninety-Nine Trillion Nine Hundred Ninety-Nine Billion Nine Hundred Ninety-Nine Million Nine Hundred Ninety-Nine Thousand Nine Hundred Ninety-Nine Baht and Ninety-Nine Satang'],
])('writes %s in English', (typed, words) => expect(amountInEnglish(parseAmount(typed)!)).toBe(words));

test.each(['1,2 34', '1,2฿34', '1, 234', '1250,50', '1,25', '1,2345', '12,34,567', ',5', '1,250,5', '1.250,50', '', ' ', 'abc', '12 34x', '.', '-', '1.2.3', '1e5', '1000000000000000', '999999999999999.995'])('does not read "%s"', typed => {
  expect(parseAmount(typed)).toBeUndefined();
});

test('reads commas between thousands', () => {
  expect(['1,250', '1,250.5', '12,345,678', '฿ 1,250.50 บาท', '-1,000'].map(parseAmount)).toEqual([125000n, 125050n, 1234567800n, 125050n, -100000n]);
});
