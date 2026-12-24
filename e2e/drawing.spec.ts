import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync, truncateSync, writeFileSync } from 'node:fs';
import th from '../src/i18n/th.json' with { type: 'json' };
import { read, watchPage } from './helpers';

const problems = watchPage();
// Invented drawings made with ACadSharp: a rectangle of 6 by 4 metres with Thai and Latin texts, and a layer that is off.
const fixture = (name: string): string => `tests/fixtures/${name}`;
const choose = (page: Page, ...files: string[]) => page.locator('#file-input').setInputFiles(files);
const problem = (page: Page) => page.locator('#open-dialog [data-panel=problem]');

for (const name of ['plan.dwg', 'plan.dxf', 'plan-binary.dxf']) {
  test(`opens ${name} and saves it as a PDF with its texts and layers`, async ({ page }) => {
    // The page's CSP does not cover a worker, so the converter must do without requests of its own.
    await page.route('**/assets/cad-worker*.js', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts']) self[name] = () => { throw new Error('request in worker'); };\n${await response.text()}` });
    });
    await choose(page, fixture(name));
    await expect(page.locator('#file-name')).toHaveText(name);
    // It opens to be looked at first.
    await page.locator('#viewer-close').click();
    const waiting = page.waitForEvent('download');
    await page.locator('#save-file').click();
    const download = await waiting;
    expect(download.suggestedFilename()).toBe(name.replace(/\.\w+$/, '.pdf'));
    const bytes = readFileSync(await download.path());
    const text = await read(bytes);
    for (const part of ['ห้องนั่งเล่น ที่ ปู่ ญี่ปุ่น', 'LIVING ROOM', 'Ø50 ±0.00 45°']) expect(text).toContain(part);
    const { catalog } = await PDFDocument.load(bytes);
    const layers = catalog.lookup(PDFName.of('OCProperties'))!.toString();
    expect(layers).toContain('/OFF');
    // Without the scale nothing can be measured later on.
    expect((await PDFDocument.load(bytes)).getPage(0).node.has(PDFName.of('VP'))).toBe(true);
  });
}

test('says why a drawing does not open, with its size, and keeps the open file', async ({ page }, info) => {
  await choose(page, fixture('plain.pdf'));
  await expect(page.locator('#file-name')).toHaveText('plain.pdf');
  const old = info.outputPath('old.dwg');
  writeFileSync(old, 'AC1009 and the rest');
  const damaged = info.outputPath('damaged.dwg');
  writeFileSync(damaged, readFileSync(fixture('plan.dwg')).subarray(0, 900));
  const other = info.outputPath('other.dwg');
  writeFileSync(other, 'not a drawing at all');
  const large = info.outputPath('large.dwg');
  writeFileSync(large, readFileSync(fixture('plan.dwg')));
  truncateSync(large, 21 * 1024 * 1024);
  for (const [file, title, detail] of [
    [old, th.oldDrawingTitle, th.oldDrawingDetail],
    [damaged, th.drawingTitle, th.drawingDetail],
    [other, th.drawingTitle, th.drawingDetail],
    [large, th.drawingTooLargeTitle, th.drawingTooLargeDetail],
  ] as const) {
    await choose(page, file);
    await expect(problem(page).getByRole('heading', { name: title })).toBeVisible();
    await expect(problem(page)).toContainText(detail);
    if (file === large) await expect(problem(page)).toContainText('large.dwg · 21.0 MB');
    await problem(page).getByRole('button', { name: th.close, exact: true }).click();
    await expect(page.locator('#file-name')).toHaveText('plain.pdf');
  }
});

test('names the size limits before a file is chosen, and loads the converter only for a drawing', async ({ page }) => {
  await expect(page.locator('.limits')).toBeVisible();
  await expect(page.locator('.limits')).toHaveText(th.sizeLimits);
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await choose(page, fixture('plain.pdf'));
  await expect(page.locator('#file-name')).toHaveText('plain.pdf');
  expect(requests.filter(url => /cad-worker|dotnet|ACadSharp/i.test(url))).toEqual([]);
});

test('stops a conversion, and explains a converter that does not load', async ({ page }) => {
  let release = (): void => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/ACadSharp*.wasm', async route => { await held; await route.abort().catch(() => {}); });
  await choose(page, fixture('plan.dwg'));
  await expect(page.getByRole('heading', { name: th.loadingDrawing })).toBeFocused();
  await expect.poll(() => page.workers().length).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#open-dialog')).toBeHidden();
  await expect.poll(() => page.workers().length).toBe(0);
  release();
  await choose(page, fixture('plan.dwg'));
  await expect(problem(page).getByRole('heading', { name: th.connectionTitle })).toBeVisible();
  problems.splice(0, problems.length, ...problems.filter(text => !/ERR_FAILED|Failed to load|Load failed|cancelled|NS_ERROR/i.test(text))); // The browser logs the failed request.
});
