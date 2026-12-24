/** Amounts of money in words, the same as YRK PDF for Windows writes them. Amounts are in satang, so nothing gets rounded on the way. */

const thaiDigits = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const thaiPlaces = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
const ones = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const scales = ['', ' Thousand', ' Million', ' Billion', ' Trillion'];

/**
 * Reads an amount typed by hand: "10,000", "1234.50", "฿500", "๑๒๓ บาท". More than two decimals are rounded.
 * A comma has to stand between thousands. "1250,50" may be meant as 1250.50, and must not turn into 125,050.
 */
export function parseAmount(text: string): bigint | undefined {
  if (/,/.test(text) && /[\d๐-๙][\s฿]+[,\d๐-๙]|,[\s฿]/.test(text)) return undefined;
  const number = text.replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - 0x0e50)).replace(/[\s฿]/g, '').replace(/(บาท|THB|baht)$/i, '');
  const match = /^([+-]?)(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?$/.exec(number);
  if (!match || !(match[2] || match[3])) return undefined;
  const [, sign, grouped = '', part = ''] = match;
  const whole = grouped.replaceAll(',', '');
  const amount = BigInt(whole + part.slice(0, 2).padEnd(2, '0')) + (Number(part[2] ?? 0) >= 5 ? 1n : 0n);
  if (amount >= 10n ** 17n) return undefined; // The words end at trillions.
  return sign === '-' ? -amount : amount;
}

function split(amount: bigint): { negative: boolean; baht: number; satang: number } {
  const size = amount < 0n ? -amount : amount;
  return { negative: amount < 0n, baht: Number(size / 100n), satang: Number(size % 100n) };
}

/** Thai reads numbers in groups of six digits, each followed by ล้าน. */
function thaiNumber(value: number, higher = false): string {
  if (value >= 1_000_000) return `${thaiNumber(Math.floor(value / 1_000_000))}ล้าน${thaiNumber(value % 1_000_000, true)}`;
  const digits = [...String(value)].map(Number);
  return digits.map((digit, index) => {
    const place = digits.length - 1 - index;
    if (!digit) return '';
    if (place === 1 && digit <= 2) return digit === 1 ? 'สิบ' : 'ยี่สิบ';
    // A one after any higher digit is เอ็ด: สิบเอ็ด, หนึ่งร้อยเอ็ด, หนึ่งล้านเอ็ด.
    if (!place && digit === 1 && (higher || value >= 10)) return 'เอ็ด';
    return thaiDigits[digit]! + thaiPlaces[place]!;
  }).join('');
}

/** "หนึ่งพันสองร้อยสามสิบสี่บาทห้าสิบสตางค์". Whole baht end in "ถ้วน". */
export function amountInThai(amount: bigint): string {
  const { negative, baht, satang } = split(amount);
  if (!baht && !satang) return 'ศูนย์บาทถ้วน';
  return `${negative ? 'ลบ' : ''}${baht ? `${thaiNumber(baht)}บาท` : ''}${satang ? `${thaiNumber(satang)}สตางค์` : 'ถ้วน'}`;
}

function englishNumber(value: number): string {
  if (!value) return ones[0]!;
  const groups: string[] = [];
  for (let scale = 0; value; scale++, value = Math.floor(value / 1000)) {
    const group = value % 1000;
    if (!group) continue;
    const rest = group % 100;
    const words = group >= 100 ? [`${ones[Math.floor(group / 100)]} Hundred`] : [];
    if (rest >= 20) words.push(tens[Math.floor(rest / 10)]! + (rest % 10 ? `-${ones[rest % 10]}` : ''));
    else if (rest) words.push(ones[rest]!);
    groups.unshift(words.join(' ') + scales[scale]);
  }
  return groups.join(' ');
}

/** "One Thousand Two Hundred Thirty-Four Baht and Fifty Satang". Whole baht end in "Only". */
export function amountInEnglish(amount: bigint): string {
  const { negative, baht, satang } = split(amount);
  const sign = negative ? 'Minus ' : '';
  if (!satang) return `${sign}${englishNumber(baht)} Baht Only`;
  return `${sign}${baht ? `${englishNumber(baht)} Baht and ` : ''}${englishNumber(satang)} Satang`;
}
