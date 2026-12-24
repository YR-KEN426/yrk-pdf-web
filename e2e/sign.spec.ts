import { expect, test, type Page } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import th from '../src/i18n/th.json' with { type: 'json' };
import { bytes, cells, choose, pdf, read, save, tool, watchPage } from './helpers';

const problems = watchPage();

/** How many blue pixels a page shows. */
const count = (page: Page, index: number) => cells(page).nth(index).locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  let found = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at + 2]! > data[at]! + 60) found++;
  return found;
});

async function draw(page: Page): Promise<void> {
  const box = (await page.locator('#signature-pad').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.6);
  await page.mouse.down();
  for (const [x, y] of [[0.3, 0.2], [0.4, 0.7], [0.55, 0.3], [0.7, 0.6]] as const) await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 4 });
  await page.mouse.up();
}

test('draws a signature, puts it on pages and saves it as lines', async ({ page }) => {
  await page.locator('[data-choose-file="signature"]').click();
  await choose(page, await pdf('A', 2));
  const dialog = page.locator('#signature-dialog');
  await expect(dialog).toBeVisible();
  const confirm = dialog.locator('[type="submit"]');
  await expect(confirm).toBeDisabled();
  await draw(page);
  await expect(confirm).toBeEnabled();
  await dialog.locator('#signature-undo').click();
  await expect(confirm).toBeDisabled();
  await draw(page);
  await dialog.locator('label.swatch').nth(1).click();
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#place-dialog .placed')).toHaveAttribute('aria-label', th.signature);
  await page.locator('#place-confirm').click();
  // The edges of black letters can have some blue too.
  const plain = await count(page, 1);
  await expect.poll(() => count(page, 0)).toBeGreaterThan(plain + 15);
  const saved = await bytes(await save(page));
  expect(await read(saved)).toBe('A1 A2');
  // Lines stay sharp at any size: there is no picture in the file.
  expect(Buffer.from(saved).includes('/Subtype /Image')).toBe(false);
  // The dialog starts empty the next time.
  await tool(page, th.signatureTool).click();
  await expect(dialog).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#place-dialog')).toBeVisible();
});

test('takes a signature from a photo without its paper', async ({ page }) => {
  const make = (ink: boolean) => page.evaluate(async drawn => {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [900, 600];
    const context = canvas.getContext('2d')!;
    const paper = context.createLinearGradient(0, 0, 900, 600);
    paper.addColorStop(0, '#f4f1ea');
    paper.addColorStop(1, '#a8a49c');
    context.fillStyle = paper;
    context.fillRect(0, 0, 900, 600);
    if (drawn) {
      context.strokeStyle = '#1a2a80';
      context.lineWidth = 9;
      context.beginPath();
      context.moveTo(250, 350);
      context.bezierCurveTo(350, 100, 450, 500, 650, 260);
      context.stroke();
    }
    const blob = await new Promise<Blob>(resolve => { canvas.toBlob(result => resolve(result!), 'image/jpeg', 0.9); });
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, ink).then(data => ({ name: 'sign.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(data) }));
  await choose(page, await pdf('A', 1));
  await tool(page, th.signatureTool).click();
  const dialog = page.locator('#signature-dialog');
  await dialog.getByRole('radio', { name: th.signaturePhoto }).check();
  await dialog.locator('#signature-input').setInputFiles(await make(false));
  await expect(dialog.getByRole('alert')).toHaveText(th.signatureNotFound);
  await expect(dialog.locator('[type="submit"]')).toBeDisabled();
  await dialog.locator('#signature-input').setInputFiles(await make(true));
  await expect(dialog.locator('#signature-preview')).toBeVisible();
  const [width, height, corner] = await dialog.locator('#signature-preview').evaluate((canvas: HTMLCanvasElement) =>
    [canvas.width, canvas.height, canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data[3]!]);
  expect(width).toBeGreaterThan(380);
  expect(width).toBeLessThan(430);
  expect(height).toBeLessThan(200);
  expect(corner).toBe(0);
  await dialog.locator('[type="submit"]').click();
  await expect(page.locator('#place-dialog .placed')).toHaveAttribute('aria-label', th.signature);
  const plain = await count(page, 0);
  await page.locator('#place-confirm').click();
  await expect.poll(() => count(page, 0)).toBeGreaterThan(plain + 15);
  const task = getDocument({ data: await bytes(await save(page)), verbosity: 0 });
  expect((await task.promise).numPages).toBe(1);
  await task.destroy();
});

test('writes a typed name as a signature, also after a failed download', async ({ page }) => {
  let blocked = true;
  await page.route('**/Charm-*.ttf', route => blocked ? route.fulfill({ status: 503 }) : route.fallback());
  await choose(page, await pdf('A', 1));
  await tool(page, th.signatureTool).click();
  const dialog = page.locator('#signature-dialog');
  await dialog.getByRole('radio', { name: th.signatureType }).check();
  await expect(dialog.getByRole('alert')).toHaveText(th.connectionTitle);
  await page.evaluate(() => { dispatchEvent(new Event('resize')); });
  await expect(dialog.getByRole('alert')).toHaveText(th.connectionTitle);
  problems.length = 0; // The browser reports the failed download.
  blocked = false;
  const [name, confirm] = [dialog.getByLabel(th.signatureName), dialog.locator('[type="submit"]')];
  await name.fill('สม漢');
  await expect(dialog.getByRole('alert')).toContainText('漢');
  await expect(confirm).toBeDisabled();
  await name.fill('ปิ่น ตัวอย่าง');
  await expect(dialog.locator('#signature-typed')).toBeVisible();
  await expect(dialog.getByRole('alert')).toBeEmpty();
  await dialog.locator('label.swatch').nth(1).click();
  await name.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#place-dialog .placed')).toHaveAttribute('aria-label', th.signature);
  const plain = await count(page, 0);
  await page.locator('#place-confirm').click();
  await expect.poll(() => count(page, 0)).toBeGreaterThan(plain + 15);
  const saved = await bytes(await save(page));
  expect(await read(saved)).toBe('A1');
  expect(Buffer.from(saved).includes('/Subtype /Image')).toBe(false);
  // The name does not stay in the dialog.
  await tool(page, th.signatureTool).click();
  await expect(name).toHaveValue('');
  await expect(confirm).toBeDisabled();
});

test('writes an amount in words', async ({ page }) => {
  await page.locator('[data-choose-file="amount"]').click();
  await choose(page, await pdf('A', 1));
  const dialog = page.locator('#amount-dialog');
  await dialog.locator('#amount-input').fill('1,2x');
  await expect(dialog.getByRole('alert')).toHaveText(th.amountWrong);
  await expect(dialog.locator('[type="submit"]')).toBeDisabled();
  await dialog.locator('#amount-input').fill('๑,๒๕๐.๕๐');
  await expect(dialog.locator('#amount-thai')).toHaveText('หนึ่งพันสองร้อยห้าสิบบาทห้าสิบสตางค์');
  await expect(dialog.locator('#amount-english')).toHaveText('One Thousand Two Hundred Fifty Baht and Fifty Satang');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.locator('#text-input')).toHaveValue('หนึ่งพันสองร้อยห้าสิบบาทห้าสิบสตางค์');
  // An amount the user typed is replaced by its words.
  await page.locator('#text-input').fill('21');
  await page.locator('#place-amount').click();
  await expect(dialog.locator('#amount-input')).toHaveValue('21');
  await dialog.locator('[value="en"]').check();
  await dialog.locator('[type="submit"]').click();
  await expect(page.locator('#text-input')).toHaveValue('Twenty-One Baht Only');
  await expect(page.locator('.placed')).toHaveCount(1);
  await page.locator('#place-confirm').click();
  expect(await read(await bytes(await save(page)))).toBe('A1Twenty-One Baht Only');
});
