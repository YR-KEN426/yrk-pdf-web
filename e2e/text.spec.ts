import { PDFDocument } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import th from '../src/i18n/th.json' with { type: 'json' };
import { bytes, cells, choose, pdf, read, save, tool, watchPage } from './helpers';

const problems = watchPage();

/** The text of each page, with where it is on the page as shown. */
async function words(data: Uint8Array) {
  const task = getDocument({ data: data.slice(), verbosity: 0 });
  const document = await task.promise;
  const pages = [];
  for (let index = 1; index <= document.numPages; index++) {
    const page = await document.getPage(index);
    const viewport = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    pages.push(items.flatMap(item => {
      if (!('str' in item) || !item.str.trim()) return [];
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]) as [number, number];
      return [{ text: item.str, x: x / viewport.width, y: y / viewport.height, size: Math.hypot(item.transform[0], item.transform[1]) }];
    }));
  }
  await task.destroy();
  return pages;
}
/** Dark pixels in a part of the drawing of a page. */
const ink = (page: Page, index: number, top: number, bottom: number) => cells(page).nth(index).locator('canvas').evaluate((canvas: HTMLCanvasElement, [from, to]) => {
  const start = Math.round(canvas.height * from!);
  const { data } = canvas.getContext('2d')!.getImageData(0, start, canvas.width, Math.max(1, Math.round(canvas.height * to!) - start));
  let count = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at]! < 200) count++;
  return count;
}, [top, bottom]);

test('adds Thai text, moves and changes it, and saves it as real text', async ({ page }) => {
  await choose(page, await pdf('A', 2));
  await page.locator('#select-all').click();
  await tool(page, th.addText).click();
  const dialog = page.locator('#place-dialog');
  const input = dialog.locator('#text-input');
  await expect(input).toBeFocused();
  await page.keyboard.type('ที่อยู่ น้ำปั่น\nบรรทัดสอง');
  const box = dialog.locator('.placed.text');
  await expect(box).toHaveAttribute('aria-label', 'ที่อยู่ น้ำปั่น\nบรรทัดสอง');
  await dialog.locator('#text-size').fill('24');
  await dialog.locator('#text-bold').check();
  await dialog.locator('label.swatch').nth(2).click();
  const wide = (await box.boundingBox())!;
  await dialog.locator('#text-width').focus();
  for (let count = 0; count < 10; count++) await page.keyboard.press('ArrowRight');
  const wider = (await box.boundingBox())!;
  expect(wider.width).toBeGreaterThan(wide.width * 1.1);
  expect(wider.x).toBeCloseTo(wide.x, 0);
  // Higher with the keyboard, above the text of the page.
  await box.focus();
  for (let count = 0; count < 20; count++) await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await dialog.locator('#place-confirm').click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => ink(page, 0, 0, 0.35)).toBeGreaterThan(20);
  await expect.poll(() => ink(page, 1, 0, 0.35)).toBeGreaterThan(20);

  // It can be changed again, on one page.
  await page.locator('#clear-selection').click();
  await cells(page).nth(1).click();
  await tool(page, th.placeContent).click();
  await dialog.locator('.placed.text').focus();
  await expect(input).toHaveValue('ที่อยู่ น้ำปั่น\nบรรทัดสอง');
  await expect(dialog.locator('#text-size')).toHaveValue('24');
  await input.fill('แก้แล้ว');
  await dialog.locator('#place-confirm').click();
  await expect(dialog).toBeHidden();
  const [first, second] = await words(await bytes(await save(page)));
  expect(first!.map(item => item.text)).toEqual(['A1', 'ที่อยู่ น้ำปั่น', 'บรรทัดสอง']);
  expect(first![1]!.size).toBeCloseTo(24, 1);
  expect(second!.map(item => item.text)).toEqual(['A2', 'แก้แล้ว']);
});

test('an empty text changes nothing, and letters without a shape are named', async ({ page }) => {
  await choose(page, await pdf('A', 1));
  await tool(page, th.addText).click();
  const dialog = page.locator('#place-dialog');
  await expect(dialog.locator('#text-input')).toBeFocused();
  await dialog.locator('#place-confirm').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#unsaved')).toBeHidden();
  await tool(page, th.addText).click();
  await dialog.locator('#text-input').fill('ก漢');
  await expect(dialog.locator('#place-alert')).toContainText('漢');
  await dialog.locator('#text-input').fill('ก');
  await expect(dialog.locator('#place-alert')).toBeEmpty();
  const ask = page.locator('#ask-dialog');
  await page.keyboard.press('Escape');
  await expect(ask).toContainText(th.discardEditTitle);
  await page.locator('#ask-cancel').click();
  await expect(dialog.locator('#text-input')).toHaveValue('ก');
  await dialog.locator('#place-cancel').click();
  await page.locator('#ask-confirm').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#unsaved')).toBeHidden();
});

test('numbers the pages, and the numbers follow when pages move', async ({ page }) => {
  await choose(page, await pdf('A', 3));
  await tool(page, th.edgesShort).click();
  const dialog = page.locator('#edges-dialog');
  await expect(dialog.locator('[name="pages"]')).toHaveValue('1-3');
  await dialog.locator('[data-preset]').selectOption('หน้า {page} จาก {pages}');
  await expect(dialog.locator('[name="footerCenter"]')).toHaveValue('หน้า {page} จาก {pages}');
  await dialog.locator('[name="headerRight"]').fill('{file}');
  await dialog.locator('[name="pages"]').fill('9');
  await expect(dialog.getByRole('alert')).not.toBeEmpty();
  await expect(dialog.locator('[type="submit"]')).toBeDisabled();
  await dialog.locator('[name="pages"]').fill('๒-');
  await dialog.locator('[type="submit"]').click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => ink(page, 1, 0.85, 1)).toBeGreaterThan(5);
  expect(await ink(page, 0, 0.85, 1)).toBe(0);
  await cells(page).nth(2).click();
  await tool(page, th.moveEarlier).click();
  await tool(page, th.rotateRight).click();
  const pages = await words(await bytes(await save(page)));
  expect(pages.map(items => items.map(item => item.text).join('|'))).toEqual(['A1', 'A3|A|หน้า 2 จาก 3', 'A2|A|หน้า 3 จาก 3']);
  for (const items of pages.slice(1)) {
    expect(items[2]!.y).toBeGreaterThan(0.85);
    expect(items[1]!.y).toBeLessThan(0.2);
  }
  // Off again, on one page.
  await tool(page, th.edgesShort).click();
  await expect(dialog.locator('[name="pages"]')).toHaveValue('2');
  await expect(dialog.locator('[name="headerRight"]')).toHaveValue('{file}');
  await dialog.locator('[data-remove]').click();
  await expect(dialog).toBeHidden();
  expect((await words(await bytes(await save(page)))).map(items => items.length)).toEqual([1, 1, 3]);
});

test('puts a watermark on every page, also in pictures and on sheets', async ({ page }) => {
  await page.locator('[data-choose-file="watermark"]').click();
  await choose(page, await pdf('A', 2));
  const dialog = page.locator('#watermark-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[type="submit"]')).toBeDisabled();
  await dialog.locator('[name="text"]').fill('สำเนา ใช้ภายใน');
  await dialog.locator('[name="angle"]').selectOption('0');
  await dialog.locator('[name="opacity"]').fill('100');
  await expect.poll(() => dialog.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, canvas.height * 0.3, canvas.width, canvas.height * 0.4);
    return data.some((value, at) => at % 4 === 0 && value > 120 && value < 136);
  })).toBe(true);
  await dialog.locator('[type="submit"]').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#unsaved')).toBeVisible();
  const [first, second] = await words(await bytes(await save(page)));
  for (const items of [first!, second!]) expect(items.slice(1).map(item => item.text).join(' ')).toBe('สำเนา ใช้ภายใน');
  await tool(page, th.makeSheets).click();
  const download = page.waitForEvent('download');
  await page.locator('#sheets-dialog [type="submit"]').click();
  const [sheet] = await words(await bytes(await download));
  expect(sheet!.map(item => item.text).join(' ').match(/สำเนา/g)).toHaveLength(2);
  await tool(page, th.undo).click();
  const plain = await PDFDocument.load(await bytes(await save(page)));
  expect(plain.getPageCount()).toBe(2);
});

test('says so when the fonts cannot be loaded, and works once they can', async ({ page }) => {
  await choose(page, await pdf('A', 1));
  await expect(cells(page)).toHaveCount(1);
  let blocked = true;
  await page.route('**/Sarabun-*.ttf', route => blocked ? route.fulfill({ status: 503 }) : route.fallback());
  await tool(page, th.addText).click();
  await expect(page.locator('#place-alert')).toHaveText(th.connectionTitle);
  blocked = false;
  await page.locator('#place-text').click();
  await expect(page.locator('#text-input')).toBeFocused();
  problems.splice(0, problems.length, ...problems.filter(problem => !problem.includes('503'))); // The browser logs the failed requests.
});

test('asks before a change to something already on the page is dropped', async ({ page }) => {
  await choose(page, await pdf('A', 1));
  const dialog = page.locator('#place-dialog');
  await tool(page, th.addText).click();
  await dialog.locator('#text-input').fill('เดิม');
  await dialog.locator('#place-confirm').click();
  await expect(dialog).toBeHidden();
  // Only looking at it is no change.
  await tool(page, th.placeContent).click();
  await dialog.locator('.placed').click();
  await dialog.locator('#place-cancel').click();
  await expect(dialog).toBeHidden();
  await tool(page, th.placeContent).click();
  await dialog.locator('.placed').click();
  await dialog.locator('#place-remove').click();
  await dialog.locator('#place-cancel').click();
  await page.locator('#ask-confirm').click();
  await expect(dialog).toBeHidden();
  expect(await read(await bytes(await save(page)))).toBe('A1เดิม');
});
