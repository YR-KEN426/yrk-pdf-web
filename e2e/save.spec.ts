import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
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

const choose = (page: Page, name: string): Promise<void> => page.locator('#file-input').setInputFiles(`tests/fixtures/${name}`);
const save = (page: Page) => page.getByRole('button', { name: th.savePdf });
const ask = (page: Page) => page.getByRole('dialog');

test('downloads a plain file without a warning, and the result opens again', async ({ page }) => {
  await choose(page, 'plain.pdf');
  const top = async () => (await page.locator('#page-grid').boundingBox())!.y;
  await expect(page.locator('.page.drawn')).toHaveCount(3);
  const before = await top();
  const waiting = page.waitForEvent('download');
  await save(page).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('plain-แก้ไข.pdf');
  await expect(page.locator('#save-status')).toHaveText(th.saved);
  await expect(page.locator('#unsaved')).toBeHidden();
  expect(await top()).toBe(before);
  const path = await download.path();
  expect((await PDFDocument.load(readFileSync(path))).getPageCount()).toBe(3);
  await page.locator('#file-input').setInputFiles({ name: 'again.pdf', mimeType: 'application/pdf', buffer: readFileSync(path) });
  await expect(page.getByRole('heading', { level: 1, name: 'again.pdf' })).toBeVisible();
  await expect(page.locator('.page.drawn')).toHaveCount(3);
  await expect(page.locator('#save-status')).toHaveText('');
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
});

test('warns that the password goes away, and saves only after a yes', async ({ page }) => {
  await choose(page, 'aes-256.pdf');
  await page.locator('#password').fill('user-test');
  await page.keyboard.press('Enter');
  let downloads = 0;
  page.on('download', () => downloads++);
  await save(page).click();
  await expect(ask(page).getByRole('heading', { name: th.saveWarning })).toBeFocused();
  await expect(ask(page).getByText(th.saveNoPassword)).toBeVisible();
  await expect(ask(page).getByText(th.saveSignature)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(ask(page)).toBeHidden();
  await expect(page.locator('#save-status')).toHaveText('');
  expect(downloads).toBe(0);
  await save(page).click();
  const waiting = page.waitForEvent('download');
  await ask(page).getByRole('button', { name: th.saveAnyway }).click();
  expect((await PDFDocument.load(readFileSync(await (await waiting).path()))).getPageCount()).toBe(3);
});

test('warns about restrictions even when the file opened without a password', async ({ page }) => {
  await choose(page, 'owner-only.pdf');
  await save(page).click();
  await expect(ask(page).getByText(th.saveNoPassword)).toBeVisible();
});

test('warns about a digital signature in both languages', async ({ page }) => {
  const source = await PDFDocument.create();
  source.addPage();
  const { context } = source;
  const value = context.register(context.obj({ Type: 'Sig', ByteRange: [0, 1, 2, 3], Contents: PDFString.of('synthetic') }));
  const field = context.register(context.obj({ FT: 'Sig', T: PDFString.of('sig'), V: value }));
  source.catalog.set(PDFName.of('AcroForm'), context.obj({ Fields: [field], SigFlags: 3 }));
  await page.locator('#file-input').setInputFiles({ name: 'signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await source.save()) });
  await save(page).click();
  await expect(ask(page).getByText(th.saveSignature)).toBeVisible();
  await expect(ask(page).getByText(th.saveNoPassword)).toHaveCount(0);
  await ask(page).getByRole('button', { name: th.cancel }).click();
  await page.getByRole('link', { name: 'EN', exact: true }).click();
  await page.getByRole('button', { name: en.savePdf }).click();
  await expect(ask(page).getByText(en.saveSignature)).toBeVisible();
});

test('says when the original can no longer be read, and keeps the file open', async ({ page }) => {
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer;
    let count = 0;
    File.prototype.arrayBuffer = function () {
      return ++count === 1 ? read.call(this) : Promise.reject(new DOMException('gone', 'NotReadableError'));
    };
  });
  await page.reload();
  await choose(page, 'plain.pdf');
  await expect(page.locator('.page.drawn')).toHaveCount(3);
  await save(page).click();
  await expect(ask(page).getByRole('heading', { name: th.unreadableTitle })).toBeVisible();
  await expect(ask(page).getByRole('button')).toHaveCount(1);
  await ask(page).getByRole('button', { name: th.close, exact: true }).click();
  await expect(page.locator('.page.drawn')).toHaveCount(3);
  await expect(save(page)).not.toHaveAttribute('aria-disabled', 'true');
});

test('stops a save when the file is closed', async ({ page }) => {
  let release = (): void => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/assets/save-*.js', async route => { await held; await route.continue(); });
  let downloads = 0;
  page.on('download', () => downloads++);
  await choose(page, 'plain.pdf');
  await save(page).click();
  await expect(page.locator('#save-status')).toHaveText(th.saving);
  await page.getByRole('button', { name: th.closeFile }).click();
  release();
  await choose(page, 'plain.pdf');
  await expect(page.locator('#save-status')).toHaveText('');
  const waiting = page.waitForEvent('download');
  await save(page).click();
  await waiting;
  await expect(page.locator('#save-status')).toHaveText(th.saved);
  expect(downloads).toBe(1);
});

test('ignores a dropped file while a warning waits for an answer', async ({ page }) => {
  await choose(page, 'owner-only.pdf');
  await save(page).click();
  await expect(ask(page).getByText(th.saveNoPassword)).toBeVisible();
  const accepted = await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['%PDF-1.7'], 'other.pdf', { type: 'application/pdf' }));
    const fire = (type: string) => window.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
    fire('dragover');
    const highlighted = document.body.classList.contains('dropping');
    return { highlighted, taken: !fire('drop') };
  });
  // The drop is taken over so the browser does not leave the page, but nothing opens.
  expect(accepted).toEqual({ highlighted: false, taken: true });
  await expect(page.getByRole('dialog')).toHaveCount(1);
  const waiting = page.waitForEvent('download');
  await ask(page).getByRole('button', { name: th.saveAnyway }).click();
  expect((await waiting).suggestedFilename()).toBe('owner-only-แก้ไข.pdf');
});

test('shows the save warning only after the open dialog is gone', async ({ page }) => {
  let release = (): void => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/assets/save-*.js', async route => { await held; await route.continue(); });
  await choose(page, 'owner-only.pdf');
  await save(page).click();
  await choose(page, 'aes-256.pdf');
  await expect(page.locator('#password')).toBeFocused();
  release();
  await page.waitForResponse('**/assets/save-*.js');
  await page.waitForTimeout(500); // Time for a wrongly stacked warning to appear.
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await expect(page.locator('#password')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ask(page).getByText(th.saveNoPassword)).toBeVisible();
});

test('does not stay on saving when the worker stops', async ({ page }) => {
  await page.addInitScript(() => {
    const workers: Worker[] = [];
    Object.assign(window, { workers });
    window.Worker = class extends Worker { constructor(...args: ConstructorParameters<typeof Worker>) { super(...args); workers.push(this); } };
  });
  await page.reload();
  await choose(page, 'plain.pdf');
  await expect(page.locator('.page.drawn')).toHaveCount(3);
  await page.evaluate(() => {
    const [worker] = (window as unknown as { workers: Worker[] }).workers;
    worker!.dispatchEvent(new Event('error')); // First: WebKit sends no events to a terminated worker.
    worker!.terminate();
  });
  await save(page).click();
  await expect(ask(page).getByRole('heading')).toBeFocused();
  await ask(page).getByRole('button', { name: th.close, exact: true }).click();
  await expect(save(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#save-status')).toHaveText('');
});

test('says that a giant image is not shown, and keeps it in the saved file', async ({ page }) => {
  const source = await PDFDocument.create();
  const sheet = source.addPage();
  const image = source.context.stream(deflateSync(Buffer.alloc(20_000 * 10_000 / 8)), {
    Type: 'XObject', Subtype: 'Image', Width: source.context.register(source.context.obj(20_000)), Height: 10_000, BitsPerComponent: 1, ColorSpace: 'DeviceGray', Filter: 'FlateDecode',
  });
  const name = sheet.node.newXObject('Image', source.context.register(image));
  sheet.node.addContentStream(source.context.register(source.context.stream(`q 400 0 0 200 50 400 cm ${name} Do Q`)));
  await page.locator('#file-input').setInputFiles({ name: 'giant.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await source.save()) });
  await expect(page.locator('.page.drawn')).toHaveCount(1);
  await expect(page.getByText(th.largeImage)).toBeVisible();
  const waiting = page.waitForEvent('download');
  await save(page).click();
  expect(readFileSync(await (await waiting).path()).toString('latin1')).toContain('/Height 10000');
  await choose(page, 'plain.pdf');
  await expect(page.locator('.page.drawn')).toHaveCount(3);
  await expect(page.getByText(th.largeImage)).toBeHidden();
});

test('asks about unfinished work while a save warning waits', async ({ page }) => {
  let release = (): void => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/assets/save-*.js', async route => { await held; await route.continue(); });
  await choose(page, 'owner-only.pdf');
  await save(page).click();
  await page.locator('#add-text').click();
  const dialog = page.locator('#place-dialog');
  await dialog.locator('#text-input').fill('A');
  release();
  await page.waitForResponse('**/assets/save-*.js');
  await page.waitForTimeout(500);
  await dialog.locator('#place-cancel').click();
  await expect(page.locator('#ask-dialog')).toContainText(th.discardEditTitle);
  await page.locator('#ask-confirm').click();
  await expect(dialog).toBeHidden();
  await expect(ask(page).getByText(th.saveNoPassword)).toBeVisible();
});
