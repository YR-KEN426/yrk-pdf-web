import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { expect, test, type Download, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import th from '../src/i18n/th.json' with { type: 'json' };
import en from '../src/i18n/en.json' with { type: 'json' };

const problems: string[] = [];
test.beforeEach(async ({ page, baseURL }) => {
  problems.length = 0;
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  page.on('pageerror', error => problems.push(error.message));
  page.on('request', request => {
    if (!/^(data|blob):/.test(request.url()) && new URL(request.url()).origin !== baseURL) problems.push(request.url());
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => { console.error(event.effectiveDirective, event.blockedURI); });
  });
  await page.goto('/');
});
test.afterEach(() => { expect(problems).toEqual([]); });

async function pdf(tag: string, count: number): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 1; index <= count; index++) document.addPage([300, 400]).drawText(`${tag}${index}`, { x: 40, y: 180, size: 90, font });
  return { name: `${tag}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) };
}
async function read(bytes: Uint8Array): Promise<string> {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const document = await task.promise;
  const pages: string[] = [];
  for (let index = 1; index <= document.numPages; index++) {
    const page = await document.getPage(index);
    const { items } = await page.getTextContent();
    pages.push(items.map(item => 'str' in item ? item.str : '').join('') + (page.rotate ? `@${page.rotate}` : ''));
  }
  await task.destroy();
  return pages.join(' ');
}
const bytes = async (download: Download) => new Uint8Array(readFileSync(await download.path()));
const cells = (page: Page) => page.locator('.page');
const tool = (page: Page, name: string) => page.locator('.toolbar').getByRole('button', { name, exact: true });
const choose = async (page: Page, ...files: Awaited<ReturnType<typeof pdf>>[]) => page.locator('#file-input').setInputFiles(files);
async function save(page: Page): Promise<Download> {
  const waiting = page.waitForEvent('download');
  await page.locator('#save-file').click();
  return waiting;
}
async function add(page: Page, ...files: Awaited<ReturnType<typeof pdf>>[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await tool(page, th.addFiles).click();
  await (await chooser).setFiles(files);
}

test('turns, moves and deletes pages, undoes it, and saves the result', async ({ page }) => {
  await choose(page, await pdf('A', 5));
  await expect(cells(page)).toHaveCount(5);
  await expect(tool(page, th.deletePages)).toHaveAttribute('aria-disabled', 'true');
  await cells(page).nth(1).click();
  await tool(page, th.rotateRight).click();
  await tool(page, th.moveEarlier).click();
  await expect(page.locator('#unsaved')).toBeVisible();
  await expect(page.locator('.page[aria-pressed="true"] .page-number')).toHaveText('1');
  await cells(page).nth(0).click();
  await cells(page).nth(3).click();
  await tool(page, th.deletePages).click();
  await expect(cells(page)).toHaveCount(4);
  await expect(page.locator('#page-count')).toHaveText('4 หน้า');
  await expect(page.locator('#selection-status')).toHaveText(th.selectHint);

  await page.keyboard.press('Control+z');
  await expect(cells(page)).toHaveCount(5);
  await tool(page, th.redo).press('Enter'); // Safari does not focus a button on a click.
  await expect(cells(page)).toHaveCount(4);
  await expect(tool(page, th.redo)).toBeFocused();
  await expect(tool(page, th.redo)).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('.page.drawn')).toHaveCount(4);

  expect(await read(await bytes(await save(page)))).toBe('A2@90 A1 A3 A5');
  await expect(page.locator('#unsaved')).toBeHidden();
  await tool(page, th.undo).click();
  await expect(page.locator('#unsaved')).toBeVisible();
});

test('keeps only the selected pages, and never removes the last one', async ({ page }) => {
  await choose(page, await pdf('A', 4));
  await cells(page).nth(3).click();
  await cells(page).nth(1).click();
  await tool(page, th.keepPages).click();
  await expect(cells(page)).toHaveCount(2);
  await expect(page.locator('#select-all')).toBeDisabled(); // Both are still selected.
  await expect(tool(page, th.deletePages)).toHaveAttribute('aria-disabled', 'true');
  await tool(page, th.deletePages).dispatchEvent('click');
  await expect(cells(page)).toHaveCount(2);
  const result = await bytes(await save(page));
  expect(await read(result)).toBe('A2 A4');
});

test('draws a turned page in its new shape', async ({ page }) => {
  await choose(page, await pdf('A', 1));
  await expect(page.locator('.page.drawn')).toHaveCount(1);
  const ratio = () => page.locator('.paper').evaluate(paper => paper.clientWidth / paper.clientHeight);
  expect(await ratio()).toBeLessThan(1);
  await cells(page).first().click();
  await tool(page, th.rotateLeft).click();
  await expect.poll(ratio).toBeGreaterThan(1);
  await expect(page.locator('.page.drawn')).toHaveCount(1);
});

test('drags a page to another place without selecting it', async ({ page }) => {
  await choose(page, await pdf('A', 4));
  await expect(page.locator('.page.drawn')).toHaveCount(4);
  const from = (await cells(page).nth(0).boundingBox())!;
  const to = (await cells(page).nth(2).boundingBox())!;
  await page.mouse.move(from.x + 60, from.y + 60);
  await page.mouse.down();
  await page.mouse.move(from.x + 90, from.y + 70, { steps: 4 });
  for (let step = 1; step <= 10; step++) { // At the speed of a hand: pages slide aside on the way.
    await page.mouse.move(from.x + 90 + (to.x + to.width * 0.8 - from.x - 90) * step / 10, to.y + 70);
    await page.waitForTimeout(30);
  }
  await expect(page.locator('.sortable-ghost')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator('.sortable-fallback')).toHaveCount(0);
  await expect(page.locator('.page[aria-pressed="true"]')).toHaveCount(0);
  await expect(page.locator('.page-number')).toHaveText(['1', '2', '3', '4']);
  await expect(page.locator('.page.drawn')).toHaveCount(4);
  expect(await read(await bytes(await save(page)))).toBe('A2 A3 A1 A4');
});

test('joins several files in the order the user gives', async ({ page }) => {
  const files = [await pdf('A', 2), await pdf('B', 1), await pdf('C', 1)];
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: th.merge, exact: true }).click();
  await (await chooser).setFiles(files);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: th.orderTitle })).toBeFocused();
  await expect(dialog.locator('.file-title')).toHaveText(['A.pdf', 'B.pdf', 'C.pdf']);
  await dialog.getByRole('button', { name: `${th.moveFileDown}: A.pdf` }).click();
  await expect(dialog.getByRole('button', { name: `${th.moveFileDown}: A.pdf` })).toBeFocused();
  await expect(dialog.locator('.file-title')).toHaveText(['B.pdf', 'A.pdf', 'C.pdf']);
  await dialog.getByRole('button', { name: `${th.removeFile}: C.pdf` }).click();
  await dialog.getByRole('button', { name: th.orderConfirm }).click();
  await expect(cells(page)).toHaveCount(3);
  await expect.poll(() => page.workers().length).toBe(2);
  await expect(page.locator('#file-name')).toHaveText('B.pdf และอีก 1 ไฟล์');
  await expect(page.locator('#unsaved')).toBeVisible();
  const download = await save(page);
  expect(download.suggestedFilename()).toBe('B-รวม.pdf');
  expect(await read(await bytes(download))).toBe('B1 A1 A2');
});

test('puts the pages of another file after the selected page, by button and by dropping', async ({ page }) => {
  await choose(page, await pdf('A', 3));
  await cells(page).nth(0).click();
  await add(page, await pdf('B', 2));
  await expect(cells(page)).toHaveCount(5);
  await expect(page.locator('#selection-status')).toHaveText('เลือก 2 หน้า');
  await expect(cells(page).nth(1)).toBeFocused();
  const extra = await pdf('C', 1);
  await page.locator('#clear-selection').click();
  await page.evaluate(content => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([new Uint8Array(content)], 'C.pdf'));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, [...extra.buffer]);
  await expect(cells(page)).toHaveCount(6);
  expect(await read(await bytes(await save(page)))).toBe('A1 B1 B2 A2 A3 C1');
  await tool(page, th.undo).click();
  await tool(page, th.undo).click();
  expect(await read(await bytes(await save(page)))).toBe('A1 A2 A3');
});

test('joins files with different passwords and names the one it asks about', async ({ page }) => {
  await page.locator('#file-input').setInputFiles(['tests/fixtures/aes-256.pdf', 'tests/fixtures/rc4-128.pdf']);
  for (const name of ['aes-256.pdf', 'rc4-128.pdf']) {
    await expect(page.locator('#password-file')).toHaveText(name);
    await expect(page.locator('#password')).toBeFocused();
    await page.locator('#password').fill('user-test');
    await page.keyboard.press('Enter');
  }
  await page.locator('#order-confirm').click();
  await expect(cells(page)).toHaveCount(6);
  await page.locator('#save-file').click();
  await expect(page.getByText(th.saveNoPassword)).toBeVisible();
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: th.saveAnyway }).click();
  expect((await PDFDocument.load(await bytes(await waiting))).getPageCount()).toBe(6);
});

test('names the file that cannot be opened, and opens none of them', async ({ page }) => {
  await page.locator('#file-input').setInputFiles(['tests/fixtures/plain.pdf', 'tests/fixtures/damaged.pdf']);
  await expect(page.getByRole('heading', { name: th.corruptTitle })).toBeFocused();
  await expect(page.locator('#problem-file')).toHaveText('damaged.pdf');
  await expect.poll(() => page.workers().length).toBe(0);
  await page.getByRole('dialog').getByRole('button', { name: th.close, exact: true }).click();
  await expect(page.locator('#home')).toBeVisible();
});

test('splits by ranges into a ZIP, from the home page', async ({ page }) => {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: th.split, exact: true }).click();
  await (await chooser).setFiles([await pdf('A', 6)]);
  const dialog = page.getByRole('dialog');
  const ranges = dialog.locator('#split-ranges');
  await expect(ranges).toBeFocused();
  await expect(dialog.locator('#split-confirm')).toBeDisabled();
  for (const [text, message] of [['x', '"x" ไม่ใช่ช่วงหน้า'], ['1-9', 'ไม่มีหน้า 9 ไฟล์นี้มี 6 หน้า'], ['1-2, 4, 6-5', 'จะได้ 3 ไฟล์ รวมมาใน ZIP ไฟล์เดียว']] as const) {
    await ranges.fill(text);
    await expect(dialog.locator('#split-result')).toHaveText(message);
  }
  const waiting = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('A-แยก.zip');
  const files = unzipSync(await bytes(download));
  expect(Object.keys(files)).toEqual(['A-1-2.pdf', 'A-4.pdf', 'A-6-5.pdf']);
  expect(await Promise.all(Object.values(files).map(read))).toEqual(['A1 A2', 'A4', 'A6 A5']);
  for (const [name, gone] of [['A-4.pdf', 'A5'], ['A-1-2.pdf', 'A4']] as const) {
    expect((await PDFDocument.load(files[name]!)).context.enumerateIndirectObjects().filter(([, object]) => object.toString().includes('/Type /Page\n'))).toHaveLength(name === 'A-4.pdf' ? 1 : 2);
    expect(await read(files[name]!)).not.toContain(gone);
  }
});

test('splits every few pages with the changes made so far, and gives one PDF for one part', async ({ page }) => {
  await choose(page, await pdf('A', 5));
  await cells(page).first().click();
  await tool(page, th.deletePages).click();
  await tool(page, th.splitFile).click();
  await page.locator('#split-size').fill('0');
  await expect(page.locator('#split-result')).toHaveText(th.splitSizeWrong);
  await page.locator('#split-size').fill('3');
  await expect(page.locator('#split-by-size')).toBeChecked();
  let waiting = page.waitForEvent('download');
  await page.locator('#split-confirm').click();
  const files = unzipSync(await bytes(await waiting));
  expect(await Promise.all(Object.values(files).map(read))).toEqual(['A2 A3 A4', 'A5']);
  await expect(page.locator('#unsaved')).toBeHidden(); // Every page is in one of the files.

  await tool(page, th.undo).click();
  await tool(page, th.splitFile).click();
  await page.locator('#split-ranges').fill('2-3');
  await expect(page.locator('#split-result')).toHaveText('จะได้ PDF 1 ไฟล์');
  waiting = page.waitForEvent('download');
  await page.locator('#split-confirm').click();
  const single = await waiting;
  expect(single.suggestedFilename()).toBe('A-2-3.pdf');
  expect(await read(await bytes(single))).toBe('A2 A3');
  await expect(page.locator('#unsaved')).toBeVisible();
});

test('asks before work that is not downloaded is dropped', async ({ page }) => {
  await choose(page, await pdf('A', 2));
  await cells(page).first().click();
  await tool(page, th.rotateRight).click();
  for (const start of [() => page.locator('#close-file').click(), async () => choose(page, await pdf('B', 3))]) {
    await start();
    await expect(page.getByRole('heading', { name: th.discardTitle })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#file-name')).toHaveText('A.pdf');
    await expect(cells(page)).toHaveCount(2);
    await expect.poll(() => page.workers().length).toBe(1);
  }
  await choose(page, await pdf('B', 3));
  await page.getByRole('button', { name: th.discard, exact: true }).click();
  await expect(page.locator('#file-name')).toHaveText('B.pdf');
  await expect(cells(page)).toHaveCount(3);
  await page.locator('#close-file').click();
  await expect(page.locator('#home')).toBeVisible();
});

test('lets the browser warn before the tab closes with work that is not downloaded', async ({ page }) => {
  await choose(page, await pdf('A', 2));
  await cells(page).first().click();
  await tool(page, th.rotateRight).click();
  const dialog = page.waitForEvent('dialog');
  const closing = page.close({ runBeforeUnload: true });
  const warning = await dialog;
  expect(warning.type()).toBe('beforeunload');
  await warning.dismiss();
  await closing;
  await expect(cells(page)).toHaveCount(2);
});

test('fits a phone in both languages, with every tool in reach', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await choose(page, await pdf('A', 3), await pdf('B', 1));
  for (const [language, text] of [['TH', th], ['EN', en]] as const) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    if (language === 'TH') await page.locator('#order-confirm').click();
    await page.getByRole('button', { name: language, exact: true }).click();
    await expect(page.locator('#page-count')).toHaveText(text.pageCount.replace('{n}', '4'));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await tool(page, text.splitFile).click();
    await expect(page.locator('#split-ranges')).toBeFocused();
    expect(await page.locator('#split-dialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
  }
});

test('warns when images of a removed page may stay, because a page cannot be read', async ({ page }) => {
  const source = await PDFDocument.create();
  const resources = source.context.register(source.context.obj({ XObject: { Im1: source.context.register(source.context.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1] })) } }));
  for (let index = 0; index < 2; index++) {
    const { node } = source.addPage();
    node.set(PDFName.of('Resources'), resources);
    node.set(PDFName.of('Contents'), source.context.register(source.context.stream('q Q', { Filter: 'Unknown' })));
  }
  await choose(page, { name: 'odd.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await source.save()) });
  await cells(page).first().click();
  await tool(page, th.deletePages).click();
  await page.locator('#save-file').click();
  await expect(page.getByText(th.saveIncomplete)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#unsaved')).toBeVisible();
});

test('drags by touch after a hold, and a swipe still scrolls', async ({ browser, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium lets a test send real touches.');
  const context = await browser.newContext({ baseURL, hasTouch: true, isMobile: true, viewport: { width: 375, height: 700 }, locale: 'th-TH' });
  const page = await context.newPage();
  await page.goto('/');
  await choose(page, await pdf('A', 8));
  await expect(page.locator('.page.drawn').nth(3)).toBeVisible();
  const client = await context.newCDPSession(page);
  const touch = (type: string, x?: number, y?: number) =>
    client.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: x === undefined ? [] : [{ x, y: y! }] });
  const swipe = async (fromX: number, fromY: number, toX: number, toY: number, hold: number) => {
    await touch('touchStart', fromX, fromY);
    await page.waitForTimeout(hold);
    for (let step = 1; step <= 10; step++) {
      await touch('touchMove', fromX + (toX - fromX) * step / 10, fromY + (toY - fromY) * step / 10);
      await page.waitForTimeout(30);
    }
    await touch('touchEnd');
  };
  const first = (await cells(page).nth(0).boundingBox())!;
  const second = (await cells(page).nth(1).boundingBox())!;
  await swipe(first.x + 40, first.y + 60, second.x + second.width * 0.8, second.y + 60, 450);
  await expect(page.locator('#unsaved')).toBeVisible();
  await expect(page.locator('.page[aria-pressed="true"]')).toHaveCount(0);
  expect(await read(await bytes(await save(page)))).toBe('A2 A1 A3 A4 A5 A6 A7 A8');
  await expect(page.locator('#unsaved')).toBeHidden();
  const before = await page.evaluate(() => window.scrollY);
  const box = (await cells(page).nth(2).boundingBox())!;
  await swipe(box.x + 40, box.y + 40, box.x + 40, box.y - 160, 0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 50);
  await expect(page.locator('#unsaved')).toBeHidden();
  await context.close();
});

test('selects a range from the right page after pages were deleted', async ({ page }) => {
  await choose(page, await pdf('A', 6));
  await cells(page).nth(5).click();
  await tool(page, th.deletePages).click();
  await cells(page).nth(1).click({ modifiers: ['Shift'] }); // The page the range started from is gone.
  await expect(page.locator('.page[aria-pressed="true"] .page-number')).toHaveText(['2']);
  await cells(page).nth(3).click({ modifiers: ['Shift'] });
  await expect(page.locator('.page[aria-pressed="true"] .page-number')).toHaveText(['2', '3', '4']);
});

test('ignores undo while a page is being dragged, and closes files that cannot come back', async ({ page }) => {
  await choose(page, await pdf('A', 3));
  await add(page, await pdf('B', 1));
  await expect(cells(page)).toHaveCount(4);
  await expect.poll(() => page.workers().length).toBe(2);
  const from = (await cells(page).nth(0).boundingBox())!;
  await page.mouse.move(from.x + 60, from.y + 60);
  await page.mouse.down();
  await page.mouse.move(from.x + 90, from.y + 70, { steps: 5 });
  await expect(page.locator('.sortable-ghost')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await page.mouse.up();
  await expect(cells(page)).toHaveCount(4);
  await tool(page, th.undo).click();
  await expect(cells(page)).toHaveCount(3);
  await cells(page).first().click();
  await tool(page, th.rotateRight).click(); // B can no longer be brought back.
  await expect.poll(() => page.workers().length).toBe(1);
  expect(await read(await bytes(await save(page)))).toBe('A1@90 A2 A3');
});
