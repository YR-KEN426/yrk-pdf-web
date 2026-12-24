import { PDFDocument, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import th from '../src/i18n/th.json' with { type: 'json' };
import { bytes, cells, choose, pdf, read, save, tool, watchPage, type TestFile } from './helpers';

watchPage();

const dialog = (page: Page) => page.locator('#edit-dialog');
const line = (page: Page, text: string) => dialog(page).getByRole('button', { name: text, exact: true });

async function quotation(change?: (document: PDFDocument) => void): Promise<TestFile> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (const tag of ['One', 'Two']) {
    const page = document.addPage([400, 500]);
    page.drawText(`Quotation ${tag}`, { x: 40, y: 440, size: 24, font });
    page.drawText('Test Person', { x: 40, y: 380, size: 14, font });
    page.drawText('1,250.00', { x: 300, y: 320, size: 14, font });
  }
  change?.(document);
  return { name: 'Q.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) };
}

test('changes lines, shows them on the page, and saves without the old words', async ({ page }) => {
  await choose(page, await quotation());
  await cells(page).nth(1).click();
  await tool(page, th.editText).click();
  await expect(dialog(page).locator('#edit-title')).toHaveText(th.editTitle.replace('{n}', '2'));
  await expect(dialog(page).locator('#edit-status')).toHaveText(th.editChoose);
  // In a tab of its own, so the work stays.
  await expect(dialog(page).getByRole('link', { name: th.editFontLicense })).toHaveAttribute('target', '_blank');
  const place = (await line(page, 'Quotation Two').boundingBox())!;
  await line(page, 'Test Person').click();
  const input = dialog(page).locator('#edit-input');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('Test Person');
  await input.fill('คุณสมมติ น้ำใจ');
  expect((await line(page, 'Quotation Two').boundingBox())!.y).toBeCloseTo(place.y, 0);
  await line(page, '1,250.00').click();
  await expect(dialog(page).locator('#edit-align')).toHaveValue('right');
  await input.fill('99,000.00');
  await input.press('Enter');
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('#file-name')).toHaveText('Q.pdf');
  await expect(page.locator('#unsaved')).toBeAttached();
  const data = await bytes(await save(page));
  const text = await read(data);
  expect(text).toBe('Quotation OneTest Person1,250.00 Quotation Twoคุณสมมติ น้ำใจ99,000.00');
  // One step back brings the old text again.
  await tool(page, th.undo).click();
  expect(await read(await bytes(await save(page)))).toContain('Quotation TwoTest Person1,250.00');
});

test('changes a line again, on a turned page with a stamp of its own', async ({ page }) => {
  await choose(page, await quotation());
  await cells(page).first().click();
  await tool(page, th.rotateRight).click();
  for (const text of ['ครั้งแรก', 'ครั้งที่สอง']) {
    await tool(page, th.editText).click();
    await line(page, text === 'ครั้งแรก' ? 'Test Person' : 'ครั้งแรก').click();
    await dialog(page).locator('#edit-input').fill(text);
    await dialog(page).locator('#edit-bold').check();
    await dialog(page).locator('#edit-confirm').click();
    await expect(dialog(page)).toBeHidden();
  }
  expect(await read(await bytes(await save(page)))).toMatch(/^Quotation One1,250.00ครั้งที่สอง@90 /);
});

test('says what is wrong, gives the old text back, and changes nothing on cancel', async ({ page }) => {
  await choose(page, await quotation());
  await tool(page, th.editText).click();
  const status = dialog(page).locator('#edit-status');
  const confirm = dialog(page).locator('#edit-confirm');
  await line(page, 'Quotation One').click();
  await dialog(page).locator('#edit-input').fill('long '.repeat(20));
  await expect(status).toHaveText(th.editTooLong);
  await expect(confirm).toBeDisabled();
  // Another line is chosen: the message says which one is too long.
  await line(page, 'Test Person').click();
  await expect(status).toContainText('long long');
  await expect(line(page, 'Quotation One')).toHaveClass(/wrong/);
  await line(page, 'Quotation One').click();
  await expect(status).toHaveText(th.editTooLong);
  await dialog(page).locator('#edit-input').fill('漢');
  await expect(status).toHaveText(th.textMissing.replace('{text}', '漢'));
  await dialog(page).locator('#edit-restore').click();
  await expect(dialog(page).locator('#edit-input')).toHaveValue('Quotation One');
  await expect(confirm).toBeDisabled();
  await dialog(page).locator('#edit-input').fill('');
  await expect(confirm).toBeEnabled();
  // Work is not dropped without a question, however often Escape is pressed.
  const ask = page.locator('#ask-dialog');
  for (let round = 0; round < 2; round++) {
    await page.keyboard.press('Escape');
    await expect(ask).toContainText(th.discardEditTitle);
    await page.keyboard.press('Escape');
    await expect(ask).toBeHidden();
    await expect(dialog(page)).toBeVisible();
    await expect(confirm).toBeEnabled();
  }
  await dialog(page).locator('#edit-cancel').click();
  await page.locator('#ask-confirm').click();
  await expect(dialog(page)).toBeHidden();
  await expect(tool(page, th.undo)).toHaveAttribute('aria-disabled', 'true');
});

test('opens from the home page, and says when a page has no text', async ({ page }) => {
  await page.locator('[data-choose-file="edit"]').click();
  const document = await PDFDocument.create();
  document.addPage([300, 300]);
  await choose(page, { name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
  await expect(dialog(page).locator('#edit-status')).toHaveText(th.editNone);
  await dialog(page).locator('#edit-cancel').click();
  await expect(dialog(page)).toBeHidden();
});

test('warns when a bookmark still has the old words', async ({ page }) => {
  const file = await quotation(document => {
    const { context, catalog } = document;
    const outline = context.nextRef();
    const item = context.register(context.obj({ Title: PDFString.of('Quotation One'), Parent: outline, Dest: [document.getPage(0).ref, 'Fit'] }));
    context.assign(outline, context.obj({ First: item, Last: item, Count: 1 }));
    catalog.set(PDFName.of('Outlines'), outline);
  });
  await choose(page, file);
  for (const button of ['#ask-cancel', '#ask-confirm']) {
    await tool(page, th.editText).click();
    await line(page, 'Quotation One').click();
    await dialog(page).locator('#edit-input').fill('Changed');
    await dialog(page).locator('#edit-confirm').click();
    await expect(page.locator('#ask-dialog')).toContainText(th.editLeft);
    await page.locator(button).click();
    await expect(tool(page, th.undo)).toHaveAttribute('aria-disabled', String(button === '#ask-cancel'));
  }
});

test('works with other files and tools, and on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await choose(page, await quotation(), await pdf('B', 1));
  await page.locator('#order-confirm').click();
  await expect(cells(page)).toHaveCount(3);
  const name = await page.locator('#file-name').textContent();
  await tool(page, th.editText).click();
  // Next to the line, as with a finger.
  const box = (await line(page, 'Test Person').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height + 6);
  await dialog(page).locator('#edit-input').fill('สมมติ');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await dialog(page).locator('#edit-confirm').click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('#file-name')).toHaveText(name!);
  expect(await read(await bytes(await save(page)))).toBe('Quotation One1,250.00สมมติ Quotation TwoTest Person1,250.00 B1');
});

test('waits for the answer when the file gets ready while the question is open', async ({ page }) => {
  let release = (): void => {};
  await page.exposeFunction('held', () => new Promise<void>(resolve => { release = resolve; }));
  await choose(page, await quotation());
  for (const answer of ['#ask-confirm', '#ask-cancel']) {
    await tool(page, th.editText).click();
    await line(page, 'Test Person').click();
    await dialog(page).locator('#edit-input').fill('Changed');
    // The new file is read again before it is used.
    await page.evaluate(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, ...all: unknown[]) {
        Worker.prototype.postMessage = post;
        void (window as unknown as { held(): Promise<void> }).held().then(() => (post as (...all: unknown[]) => void).apply(this, all));
      } as typeof post;
    });
    await dialog(page).locator('#edit-confirm').click();
    await expect(dialog(page).locator('#edit-status')).toHaveText(th.editWorking);
    await dialog(page).locator('#edit-cancel').click();
    await expect(page.locator('#ask-dialog')).toBeVisible();
    release();
    await page.waitForTimeout(1500);
    await expect(page.locator('#ask-dialog')).toBeVisible();
    await page.locator(answer).click();
    await expect(dialog(page)).toBeHidden();
    await expect(tool(page, th.undo)).toHaveAttribute('aria-disabled', String(answer === '#ask-confirm'));
  }
});
