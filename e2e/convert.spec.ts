import { PDFDocument, PDFName, decodePDFRawStream, type PDFArray, type PDFRawStream } from '@cantoo/pdf-lib';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { sitePages } from '../build/page-texts';
import th from '../src/i18n/th.json' with { type: 'json' };
import en from '../src/i18n/en.json' with { type: 'json' };
import { add, bytes, cells, choose, pdf, read, save, tool, watchPage, type TestFile } from './helpers';

watchPage();

/** A picture with a red left half and a blue right half. A JPEG can carry the turn a camera wrote. */
async function picture(page: Page, name: string, width: number, height: number, orientation = 0): Promise<TestFile> {
  const jpeg = name.endsWith('.jpg');
  const data = await page.evaluate(async ({ width, height, type }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#f00';
    context.fillRect(0, 0, width / 2, height);
    context.fillStyle = '#00f';
    context.fillRect(width / 2, 0, width / 2, height);
    const blob = await new Promise<Blob>(resolve => { canvas.toBlob(made => resolve(made!), type, 0.95); });
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, { width, height, type: jpeg ? 'image/jpeg' : name.endsWith('.webp') ? 'image/webp' : 'image/png' });
  if (orientation) data.splice(2, 0, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0);
  return { name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) };
}

/** The color of a page on the screen, at a place given as parts of its width and height. */
async function color(page: Page, index: number, x: number, y: number): Promise<string> {
  await expect(cells(page).nth(index)).toHaveClass(/drawn/);
  return cells(page).nth(index).locator('canvas').evaluate((canvas: HTMLCanvasElement, at) => {
    const [red, green, blue] = canvas.getContext('2d')!.getImageData(Math.floor(at.x * canvas.width), Math.floor(at.y * canvas.height), 1, 1).data;
    return red! > 170 && green! < 90 && blue! < 90 ? 'red' : blue! > 170 && red! < 90 ? 'blue' : red! + green! + blue! > 740 ? 'white' : red! + green! + blue! < 60 ? 'black' : `${red},${green},${blue}`;
  }, { x, y });
}

const reopen = async (page: Page, content: Uint8Array): Promise<void> => {
  await page.locator('#close-file').click();
  await choose(page, { name: 'saved.pdf', mimeType: 'application/pdf', buffer: Buffer.from(content) });
  await expect(page.locator('#file-name')).toHaveText('saved.pdf');
};

test('makes a PDF from pictures, the right way up', async ({ page }) => {
  const files = [await picture(page, 'one.png', 300, 150), await picture(page, 'photo.jpg', 200, 100, 6), await picture(page, 'three.webp', 100, 100)];
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: th.imagesToPdf, exact: true }).click();
  await (await chooser).setFiles(files);
  await expect(page.getByRole('heading', { name: th.picturesTitle })).toBeFocused();
  await expect(page.locator('.file-pages')).toHaveText([th.pictureFile, th.pictureFile, th.pictureFile]);
  await page.locator('#order-paper').selectOption('match');
  await page.locator('#order-confirm').click();
  await expect(cells(page)).toHaveCount(3);
  await expect.poll(() => page.workers().length).toBe(1);
  await expect(page.locator('#unsaved')).toBeVisible();
  await expect(page.locator('#file-name')).toHaveText('one.pdf');
  const check = async () => {
    expect([await color(page, 0, 0.2, 0.5), await color(page, 0, 0.8, 0.5)]).toEqual(['red', 'blue']);
    expect([await color(page, 1, 0.5, 0.2), await color(page, 1, 0.5, 0.8)]).toEqual(['red', 'blue']); // Turned by the camera.
    expect(await color(page, 2, 0.2, 0.2)).toBe('red');
  };
  await check();
  const download = await save(page);
  expect(download.suggestedFilename()).toBe('one.pdf');
  const result = await bytes(download);
  expect((await PDFDocument.load(result)).getPages().map(({ node }) => node.MediaBox().asArray().slice(2).map(String))).toEqual([['144', '72'], ['48', '96'], ['48', '48']]);
  await reopen(page, result);
  await check();
});

test('puts a picture between the pages of a PDF, on A4', async ({ page }) => {
  await choose(page, await pdf('A', 1), await picture(page, 'wide.png', 400, 200), await pdf('B', 1));
  await expect(page.locator('#order-paper')).toBeVisible();
  await page.locator('#order-confirm').click();
  await expect(cells(page)).toHaveCount(3);
  expect(await color(page, 1, 0.02, 0.5)).toBe('white');
  expect(await color(page, 1, 0.25, 0.5)).toBe('red');
  const document = await PDFDocument.load(await bytes(await save(page)));
  expect(Math.round(document.getPage(1).getWidth())).toBe(842);
});

test('refuses a damaged picture and says which one', async ({ page }) => {
  const broken = await picture(page, 'broken.png', 100, 100);
  broken.buffer = broken.buffer.subarray(0, 60);
  await choose(page, await pdf('A', 1), broken);
  await expect(page.locator('#problem-file')).toHaveText('broken.png');
  await page.locator('#open-dialog').getByRole('button', { name: th.close, exact: true }).click();
  await expect(page.locator('#home')).toBeVisible();
  await expect.poll(() => page.workers().length).toBe(0);
});

test('saves pages as pictures, with their changes', async ({ page }) => {
  await choose(page, await pdf('A', 3));
  await cells(page).nth(1).click();
  await tool(page, th.rotateRight).click();
  await tool(page, th.exportImages).click();
  await expect(page.locator('#images-selected')).toBeChecked();
  await expect(page.locator('#images-result')).toHaveText('จะได้ 1 รูป');
  await page.locator('#images-dpi').selectOption('96');
  let waiting = page.waitForEvent('download');
  await page.locator('#images-dialog [type="submit"]').click();
  const single = await waiting;
  expect(single.suggestedFilename()).toBe('A-2.png');
  const size = async (content: Uint8Array) => page.evaluate(async data => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(data)]));
    return [bitmap.width, bitmap.height];
  }, [...content]);
  expect(await size(await bytes(single))).toEqual([533, 400]);
  await expect(page.locator('#unsaved')).toBeVisible(); // Pictures are no copy of the file.

  await tool(page, th.exportImages).click();
  await page.locator('#images-selected').uncheck();
  await page.locator('#images-kind').selectOption('jpeg');
  await expect(page.locator('#images-result')).toHaveText('จะได้ 3 รูป รวมมาใน ZIP ไฟล์เดียว');
  waiting = page.waitForEvent('download');
  await page.locator('#images-dialog [type="submit"]').click();
  const zip = await waiting;
  expect(zip.suggestedFilename()).toBe('A-รูป.zip');
  const files = unzipSync(await bytes(zip));
  expect(Object.keys(files)).toEqual(['A-1.jpg', 'A-2.jpg', 'A-3.jpg']);
  expect([...files['A-1.jpg']!.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
});

test('explains when a page is too large for the resolution', async ({ page }) => {
  const document = await PDFDocument.create();
  document.addPage([14_000, 14_000]);
  await choose(page, { name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
  await tool(page, th.exportImages).click();
  await page.locator('#images-dpi').selectOption('300');
  await page.locator('#images-dialog [type="submit"]').click();
  await expect(page.getByRole('heading', { name: th.imageTooLargeTitle })).toBeFocused();
});

test('leaves out only the pages that are too large, and says which', async ({ page }) => {
  const document = await PDFDocument.create();
  for (const side of [100, 14_000, 100]) document.addPage([side, side]);
  await choose(page, { name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
  await tool(page, th.exportImages).click();
  await page.locator('#images-dpi').selectOption('300');
  await page.locator('#images-dialog [type="submit"]').click();
  await expect(page.locator('#ask-details')).toHaveText(th.imagesSkipped.replace('{pages}', '2'));
  const waiting = page.waitForEvent('download');
  await page.locator('#ask-confirm').click();
  expect(Object.keys(unzipSync(await bytes(await waiting)))).toEqual(['plan-1.png', 'plan-3.png']);
});

test('puts several pages on a sheet, and makes a booklet', async ({ page }) => {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: th.nup, exact: true }).click();
  await (await chooser).setFiles([await pdf('A', 5)]);
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('#sheets-result')).toHaveText('จะได้ PDF 3 หน้า');
  await expect(dialog.locator('#sheets-note')).toBeHidden();
  let waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: th.sheetsConfirm }).click();
  let download = await waiting;
  expect(download.suggestedFilename()).toBe('A-หลายหน้าต่อแผ่น.pdf');
  expect(await read(await bytes(download))).toBe('A1A2 A3A4 A5');

  await cells(page).first().click();
  await tool(page, th.deletePages).click();
  await tool(page, th.makeSheets).click();
  await dialog.locator('#sheets-layout').selectOption('booklet');
  await expect(dialog.locator('#sheets-note')).toBeVisible();
  waiting = page.waitForEvent('download');
  await dialog.getByRole('button', { name: th.sheetsConfirm }).click();
  download = await waiting;
  expect(download.suggestedFilename()).toBe('A-เล่ม.pdf');
  expect(await read(await bytes(download))).toBe('A5A2 A3A4');
  await expect(page.locator('#unsaved')).toBeVisible();
});

test('puts symbols and pictures on pages, moves them, and saves them in the right place', async ({ page }) => {
  await choose(page, await pdf('A', 2));
  await cells(page).nth(0).click();
  await tool(page, th.rotateRight).click();
  await cells(page).nth(1).click();
  await tool(page, th.placeContent).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: th.placeTitle.replace('{n}', '1') })).toBeFocused();
  await expect(dialog.locator('#place-others')).toBeVisible();
  await expect(dialog.locator('#place-remove')).toBeDisabled();
  await dialog.locator('label.swatch').nth(2).click();
  await dialog.getByRole('button', { name: th.symbolDot }).click();
  const dot = dialog.getByRole('group', { name: th.symbolDot });
  await expect(dot).toBeFocused();
  for (let count = 0; count < 12; count++) await page.keyboard.press('+');

  // Drag it to a quarter of the page from the left and the top.
  const stage = (await dialog.locator('#place-stage').boundingBox())!;
  const box = (await dot.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width / 4, stage.y + stage.height / 4, { steps: 5 });
  await page.mouse.up();
  await dialog.getByRole('button', { name: th.symbolStar }).click();
  await page.keyboard.press('Delete');
  await expect(dialog.locator('.placed')).toHaveCount(1);
  await dialog.locator('#place-confirm').click();
  const check = async () => {
    for (const index of [0, 1]) {
      await expect.poll(() => color(page, index, 0.25, 0.25)).toBe('red');
      expect(await color(page, index, 0.75, 0.25)).toBe('white');
    }
  };
  await check();
  await tool(page, th.undo).click();
  await expect.poll(() => color(page, 0, 0.25, 0.25)).toBe('white');
  await tool(page, th.redo).click();
  await check();

  // It turns with the page, and can still be changed.
  await page.locator('#clear-selection').click();
  await tool(page, th.placeContent).click();
  await expect(dialog.locator('.placed')).toHaveCount(1);
  await dialog.locator('#place-cancel').click();
  await expect(page.locator('#place-dialog')).toBeHidden();
  await cells(page).nth(0).click();
  await tool(page, th.rotateRight).click();
  await expect.poll(() => color(page, 0, 0.75, 0.25)).toBe('red');
  await tool(page, th.placeContent).click();
  const [turned, frame] = [(await dot.boundingBox())!, (await dialog.locator('#place-stage').boundingBox())!];
  expect((turned.x + turned.width / 2 - frame.x) / frame.width).toBeCloseTo(0.75, 1);
  await dialog.locator('#picture-input').setInputFiles([await picture(page, 'logo.png', 200, 100)]);
  const logo = dialog.getByRole('group', { name: 'logo.png' });
  await expect(logo).toBeFocused();
  const [put, on] = [(await logo.boundingBox())!, (await dialog.locator('#place-stage').boundingBox())!];
  const [left, right] = [0.25, 0.75].map(part => (put.x + put.width * part - on.x) / on.width) as [number, number];
  const middle = (put.y + put.height * 0.7 - on.y) / on.height;
  await dialog.locator('#place-confirm').click();
  await expect.poll(() => color(page, 0, left, middle)).toBe('red');
  expect(await color(page, 0, right, middle)).toBe('blue');
  const result = await bytes(await save(page));
  await reopen(page, result);
  expect([await color(page, 0, 0.75, 0.25), await color(page, 0, left, middle), await color(page, 0, right, middle), await color(page, 1, 0.25, 0.25)]).toEqual(['red', 'red', 'blue', 'red']);
});

test('confirming without a change leaves the file as it was saved', async ({ page }) => {
  await choose(page, await pdf('A', 1));
  await tool(page, th.placeContent).click();
  await page.getByRole('button', { name: th.symbolCheck }).click();
  await page.locator('#place-confirm').click();
  await expect(page.locator('#unsaved')).toBeVisible();
  await save(page);
  await expect(page.locator('#unsaved')).toBeHidden();
  await tool(page, th.placeContent).click();
  await expect(page.locator('.placed')).toHaveCount(1);
  await page.locator('#place-confirm').click();
  await expect(page.locator('#place-dialog')).toBeHidden();
  await expect(page.locator('#unsaved')).toBeHidden();
});

test('waits for a picture that is still being read', async ({ page }) => {
  await page.addInitScript(() => {
    const read = window.createImageBitmap.bind(window) as (...all: unknown[]) => Promise<ImageBitmap>;
    window.createImageBitmap = (async (...all: unknown[]) => { await new Promise(resolve => { setTimeout(resolve, 600); }); return read(...all); }) as typeof createImageBitmap;
  });
  await page.reload();
  await choose(page, await pdf('A', 1));
  await tool(page, th.placeContent).click();
  await expect(page.locator('#place-confirm')).toBeEnabled();
  await page.locator('#picture-input').setInputFiles([await picture(page, 'logo.png', 200, 100)]);
  await expect(page.locator('#place-confirm')).toBeDisabled();
  // It counts as work already.
  await page.locator('#place-cancel').click();
  await expect(page.locator('#ask-dialog')).toContainText(th.discardEditTitle);
  await page.locator('#ask-cancel').click();
  await page.locator('#place-confirm').click(); // Waits until it can be clicked.
  await expect(page.locator('#place-dialog')).toBeHidden();
  await expect(page.locator('#unsaved')).toBeVisible();
});

test('says so when a picture cannot be put on the page', async ({ page }) => {
  await choose(page, await pdf('A', 1));
  await tool(page, th.placeContent).click();
  await expect(page.locator('#place-confirm')).toBeEnabled();
  await page.locator('#picture-input').setInputFiles([{ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('no picture') }]);
  await expect(page.locator('#place-alert')).toHaveText(th.pictureUnreadable);
  await page.keyboard.press('Escape');
  await expect(page.locator('#place-dialog')).toBeHidden();
  await expect(page.locator('#unsaved')).toBeHidden();
});

test('new screens fit a phone in both languages', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await choose(page, await pdf('A', 2));
  await expect(cells(page)).toHaveCount(2);
  await add(page, await picture(page, 'p.png', 40, 20));
  await expect(page.locator('#order-dialog')).toBeVisible();
  await page.locator('#order-confirm').click();
  await expect(cells(page)).toHaveCount(3);
  for (const [language, text] of [['TH', th], ['EN', en]] as const) {
    await page.getByRole('link', { name: language, exact: true }).click();
    for (const name of [text.makeSheets, text.exportImages, text.placeContent, text.addText, text.watermark, text.edgesShort, text.signatureTool, text.stampTool]) {
      await tool(page, name).click();
      if (name === text.signatureTool) await expect(page.locator('#signature-dialog')).toBeVisible();
      if (name === text.stampTool) await expect(page.locator('#stamp-dialog')).toBeVisible();
      const dialog = page.getByRole('dialog');
      await expect(dialog.last()).toBeVisible();
      expect(await dialog.last().evaluate(element => element.scrollWidth <= element.clientWidth && element.getBoundingClientRect().right <= 320)).toBe(true);
      while (await dialog.count()) await page.keyboard.press('Escape');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});

test('puts the same size on paper on pages with other units', async ({ page }) => {
  const document = await PDFDocument.create();
  document.addPage([300, 400]);
  document.addPage([150, 200]).node.set(PDFName.of('UserUnit'), document.context.obj(2));
  await choose(page, { name: 'units.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
  await page.locator('#select-all').click();
  await tool(page, th.placeContent).click();
  await page.locator('#place-dialog').getByRole('button', { name: th.symbolDot }).click();
  await page.locator('#place-confirm').click();
  const saved = await PDFDocument.load(await bytes(await save(page)));
  const [first, second] = saved.getPages().map(({ node }) => {
    const parts = node.Contents() as PDFArray;
    const text = new TextDecoder('latin1').decode(decodePDFRawStream(saved.context.lookup(parts.get(parts.size() - 1)) as PDFRawStream).decode());
    return Number([...text.matchAll(/([\d.]+) 0 0 \1 /g)].at(-1)![1]);
  });
  expect(first! / second!).toBeCloseTo(2, 3);
});

test('leaves nothing in the browser but the language and the theme', async ({ page, context }) => {
  await choose(page, await pdf('A', 3), await picture(page, 'secret-name.png', 40, 20));
  await page.locator('#order-confirm').click();
  await expect(cells(page)).toHaveCount(4);
  await page.getByRole('link', { name: 'EN', exact: true }).click();
  await page.locator('#theme-button').click();
  await tool(page, en.placeContent).click();
  await page.getByRole('button', { name: en.symbolCheck }).click();
  await page.locator('#place-confirm').click();
  for (const [name, dialog] of [[en.makeSheets, '#sheets-dialog'], [en.exportImages, '#images-dialog']] as const) {
    await tool(page, name).click();
    const download = page.waitForEvent('download');
    await page.locator(`${dialog} [type="submit"]`).click();
    await download;
  }
  await tool(page, en.splitFile).click();
  await page.locator('#split-ranges').fill('1-2, 3');
  const split = page.waitForEvent('download');
  await page.locator('#split-dialog [type="submit"]').click();
  await split;
  const saved = page.waitForEvent('download');
  await page.locator('#save-file').click();
  await saved;
  const kept = await page.evaluate(async () => ({
    local: Object.keys(localStorage).sort(), session: sessionStorage.length, cookie: document.cookie,
    databases: await indexedDB.databases?.().then(all => all.length) ?? 0,
    caches: 'caches' in window ? (await caches.keys()).length : 0,
    workers: 'serviceWorker' in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0,
  }));
  expect(kept).toEqual({ local: ['language', 'theme'], session: 0, cookie: '', databases: 0, caches: 0, workers: 0 });
  expect(await context.cookies()).toEqual([]);
  expect(page.url()).toMatch(/^http:\/\/127\.0\.0\.1:4173\/en\/$/);
  expect(await page.title()).toBe(sitePages[0]!.texts.en.title);
});

test('moves a small symbol from anywhere on it, and sizes it by its corner', async ({ page }) => {
  const document = await PDFDocument.create();
  document.addPage([595, 842]);
  await choose(page, { name: 'A4.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
  const symbol = page.locator('.placed');
  const box = async () => (await symbol.boundingBox())!;
  const drag = async (x: number, y: number, right: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + right, y + 20, { steps: 5 });
    await page.mouse.up();
  };
  for (const size of [{ width: 1366, height: 850 }, { width: 390, height: 800 }]) {
    await page.setViewportSize(size);
    await tool(page, th.placeContent).click();
    await page.locator('[data-symbol="check"]').click();
    expect((await box()).width).toBeLessThan(20);
    // Also from just outside it.
    for (const [part, right] of [[-0.2, 30], [0.1, -30], [0.5, 30], [0.6, -30]] as const) {
      const from = await box();
      await drag(from.x + from.width * part, from.y + from.height * part, right);
      const to = await box();
      expect([to.x - from.x, to.y - from.y, to.width].map(Math.round)).toEqual([right, 20, Math.round(from.width)]);
    }
    const before = await box();
    const handle = (await symbol.locator('.placed-handle').boundingBox())!;
    const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 30, y + 30, { steps: 5 });
    // The handle stays under the pointer. A part of a pixel at the start counts several times at the end.
    const held = (await symbol.locator('.placed-handle').boundingBox())!;
    expect(Math.abs(held.x - handle.x - 30)).toBeLessThan(5);
    expect(Math.abs(held.y - handle.y - 30)).toBeLessThan(5);
    await page.mouse.up();
    const after = await box();
    expect(Math.abs(after.width - before.width - 60)).toBeLessThan(10);
    // From the edge of the handle it does not shrink on the way out.
    await page.mouse.move(after.x + after.width - 12, after.y + after.height - 12);
    await page.mouse.down();
    await page.mouse.move(after.x + after.width - 10, after.y + after.height - 10);
    await page.mouse.up();
    expect((await box()).width).toBeGreaterThan(after.width);
    // Large enough now: the handle is on the corner itself.
    const rest = (await symbol.locator('.placed-handle').boundingBox())!;
    expect(Math.abs(rest.x + rest.width / 2 - (await box()).x - (await box()).width)).toBeLessThan(2);
    await page.locator('#place-cancel').click();
    await page.locator('#ask-confirm').click();
    await expect(page.locator('#place-dialog')).toBeHidden();
  }
});

test('keeps the handle of a small symbol in reach at the edge, and its neighbor free', async ({ page }) => {
  await choose(page, await pdf('A', 1));
  await tool(page, th.placeContent).click();
  await page.locator('[data-symbol="check"]').click();
  await page.locator('[data-symbol="cross"]').click();
  const [first, second] = [page.locator('.placed').first(), page.locator('.placed').nth(1)];
  const box = async (item = second) => (await item.boundingBox())!;
  // The second one is chosen, and lies partly over the first.
  const [one, two] = [await box(first), await box()];
  await page.mouse.move(two.x - 3, two.y - 3);
  await page.mouse.down();
  await page.mouse.move(two.x - 33, two.y - 3, { steps: 5 });
  await page.mouse.up();
  expect([Math.round((await box(first)).x - one.x), Math.round((await box()).x - two.x)]).toEqual([-30, 0]);
  await second.focus();
  for (const key of ['ArrowRight', 'ArrowDown']) for (let count = 0; count < 120; count++) await page.keyboard.press(key);
  const stage = (await page.locator('#place-stage').boundingBox())!;
  await second.locator('.placed-handle').scrollIntoViewIfNeeded();
  const handle = (await second.locator('.placed-handle').boundingBox())!;
  const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
  const now = (await page.locator('#place-stage').boundingBox())!;
  expect(handle.x + handle.width).toBeLessThanOrEqual(now.x + stage.width + 1);
  expect(handle.y + handle.height).toBeLessThanOrEqual(now.y + stage.height + 1);
  const before = await box();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 20, y - 20, { steps: 5 });
  await page.mouse.up();
  expect((await box()).width).toBeGreaterThan(before.width * 1.5);
});

test('sizes two things with two fingers, and each handle keeps its place until its own finger lifts', async ({ browser, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium lets a test send real touches.');
  const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 800, height: 800 }, locale: 'th-TH' });
  const page = await context.newPage();
  await page.goto('/');
  const document = await PDFDocument.create();
  document.addPage([595, 842]);
  await choose(page, { name: 'A4.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
  await tool(page, th.placeContent).click();
  await page.locator('[data-symbol="check"]').click();
  for (let count = 0; count < 10; count++) await page.keyboard.press('ArrowLeft');
  await page.locator('[data-symbol="cross"]').click();
  const [first, second] = [page.locator('.placed').first(), page.locator('.placed').nth(1)];
  const middle = async (item: typeof first) => {
    const box = (await item.locator('.placed-handle').boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const grip = (item: typeof first) => item.evaluate((element: HTMLElement) => element.style.getPropertyValue('--grip'));
  const client = await context.newCDPSession(page);
  const touch = (type: string, ...points: { x: number; y: number; id: number }[]) => client.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });
  await first.focus();
  const one = { ...await middle(first), id: 1 };
  await touch('touchStart', one);
  // The handle of the second shows once it is chosen, which a finger on it does.
  await second.focus();
  const two = { ...await middle(second), id: 2 };
  await touch('touchStart', one, two);
  const start = await grip(second);
  await touch('touchMove', { ...one, x: one.x + 10, y: one.y + 10 }, { ...two, x: two.x + 10, y: two.y + 10 });
  await touch('touchEnd', { ...one, x: one.x + 10, y: one.y + 10 });
  await expect.poll(() => grip(first)).not.toBe('4px');
  const width = async () => (await second.boundingBox())!.width;
  const before = await width();
  await touch('touchMove', { ...two, x: two.x + 25, y: two.y + 25 });
  await expect.poll(width).toBeGreaterThan(before + 10); // The move has arrived.
  expect(await grip(second)).toBe(start);
  await touch('touchEnd');
  await expect.poll(() => grip(second)).not.toBe(start);
  await context.close();
});

test('grows a small symbol pulled by its very corner, and a second finger on it changes nothing', async ({ browser, baseURL, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium lets a test send real touches.');
  const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 800, height: 800 }, locale: 'th-TH' });
  const page = await context.newPage();
  await page.goto('/');
  const document = await PDFDocument.create();
  document.addPage([595, 842]);
  await choose(page, { name: 'A4.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
  await tool(page, th.placeContent).click();
  await page.locator('[data-symbol="check"]').click();
  const symbol = page.locator('.placed');
  const box = async () => (await symbol.boundingBox())!;
  const grip = () => symbol.evaluate((element: HTMLElement) => element.style.getPropertyValue('--grip'));
  const old = await box();
  const corner = { x: old.x + old.width - 1, y: old.y + old.height - 1 };
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + 2, corner.y + 2);
  await page.mouse.up();
  const small = await box();
  expect(small.width).toBeGreaterThan(old.width + 2);
  expect(small.width).toBeLessThan(old.width + 6);
  const handle = (await symbol.locator('.placed-handle').boundingBox())!;
  const [one, two] = [{ x: handle.x + 10, y: handle.y + 10, id: 1 }, { x: handle.x + 20, y: handle.y + 20, id: 2 }];
  const client = await context.newCDPSession(page);
  const touch = (type: string, ...points: { x: number; y: number; id: number }[]) => client.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });
  const start = await grip();
  await touch('touchStart', one);
  await touch('touchStart', one, two);
  await touch('touchEnd', two);
  await touch('touchMove', { ...one, x: one.x + 20, y: one.y + 20 });
  await expect.poll(async () => (await box()).width).toBeGreaterThan(small.width + 30);
  expect(await grip()).toBe(start);
  await touch('touchEnd');
  await expect.poll(grip).not.toBe(start);
  await context.close();
});
