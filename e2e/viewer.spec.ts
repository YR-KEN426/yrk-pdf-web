import { PDFDocument } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import th from '../src/i18n/th.json' with { type: 'json' };
import { watchPage } from './helpers';

watchPage();
const fixture = (name: string): string => `tests/fixtures/${name}`;
const viewer = (page: Page) => page.locator('#viewer-dialog');

async function open(page: Page, ...names: string[]): Promise<void> {
  await page.locator('#file-input').setInputFiles(names.map(fixture));
  if (names.length > 1) await page.locator('#order-confirm').click();
  await expect(viewer(page)).toBeVisible({ timeout: 20_000 }); // The first start of the converter is slow on a busy computer.
  await drawn(page);
}
const drawn = async (page: Page): Promise<void> => {
  await expect(viewer(page).locator('#viewer-area > canvas').first()).toBeVisible();
  await page.waitForTimeout(400); // The sharp part is drawn after a short rest.
  await expect(viewer(page).locator('#viewer-busy')).toBeHidden();
};

/** Paper of `width` by `height` mm with a border around it: gives the place on the screen of a point in mm. */
async function placeOf(page: Page, [width, height]: [number, number], border: number): Promise<(x: number, y: number) => [number, number]> {
  const box = (await viewer(page).locator('#viewer-paper').boundingBox())!;
  return (x, y) => [box.x + (x + border) / (width + 2 * border) * box.width, box.y + (1 - (y + border) / (height + 2 * border)) * box.height];
}
const measured = async (page: Page): Promise<number> => {
  await expect(viewer(page).locator('#ruler-label')).toBeVisible(); // The scales are read when the ruler is used first.
  const text = await viewer(page).locator('#ruler-result').innerText();
  const [, value, unit] = /([\d.,]+) (มม\.|ม\.)/.exec(text) ?? [];
  return Number(value!.replaceAll(',', '')) * (unit === 'ม.' ? 1000 : 1);
};
async function measure(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.mouse.click(...from);
  await page.mouse.click(...to);
}
/** How many pixels of the page on screen have a color. */
const pixels = (page: Page, red: number, green: number, blue: number): Promise<number> => viewer(page).locator('#viewer-area > canvas').last().evaluate((canvas: HTMLCanvasElement, color) => {
  if (!canvas.width) return -1; // It is being replaced.
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  let count = 0;
  for (let index = 0; index < data.length; index += 4) if (color.every((part, at) => Math.abs(data[index + at]! - part) < 60)) count++;
  return count;
}, [red, green, blue]);

test('shows a drawing after opening it, and measures with the scale of each part', async ({ page }) => {
  await open(page, 'sheets.dxf');
  const sheets = viewer(page).locator('#viewer-sheet');
  await expect(sheets.locator('option')).toHaveText(['1 · Model', '2 · A3 Plan']);
  await sheets.selectOption('1');
  await drawn(page);
  await viewer(page).getByRole('button', { name: th.ruler }).click();
  await drawn(page); // The page takes a little less room now.
  await expect(viewer(page).locator('#ruler-result')).toHaveText(th.rulerFirst);
  const at = await placeOf(page, [420, 297], 5);
  const [[left], [right]] = [at(0, 0), at(100, 0)];
  const pixel = 100 / (right - left); // Millimetres of paper.

  await measure(page, at(105, 150), at(155, 150));
  await expect(viewer(page).locator('#ruler-result')).toContainText('1:10');
  expect(Math.abs(await measured(page) - 500)).toBeLessThan(10 * pixel * 1.5);
  await measure(page, at(315, 150), at(365, 150));
  await expect(viewer(page).locator('#ruler-result')).toContainText('1:5');
  expect(Math.abs(await measured(page) - 250)).toBeLessThan(5 * pixel * 1.5);
  await measure(page, at(20, 20), at(120, 20));
  await expect(viewer(page).locator('#ruler-result')).toContainText('1:1)');
  expect(Math.abs(await measured(page) - 100)).toBeLessThan(pixel * 1.5);
  await measure(page, at(105, 150), at(315, 150));
  await expect(viewer(page).locator('#ruler-result')).toHaveText(th.rulerAcross);
  await expect(viewer(page).locator('#ruler-label')).toBeHidden();

  // The next line can start at an end of the last one.
  await page.mouse.click(...at(315, 150));
  await expect(viewer(page).locator('#ruler-result')).toHaveText(th.rulerSecond);
  await page.mouse.click(...at(365, 150));
  expect(Math.abs(await measured(page) - 250)).toBeLessThan(5 * pixel * 1.5);
  await page.mouse.click(...at(20, 20));
  await page.mouse.click(...at(21, 60));

  // Zoomed in, the same line has the same length, and a point can be moved.
  await measure(page, at(105, 150), at(155, 150));
  const before = await measured(page);
  await page.mouse.move(...at(130, 150));
  await page.mouse.wheel(0, -400);
  await drawn(page);
  expect(await measured(page)).toBeCloseTo(before, 5);
  const end = viewer(page).locator('.ruler-end').nth(1);
  await end.focus();
  await page.keyboard.press('Shift+ArrowRight');
  expect(await measured(page)).toBeGreaterThan(before);
  const box = (await end.boundingBox())!;
  await page.mouse.move(box.x + 22, box.y + 22);
  await page.mouse.down();
  await page.mouse.move(box.x - 28, box.y + 22, { steps: 4 });
  await page.mouse.up();
  expect(await measured(page)).toBeLessThan(before);
});

test('greys the ruler out and says why, when a file has no scale', async ({ page }) => {
  const ruler = viewer(page).getByRole('button', { name: th.ruler });
  const reason = viewer(page).locator('#ruler-result');
  await open(page, 'nounit.dwg');
  await expect(viewer(page).locator('#viewer-notes')).toHaveText(th.drawingNoUnit);
  await expect(ruler).toHaveAttribute('aria-disabled', 'true');
  await expect(ruler).toHaveAttribute('title', th.rulerNoUnit);
  await expect(reason).toBeHidden();
  await ruler.click({ force: true }); // Playwright waits for a button that is not disabled.
  await expect(reason).toHaveText(th.rulerNoUnit);
  await expect(ruler).toHaveAttribute('aria-pressed', 'false');
  await drawn(page);
  const box = (await viewer(page).locator('#viewer-paper').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(viewer(page).locator('.ruler-end').first()).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('#drawing-note')).toHaveText(th.drawingNoUnit);

  // The guess of the converter does not come back with the saved file.
  const waiting = page.waitForEvent('download');
  await page.locator('#save-file').click();
  const buffer = readFileSync(await (await waiting).path());
  await page.locator('#file-input').setInputFiles({ name: 'saved.pdf', mimeType: 'application/pdf', buffer });
  await expect(page.locator('#file-name')).toHaveText('saved.pdf');
  await page.getByRole('button', { name: th.viewPages }).click();
  await drawn(page);
  await expect(ruler).toHaveAttribute('title', th.rulerNoScale);
  await expect(reason).toBeHidden();
  await ruler.click({ force: true });
  await expect(reason).toHaveText(th.rulerNoScale);
  await page.keyboard.press('Escape');

  // The card for measuring starts with the ruler on, or with the reason.
  for (const [name, text] of [['nounit.dwg', th.rulerNoUnit], ['plan.dwg', th.rulerFirst]] as const) {
    await page.goto('/');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: th.measureDrawing, exact: true }).click();
    await (await chooser).setFiles(fixture(name));
    await expect(reason).toHaveText(text, { timeout: 20_000 });
    await expect(ruler).toHaveAttribute('aria-pressed', String(name === 'plan.dwg'));
  }
  await page.goto('/');

  // The next file has one.
  await open(page, 'plan.dwg');
  await expect(ruler).not.toHaveAttribute('aria-disabled');
  await expect(ruler).toHaveAttribute('title', '');
  await expect(reason).toBeHidden();
});

test('fits the page again when the window grows, with a line on it', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 640 });
  await open(page, 'plan.dwg');
  await viewer(page).getByRole('button', { name: th.ruler }).click();
  await drawn(page);
  const small = (await viewer(page).locator('#viewer-paper').boundingBox())!;
  await measure(page, [small.x + small.width * 0.2, small.y + small.height / 2], [small.x + small.width * 0.6, small.y + small.height / 2]);
  const before = await measured(page);
  await page.setViewportSize({ width: 1500, height: 900 });
  await drawn(page);
  const [area, paper] = [(await viewer(page).locator('#viewer-area').boundingBox())!, (await viewer(page).locator('#viewer-paper').boundingBox())!];
  expect(Math.abs(paper.x + paper.width / 2 - area.x - area.width / 2)).toBeLessThan(2);
  expect(Math.abs(paper.height - area.height)).toBeLessThan(30);
  expect(await measured(page)).toBe(before);
});

test('hides layers only on screen, each file on its own', async ({ page }) => {
  await open(page, 'plan.dwg', 'plan.dxf');
  const red = await pixels(page, 255, 0, 0);
  expect(red).toBeGreaterThan(100);
  await viewer(page).getByRole('button', { name: th.layers, exact: true }).click();
  const wall = viewer(page).getByRole('checkbox', { name: 'ผนัง' });
  await expect(viewer(page).getByRole('checkbox', { name: 'ซ่อน' })).not.toBeChecked();
  await wall.uncheck();
  await expect.poll(() => pixels(page, 255, 0, 0)).toBe(0);
  // One picture is enough while the whole page is on screen.
  await expect(viewer(page).locator('#viewer-busy')).toBeHidden();
  await expect(viewer(page).locator('#viewer-area > canvas')).toHaveCount(1);
  // The other file has a layer with the same name.
  await viewer(page).locator('#viewer-sheet').selectOption('1');
  await drawn(page);
  await expect(wall).toBeChecked();
  expect(await pixels(page, 255, 0, 0)).toBeGreaterThan(100);
  await viewer(page).locator('#viewer-sheet').selectOption('0');
  await drawn(page);
  await expect(wall).not.toBeChecked();
  expect(await pixels(page, 255, 0, 0)).toBe(0);
  await viewer(page).getByRole('button', { name: th.close, exact: true }).click();

  const waiting = page.waitForEvent('download');
  await page.locator('#save-file').click();
  const saved = readFileSync(await (await waiting).path());
  expect((await PDFDocument.load(saved)).getPageCount()).toBe(2);
  await page.locator('#file-input').setInputFiles({ name: 'saved.pdf', mimeType: 'application/pdf', buffer: saved });
  await page.locator('#ask-confirm').click({ timeout: 2000 }).catch(() => {}); // Only if it asks about the old pages.
  await expect(page.locator('#file-name')).toHaveText('saved.pdf');
  await page.getByRole('button', { name: th.viewPages }).click();
  await drawn(page);
  expect(await pixels(page, 255, 0, 0)).toBeGreaterThan(100);
  await viewer(page).getByRole('button', { name: th.layers, exact: true }).click();
  await expect(viewer(page).getByRole('checkbox', { name: 'ผนัง' })).toHaveCount(2);
  await expect(viewer(page).getByRole('checkbox', { name: 'ซ่อน' }).first()).not.toBeChecked();
});

test('works with the keyboard alone, and keeps the canvas small at any zoom', async ({ page }) => {
  await open(page, 'plan.dwg');
  await viewer(page).getByRole('button', { name: th.ruler }).focus();
  await page.keyboard.press('Enter');
  const area = viewer(page).locator('#viewer-area');
  await area.focus();
  await page.keyboard.press('Enter');
  await expect(viewer(page).locator('#ruler-result')).toHaveText(th.rulerSecond);
  for (let step = 0; step < 3; step++) await page.keyboard.press('+');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(viewer(page).locator('#ruler-label')).toBeVisible();
  for (let step = 0; step < 30; step++) await page.keyboard.press('+');
  await drawn(page);
  const sizes = await area.locator('canvas').evaluateAll(all => all.map(canvas => (canvas as HTMLCanvasElement).width * (canvas as HTMLCanvasElement).height));
  expect(sizes).toHaveLength(2);
  for (const size of sizes) expect(size).toBeLessThanOrEqual(12_100_000);
  await page.keyboard.press('0');
  await drawn(page);
  await expect(area.locator('canvas')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(viewer(page)).toBeHidden();
  await expect(page.locator('#viewer-area > canvas')).toHaveCount(0);
});

test.describe('with a finger', () => {
  test.use({ viewport: { width: 390, height: 664 }, hasTouch: true });
  test('measures one line after another, and shows every button', async ({ page }) => {
    await open(page, 'plan.dwg');
    for (const name of [th.ruler, th.layers]) await expect(viewer(page).getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
    await viewer(page).getByRole('button', { name: th.ruler }).click();
    await drawn(page);
    const box = (await viewer(page).locator('#viewer-paper').boundingBox())!;
    const tap = (x: number): Promise<void> => page.touchscreen.tap(box.x + box.width * x, box.y + box.height / 2);
    await tap(0.2);
    await tap(0.6);
    const long = await measured(page);
    await page.waitForTimeout(400);
    expect(await measured(page)).toBe(long); // The click after a touch did not start a new line.
    // A screen reader clicks without a press before it.
    await viewer(page).locator('.ruler-end').last().evaluate(end => end.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    await expect(viewer(page).locator('#ruler-result')).toHaveText(th.rulerSecond);
    await drawn(page);
    await tap(0.2);
    await expect.poll(() => measured(page)).toBeCloseTo(long, -2);
    await page.waitForTimeout(400);
    // A touch on an end starts the next line there.
    await viewer(page).locator('.ruler-end').first().tap();
    await expect(viewer(page).locator('#ruler-result')).toHaveText(th.rulerSecond);
    await drawn(page); // The page has its place again.
    await tap(0.8);
    expect(Math.abs(await measured(page) / long - 0.5)).toBeLessThan(0.02);
  });
});

test.describe('on a small screen', () => {
  test.use({ viewport: { width: 375, height: 667 } });
  test('everything has room', async ({ page }) => {
    await open(page, 'sheets.dxf');
    await viewer(page).getByRole('button', { name: th.ruler }).click();
  await drawn(page); // The page takes a little less room now.
    const { width, height } = (await viewer(page).locator('#viewer-area').boundingBox())!;
    expect(width).toBeGreaterThan(300);
    expect(height).toBeGreaterThan(200);
    expect(await viewer(page).evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
    await expect(viewer(page).getByRole('button', { name: th.close, exact: true })).toBeInViewport();
  });
});

test('keeps one picture on a screen too large for a sharp one', async ({ page }) => {
  await page.setViewportSize({ width: 5200, height: 3800 });
  await open(page, 'sheets.dxf');
  await viewer(page).locator('#viewer-sheet').selectOption('1');
  await drawn(page);
  await expect(viewer(page).locator('#viewer-area > canvas')).toHaveCount(1);
});
