import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import th from '../src/i18n/th.json' with { type: 'json' };
import en from '../src/i18n/en.json' with { type: 'json' };

const problems: string[] = [];
test.beforeEach(async ({ page }) => {
  problems.length = 0;
  page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
  page.on('pageerror', error => problems.push(error.message));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => { console.error(event.effectiveDirective, event.blockedURI); });
  });
  await page.goto('/');
});
test.afterEach(() => { expect(problems).toEqual([]); });

async function openPages(page: Page, count: number): Promise<void> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < count; index++) {
    // Portrait, landscape and rotated pages.
    const sheet = pdf.addPage(index % 3 === 1 ? [842, 595] : [595, 842]);
    if (index % 3 === 2) sheet.setRotation(degrees(90));
    sheet.drawText(`Sample ${index + 1}`, { x: 60, y: 300, size: 80, font });
  }
  await page.locator('#file-input').setInputFiles({ name: 'pages.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
  await expect(cells(page)).toHaveCount(count);
}
const cells = (page: Page) => page.locator('.page');
const drawings = (page: Page) => page.locator('.page canvas');

test('draws a one-page file with dark ink', async ({ page }) => {
  await openPages(page, 1);
  await expect(page.locator('.page.drawn')).toHaveCount(1);
  const dark = await drawings(page).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let index = 0; index < data.length; index += 4) if (data[index]! < 100 && data[index + 3]! > 200) count++;
    return count;
  });
  expect(dark).toBeGreaterThan(20);
});

test('keeps the shape of portrait, landscape and rotated pages', async ({ page }) => {
  await openPages(page, 3);
  await expect(page.locator('.page.drawn')).toHaveCount(3);
  const ratios = await page.locator('.paper').evaluateAll(papers => papers.map(paper => paper.clientWidth / paper.clientHeight));
  for (const [index, expected] of [595 / 842, 842 / 595, 842 / 595].entries()) expect(Math.abs(ratios[index]! - expected)).toBeLessThan(0.03);
});

for (const count of [100, 500]) {
  test(`opens ${count} pages, draws only those near the screen and never moves the layout`, async ({ page }, info) => {
    const start = Date.now();
    await openPages(page, count);
    const grid = page.locator('#page-grid');
    const height = (await grid.boundingBox())!.height;
    await expect(cells(page).first()).toHaveClass(/drawn/);
    info.annotations.push({ type: 'first thumbnail, ms (includes making the file)', description: String(Date.now() - start) });
    for (const index of [Math.floor(count / 2), count - 1, 0]) {
      await cells(page).nth(index).scrollIntoViewIfNeeded();
      await expect(cells(page).nth(index)).toHaveClass(/drawn/);
      await expect.poll(() => drawings(page).count()).toBeLessThan(80);
      expect((await grid.boundingBox())!.height).toBeCloseTo(height, 1); // Firefox rounds in the fourth decimal.
    }
    await page.getByRole('button', { name: th.closeFile }).click();
    await expect(cells(page)).toHaveCount(0);
    await expect.poll(() => page.workers().length).toBe(0);
  });
}

test('survives fast scrolling and closing while pages are drawn', async ({ page }) => {
  await openPages(page, 100);
  await page.evaluate(async () => {
    for (let step = 0; step < 40; step++) {
      window.scrollTo(0, step % 2 ? 0 : document.body.scrollHeight);
      await new Promise(requestAnimationFrame);
    }
  });
  await expect(cells(page).first()).toHaveClass(/drawn/);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.getByRole('button', { name: th.closeFile }).evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.locator('#home')).toBeVisible();
  await openPages(page, 3);
  await expect(page.locator('.page.drawn')).toHaveCount(3);
});

test('selects pages with the mouse, Shift and the keyboard, and shows more than colour', async ({ page }) => {
  await openPages(page, 12);
  const status = page.locator('#selection-status');
  const second = page.getByRole('button', { name: 'หน้า 2', exact: true });
  await expect(status).toHaveText(th.selectHint);
  await expect(second.locator('.page-check')).toBeHidden();
  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(second.locator('.page-check')).toBeVisible();
  await expect(status).toHaveText('เลือก 1 หน้า');
  await cells(page).nth(4).click({ modifiers: ['Shift'] });
  await expect(status).toHaveText('เลือก 4 หน้า');
  await second.click();
  await expect(status).toHaveText('เลือก 3 หน้า');

  await expect(page.locator('.page[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(cells(page).nth(2)).toBeFocused();
  await page.keyboard.press('Space');
  await expect(status).toHaveText('เลือก 2 หน้า');
  await page.keyboard.press('End');
  await expect(cells(page).last()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(cells(page).last()).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  const [first, focused] = await page.evaluate(() => [document.querySelector('.page')!, document.activeElement!].map(element => element.getBoundingClientRect().left));
  expect(focused).toBe(first);
  await expect(cells(page).first()).not.toBeFocused();

  await page.getByRole('link', { name: 'EN', exact: true }).click();
  await expect(status).toHaveText('2 pages selected');
  await expect(cells(page).first()).toHaveAttribute('aria-label', 'Page 1');
  await page.getByRole('button', { name: en.selectAll }).click();
  await expect(status).toHaveText('12 pages selected');
  await expect(page.getByRole('button', { name: en.clearSelection })).toBeFocused();
  await page.getByRole('button', { name: en.clearSelection }).click();
  await expect(status).toHaveText(en.selectHint);
  await expect(page.getByRole('button', { name: en.selectAll })).toBeFocused();
});

test('arrow keys start from a page focused by other means', async ({ page }) => {
  await openPages(page, 12);
  await cells(page).nth(7).focus();
  await page.keyboard.press('ArrowRight');
  await expect(cells(page).nth(8)).toBeFocused();
  await expect(page.locator('.page[tabindex="0"]')).toHaveCount(1);
});

test('marks pages that cannot be drawn when the worker stops, and can open a file again', async ({ page }) => {
  await page.addInitScript(() => {
    const workers: Worker[] = [];
    Object.assign(window, { workers });
    window.Worker = class extends Worker { constructor(...args: ConstructorParameters<typeof Worker>) { super(...args); workers.push(this); } };
  });
  await page.reload();
  await openPages(page, 100);
  await expect(cells(page).first()).toHaveClass(/drawn/);
  await page.evaluate(() => {
    const [worker] = (window as unknown as { workers: Worker[] }).workers;
    worker!.dispatchEvent(new Event('error')); // First: WebKit sends no events to a terminated worker.
    worker!.terminate();
  });
  await cells(page).last().scrollIntoViewIfNeeded();
  await expect(cells(page).last()).toHaveClass(/failed/);
  await expect(cells(page).last().getByText(th.pageFailed)).toBeVisible();
  await expect(cells(page).last()).toHaveAttribute('aria-label', `หน้า 100 ${th.pageFailed}`);
  await page.getByRole('button', { name: th.closeFile }).click();
  await openPages(page, 3);
  await expect(page.locator('.page.drawn')).toHaveCount(3);
});

test('fits a 320px screen with pages open', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openPages(page, 5);
  for (const language of ['TH', 'EN']) {
    await page.getByRole('link', { name: language, exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});
