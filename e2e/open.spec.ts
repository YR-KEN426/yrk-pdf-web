import { PDFDocument } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { sitePages } from '../build/page-texts';
import th from '../src/i18n/th.json' with { type: 'json' };
import en from '../src/i18n/en.json' with { type: 'json' };

const fixture = (name: string): string => `tests/fixtures/${name}`;
const choose = (page: Page, file: string): Promise<void> => page.locator('#file-input').setInputFiles(file);
const dialog = (page: Page) => page.getByRole('dialog');

async function expectOpen(page: Page, name: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByText('3 หน้า')).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('#home')).toBeHidden();
}

let problems: string[];
test.beforeEach(async ({ page, baseURL }) => {
  problems = [];
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  page.on('pageerror', error => problems.push(error.message));
  page.on('request', request => {
    const url = request.url();
    if (!url.startsWith('data:') && new URL(url).origin !== baseURL) problems.push(url);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => { console.error(event.effectiveDirective, event.blockedURI); });
  });
  await page.goto('/');
});
test.afterEach(() => { expect(problems).toEqual([]); });

test('opens a PDF with a same-origin worker and leaves no trace of the name', async ({ page, baseURL }) => {
  const worker = page.waitForEvent('worker');
  const script = page.waitForRequest(/pdf-worker/);
  await choose(page, fixture('plain.pdf'));
  await worker;
  expect(new URL((await script).url()).origin).toBe(baseURL);
  await expectOpen(page, 'plain.pdf');
  await expect(page.locator('#file-name')).toBeFocused();
  expect(page.url()).toBe(`${baseURL}/`);
  await expect(page).toHaveTitle(sitePages[0]!.texts.th.title);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, '']);
  await page.getByRole('link', { name: 'EN', exact: true }).click();
  await expect(page.getByText('3 pages')).toBeVisible();
  await page.getByRole('button', { name: en.closeFile }).click();
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('#choose-files')).toBeFocused();
  await expect(page.locator('#file-name')).toHaveText('');
  await expect.poll(() => page.workers().length).toBe(0);
});

test('opens PDF-compatible AI and explains missing PDF content', async ({ page }) => {
  const input = page.locator('#file-input');
  const file = { name: 'logo.ai', mimeType: 'application/postscript', buffer: readFileSync(fixture('plain.pdf')) };
  await input.setInputFiles(file);
  await expectOpen(page, file.name);
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: th.savePdf }).click();
  expect((await waiting).suggestedFilename()).toBe('logo' + th.savedSuffix + '.pdf');

  const warning = await PDFDocument.create();
  warning.addPage().drawText('Illustrator® File that was SAVED without PDF Content.');
  await input.setInputFiles({ ...file, name: 'warning.AI', buffer: Buffer.from(await warning.save()) });
  await expect(dialog(page).getByRole('heading', { name: th.aiWithoutPdfTitle })).toBeVisible();
  await expect(dialog(page).getByText(th.aiWithoutPdfDetail)).toBeVisible();
});

for (const name of ['rc4-128.pdf', 'aes-128.pdf', 'aes-256.pdf']) {
  test(`asks for the password of ${name}`, async ({ page }) => {
    for (const password of ['user-test', 'owner-test']) {
      await choose(page, fixture(name));
      const field = page.getByLabel(th.passwordLabel);
      await expect(field).toBeFocused();
      await expect(page.getByText(th.passwordNote)).toBeVisible();
      await field.fill('wrong');
      await field.press('Enter');
      await expect(page.getByRole('alert')).toHaveText(th.passwordWrong);
      await expect(field).toHaveValue('');
      await field.fill(password);
      await page.getByRole('button', { name: th.passwordOpen }).click();
      await expectOpen(page, name);
      await expect(page.locator('#password')).toHaveValue('');
    }
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
  });
}

test('cancels while the PDF code or its worker is still loading', async ({ page }) => {
  for (const pattern of ['**/assets/pdfjs-*.js', '**/assets/pdf-worker*']) {
    let release = (): void => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    let requested = (): void => {};
    const started = new Promise<void>(resolve => { requested = resolve; });
    await page.route(pattern, async route => { requested(); await held; await route.continue().catch(() => {}); });
    await choose(page, fixture('plain.pdf'));
    await started;
    await expect(page.getByRole('heading', { name: th.loading })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('#home')).toBeVisible();
    // Another file can be chosen at once, while the first load is still stuck.
    await choose(page, fixture('make.mjs'));
    await expect(page.getByRole('heading', { name: th.unsupportedTitle })).toBeFocused();
    await dialog(page).getByRole('button', { name: th.close, exact: true }).click();
    release();
    await page.unroute(pattern);
    await expect.poll(() => page.workers().length).toBe(0);
    await expect(page.locator('#home')).toBeVisible();
  }
});

test('explains a worker that does not load', async ({ page }) => {
  await page.route('**/assets/pdf-worker*', route => route.fulfill({ status: 404, body: '' }));
  await choose(page, fixture('plain.pdf'));
  await expect(dialog(page).getByRole('heading', { name: th.connectionTitle })).toBeVisible();
  problems = problems.filter(problem => !problem.includes('404')); // The browser logs the failed request.
});

test('opens a file with only an owner password without asking', async ({ page }) => {
  await choose(page, fixture('owner-only.pdf'));
  await expectOpen(page, 'owner-only.pdf');
});

test('cancels a password with Escape or the button, then opens another file', async ({ page }) => {
  await choose(page, fixture('aes-256.pdf'));
  await expect(page.locator('#password')).toHaveAttribute('aria-describedby', 'password-file password-note');
  await page.locator('#password').fill('wrong');
  await page.keyboard.press('Enter');
  await expect(page.locator('#password')).toHaveAttribute('aria-describedby', 'password-error password-file password-note');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  for (const cancel of [() => page.keyboard.press('Escape'), () => page.getByRole('button', { name: th.cancel }).click()]) {
    await choose(page, fixture('aes-256.pdf'));
    await expect(page.getByLabel(th.passwordLabel)).toBeFocused();
    await cancel();
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('#home')).toBeVisible();
    await expect.poll(() => page.workers().length).toBe(0);
  }
  await choose(page, fixture('plain.pdf'));
  await expectOpen(page, 'plain.pdf');
});

test('explains files that cannot open and keeps the open one', async ({ page }, info) => {
  await choose(page, fixture('plain.pdf'));
  await expectOpen(page, 'plain.pdf');
  const large = info.outputPath('large.pdf');
  writeFileSync(large, '%PDF-1.7');
  truncateSync(large, 100 * 1024 * 1024 + 1);
  for (const [file, title, detail] of [
    [fixture('damaged.pdf'), th.corruptTitle, th.corruptDetail],
    [fixture('make.mjs'), th.unsupportedTitle, th.unsupportedDetail],
    [large, th.tooLargeTitle, th.tooLargeDetail],
  ] as const) {
    await choose(page, file);
    await expect(dialog(page).getByRole('heading', { name: title })).toBeVisible();
    await expect(dialog(page).getByText(detail)).toBeVisible();
    await expect(dialog(page).getByRole('button', { name: th.chooseAnother })).toBeVisible();
    await dialog(page).getByRole('button', { name: th.close, exact: true }).click();
    await expectOpen(page, 'plain.pdf');
  }
  const chooser = page.waitForEvent('filechooser');
  await choose(page, fixture('damaged.pdf'));
  await dialog(page).getByRole('button', { name: th.chooseAnother }).click();
  await (await chooser).setFiles(fixture('owner-only.pdf'));
  await expectOpen(page, 'owner-only.pdf');
  await expect.poll(() => page.workers().length).toBe(1);

  // Together with the open file it is too much, so the size is that of both.
  truncateSync(large, 100 * 1024 * 1024);
  const adding = page.waitForEvent('filechooser');
  await page.locator('[data-choose-file="add"]').click();
  await (await adding).setFiles(large);
  await expect(dialog(page).getByText('100.0 MB', { exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: th.close, exact: true }).click();
});

test('opens dropped files, and lets the user cancel several', async ({ page }) => {
  const drop = (count: number) => page.evaluate(({ bytes, count }) => {
    const data = new DataTransfer();
    for (let index = 0; index < count; index++) data.items.add(new File([new Uint8Array(bytes)], 'dropped.pdf'));
    const event = (type: string) => new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event('dragover'));
    const highlighted = document.body.classList.contains('dropping');
    const drop = event('drop');
    document.body.dispatchEvent(drop);
    return [highlighted, drop.defaultPrevented, document.body.classList.contains('dropping')];
  }, { bytes: [...readFileSync(fixture('plain.pdf'))], count });
  expect(await drop(2)).toEqual([true, true, false]);
  await expect(page.getByRole('heading', { name: th.orderTitle })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#home')).toBeVisible();
  await expect.poll(() => page.workers().length).toBe(0);
  expect(await drop(1)).toEqual([true, true, false]);
  await expectOpen(page, 'dropped.pdf');
});

test('dialog and open file fit a 320px screen in both languages', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  for (const [language, text] of [['TH', th], ['EN', en]] as const) {
    await page.getByRole('link', { name: language, exact: true }).click();
    await choose(page, fixture('aes-256.pdf'));
    await expect(page.getByLabel(text.passwordLabel)).toBeVisible();
    await fits();
    await page.getByLabel(text.passwordLabel).fill('user-test');
    await page.getByRole('button', { name: text.passwordOpen }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'aes-256.pdf' })).toBeVisible();
    await fits();
  }
});
