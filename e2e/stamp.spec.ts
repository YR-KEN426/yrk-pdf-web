import { PDFDocument } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import th from '../src/i18n/th.json' with { type: 'json' };
import { bytes, cells, choose, pdf, read, save, tool, watchPage } from './helpers';

watchPage();

const dialog = (page: Page) => page.locator('#stamp-dialog');
const preview = (page: Page) => dialog(page).locator('.marks-preview canvas');

test('stamps every page with words that can be found', async ({ page }) => {
  await page.locator('[data-choose-file="stamp"]').click();
  await choose(page, await pdf('A', 3));
  await expect(dialog(page)).toBeVisible();
  await expect(preview(page)).toHaveAttribute('aria-label', /^อนุมัติ, \d+ .+ 25\d\d$/);
  await expect(dialog(page).locator('#stamp-presets label')).toHaveCount(10);
  // Every ready-made stamp shows on its button.
  await expect.poll(() => dialog(page).locator('#stamp-presets canvas').evaluateAll(all => all.every(canvas => (canvas as HTMLCanvasElement).style.width))).toBe(true);
  await dialog(page).getByRole('radio', { name: 'จ่ายแล้ว' }).check();
  await dialog(page).locator('[name="date-style"]').selectOption('thaiNumeric');
  await dialog(page).locator('[name="stamp-date"]').fill('2026-10-09');
  await dialog(page).locator('[name="stamp-details"]').fill('บริษัท ตัวอย่าง จำกัด');
  await expect(preview(page)).toHaveAttribute('aria-label', 'จ่ายแล้ว, บริษัท ตัวอย่าง จำกัด, 09/10/2569');
  await dialog(page).locator('[name="every-page"]').check();
  await dialog(page).locator('[type="submit"]').click();
  await expect(page.locator('.placed')).toHaveAttribute('aria-label', 'จ่ายแล้ว');
  await expect(page.locator('#place-others')).toHaveText(th.stampEveryPageNote.replace('{n}', '3'));
  await page.locator('#place-confirm').click();
  const stamp = 'จ่ายแล้วบริษัท ตัวอย่าง จำกัด09/10/2569';
  expect(await read(await bytes(await save(page)))).toBe(`A1${stamp} A2${stamp} A3${stamp}`);
  // One step back takes it off every page.
  await tool(page, th.undo).click();
  expect(await read(await bytes(await save(page)))).toBe('A1 A2 A3');
});

test('makes a certified copy with a purpose and a signature', async ({ page }) => {
  await choose(page, await pdf('A', 2));
  await cells(page).nth(1).click();
  await tool(page, th.stampTool).click();
  await dialog(page).getByRole('radio', { name: 'สำเนาถูกต้อง' }).check();
  await expect(dialog(page).locator('[name="stamp-shape"]')).toBeHidden();
  await dialog(page).locator('[name="purpose"]').fill('สมัครงาน ABC');
  await dialog(page).locator('[name="stamp-date"]').fill('2026-12-24');
  await expect(preview(page)).toHaveAttribute('aria-label', 'สำเนาถูกต้อง, ใช้สำหรับสมัครงาน ABC เท่านั้น, วันที่ 24 ธันวาคม 2569');
  const height = () => preview(page).evaluate((canvas: HTMLCanvasElement) => canvas.height / canvas.width);
  const before = await height();
  await dialog(page).locator('#stamp-sign').click();
  const pad = (await page.locator('#signature-pad').boundingBox())!;
  await page.mouse.move(pad.x + 60, pad.y + 60);
  await page.mouse.down();
  await page.mouse.move(pad.x + 160, pad.y + 90, { steps: 5 });
  await page.mouse.up();
  await page.locator('#signature-dialog [type="submit"]').click();
  await expect.poll(height).toBeGreaterThan(before);
  await dialog(page).locator('[type="submit"]').click();
  await page.locator('#place-confirm').click();
  expect(await read(await bytes(await save(page)))).toBe('A1 A2สำเนาถูกต้องใช้สำหรับสมัครงาน ABC เท่านั้นวันที่ 24 ธันวาคม 2569');
});

test('changes language, words and color', async ({ page }) => {
  await choose(page, await pdf('A', 1));
  await tool(page, th.stampTool).click();
  await expect(dialog(page).locator('[name="every-page"]')).toBeHidden();
  await dialog(page).getByRole('radio', { name: th.bothLanguages }).check();
  await expect(preview(page)).toHaveAttribute('aria-label', /^อนุมัติ, APPROVED, /);
  await dialog(page).getByRole('radio', { name: th.englishWords }).check();
  await expect(preview(page)).toHaveAttribute('aria-label', /^APPROVED, \d+ [A-Z][a-z]{2} 20\d\d$/);
  await dialog(page).locator('[name="stamp-text"]').fill('');
  await dialog(page).locator('[name="date-style"]').selectOption('none');
  await expect(dialog(page).locator('[type="submit"]')).toBeDisabled();
  await dialog(page).locator('[name="stamp-text"]').fill('DONE');
  await dialog(page).locator('[type="submit"]').click();
  const stamp = page.locator('.placed canvas');
  const blue = () => stamp.evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at + 3]! > 200 && data[at + 2]! > data[at]! + 60) count++;
    return count;
  });
  expect(await blue()).toBe(0);
  await page.locator('#place-dialog label.swatch').nth(1).click();
  expect(await blue()).toBeGreaterThan(50);
  await page.locator('#place-confirm').click();
  expect(await read(await bytes(await save(page)))).toBe('A1DONE');
});

test('does not move the choices when the fonts arrive late', async ({ page }) => {
  let release = (): void => {};
  const ready = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/Sarabun-*.ttf', async route => { await ready; await route.fallback(); });
  await choose(page, await pdf('A', 1));
  await tool(page, th.stampTool).click();
  const places = () => dialog(page).locator('.segments label, #stamp-presets label').evaluateAll(all => all.map(label => {
    const { top, height } = label.getBoundingClientRect();
    return [Math.round(top), Math.round(height)];
  }));
  await expect(dialog(page).locator('#stamp-presets label')).toHaveCount(10);
  await expect(dialog(page)).toBeVisible();
  const before = await places();
  await expect(preview(page)).not.toHaveAttribute('aria-label');
  release();
  await expect(preview(page)).toHaveAttribute('aria-label', /^อนุมัติ/);
  expect(await places()).toEqual(before);
});

test('keeps the page and the fields in place while text tools and previews appear', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await choose(page, await pdf('A', 1));
  let release = (): void => {};
  let ready = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/Sarabun-*.ttf', async route => { await ready; await route.fallback(); });
  const top = async (selector: string) => Math.round((await page.locator(selector).boundingBox())!.y);
  await tool(page, th.watermark).click();
  await page.locator('dialog[open] textarea').fill('DRAFT');
  const fields = await top('dialog[open] .marks-fields');
  release();
  await expect(page.locator('dialog[open] .marks-preview canvas')).not.toHaveJSProperty('width', 300);
  await expect(page.locator('dialog[open] [type="submit"]')).toBeEnabled();
  expect(await top('dialog[open] .marks-fields')).toBe(fields);
  await page.keyboard.press('Escape');
  ready = Promise.resolve();
  await tool(page, th.addText).click();
  await page.locator('#text-input').fill('A');
  const area = await top('#place-area');
  await page.locator('[data-symbol="check"]').click();
  expect(await top('#place-area')).toBe(area);
  await expect(page.locator('#text-tools')).toHaveJSProperty('inert', true);
});

test('keeps a stamp whole on a page as small as a label', async ({ page }) => {
  const document = await PDFDocument.create();
  for (const size of [[595, 842], [100, 60], [60, 200]] as [number, number][]) document.addPage(size);
  await choose(page, { name: 'mixed.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
  await tool(page, th.stampTool).click();
  await dialog(page).locator('[name="every-page"]').check();
  await dialog(page).locator('[type="submit"]').click();
  await page.locator('#place-confirm').click();
  await expect(page.locator('#place-dialog')).toBeHidden();
  for (const number of [1, 2]) {
    await cells(page).nth(number).click();
    await tool(page, th.placeContent).click();
    const [stage, placed] = [(await page.locator('#place-stage').boundingBox())!, (await page.locator('.placed').boundingBox())!];
    expect(placed.x).toBeGreaterThanOrEqual(stage.x - 1);
    expect(placed.y).toBeGreaterThanOrEqual(stage.y - 1);
    expect(placed.x + placed.width).toBeLessThanOrEqual(stage.x + stage.width + 1);
    expect(placed.y + placed.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
    await page.locator('#place-cancel').click();
    await cells(page).nth(number).click();
  }
});
