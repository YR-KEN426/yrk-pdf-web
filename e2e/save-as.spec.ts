import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import th from '../src/i18n/th.json' with { type: 'json' };
import { bytes, cells, pdf, read, save, tool, watchPage } from './helpers';

// WebKit logs this for a chosen file that changed on the disk.
watchPage('Failed to load resource');

const saveAs = (page: Page) => page.locator('#save-as');
const ask = (page: Page) => page.locator('#ask-dialog');

interface Choice { path?: string; fail?: boolean; active?: boolean; hold?: Promise<void> }

/** Stands in for the window of the browser. Like the real one it may empty the chosen file at once. The files are real ones on the disk. */
async function withPicker(page: Page, choice: Choice): Promise<{ names: string[] }> {
  const names: string[] = [];
  await page.exposeFunction('chooseFile', (name: string) => {
    names.push(name);
    if (!choice.path) return false;
    writeFileSync(choice.path, '');
    return true;
  });
  await page.exposeFunction('writeFile', async (data: number[]) => {
    await choice.hold;
    if (choice.fail) return false;
    writeFileSync(choice.path!, Uint8Array.from(data));
    return true;
  });
  await page.addInitScript(active => {
    const tools = window as unknown as { chooseFile(name: string): Promise<boolean>; writeFile(data: number[]): Promise<boolean>; showSaveFilePicker: unknown };
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: active } });
    tools.showSaveFilePicker = async ({ suggestedName }: { suggestedName: string }) => {
      if (!await tools.chooseFile(suggestedName)) throw new DOMException('cancelled', 'AbortError');
      let size = 0;
      return {
        getFile: async () => ({ size }),
        createWritable: async () => ({
          write: async (blob: Blob) => {
            if (!await tools.writeFile([...new Uint8Array(await blob.arrayBuffer())])) throw new DOMException('full', 'QuotaExceededError');
            size = blob.size;
          },
          close: async () => {},
          abort: async () => {},
        }),
      };
    };
  }, choice.active ?? true);
  await page.reload();
  return { names };
}

/** Puts files on the disk and opens them, in this order. */
async function open(page: Page, output: (name: string) => string, ...tags: string[]): Promise<string[]> {
  const paths = await Promise.all(tags.map(async tag => {
    const path = output(`${tag}.pdf`);
    writeFileSync(path, (await pdf(tag, 2)).buffer);
    return path;
  }));
  await page.locator('#file-input').setInputFiles(paths);
  if (tags.length > 1) await page.locator('#order-confirm').click();
  await expect(cells(page)).toHaveCount(2 * tags.length);
  return paths;
}

test('writes over the open file, and every page can still be saved and brought back', async ({ page }, info) => {
  const choice: Choice = {};
  const { names } = await withPicker(page, choice);
  const [, second] = await open(page, name => info.outputPath(name), 'A', 'B');
  // The pages of B are gone from the list, but undo needs its file.
  await cells(page).nth(2).click();
  await cells(page).nth(3).click();
  await tool(page, th.deletePages).click();
  await expect(cells(page)).toHaveCount(2);
  choice.path = second;
  await saveAs(page).click();
  await expect(page.locator('#save-status')).toHaveText(th.savedAs);
  await expect(page.locator('#unsaved')).toBeHidden();
  expect(names).toEqual(['A-แก้ไข.pdf']);
  expect(await read(readFileSync(second!))).toBe('A1 A2');
  await tool(page, th.undo).click();
  await expect(cells(page)).toHaveCount(4);
  expect(await read(await bytes(await save(page)))).toBe('A1 A2 B1 B2');
});

test('changes nothing on the page while the file is made', async ({ page }, info) => {
  const choice: Choice = {};
  await withPicker(page, choice);
  [choice.path] = await open(page, name => info.outputPath(name), 'A');
  let release = (): void => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/assets/save-*.js', async route => { await held; await route.continue(); });
  await cells(page).first().click();
  await tool(page, th.deletePages).click();
  await saveAs(page).click();
  await expect(page.locator('#save-status')).toHaveText(th.saving);
  await page.keyboard.press('Control+z');
  await expect(page.locator('#workspace')).toHaveJSProperty('inert', true);
  await expect(cells(page)).toHaveCount(1);
  release();
  await expect(page.locator('#save-status')).toHaveText(th.savedAs);
  expect(await read(readFileSync(choice.path!))).toBe('A2');
  await page.keyboard.press('Control+z');
  await expect(cells(page)).toHaveCount(2);
});

test('writes nothing when the user cancels', async ({ page }, info) => {
  await withPicker(page, {});
  let downloads = 0;
  page.on('download', () => downloads++);
  const [path] = await open(page, name => info.outputPath(name), 'A');
  await cells(page).first().click();
  await tool(page, th.rotateRight).click();
  await saveAs(page).click();
  await expect(saveAs(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#save-status')).toHaveText('');
  await expect(page.locator('#unsaved')).toBeVisible();
  expect(await read(readFileSync(path!))).toBe('A1 A2');
  expect(downloads).toBe(0);
});

test('notices a change by another program, also after a cancel or a copy elsewhere', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'Only Chromium has the real picker, and others may still read a changed file.');
  const choice: Choice = {};
  const { names } = await withPicker(page, choice);
  const [path] = await open(page, name => info.outputPath(name), 'A');
  await saveAs(page).click();
  await expect.poll(() => names.length).toBe(1);
  await expect(saveAs(page)).not.toHaveAttribute('aria-disabled', 'true');
  mkdirSync(info.outputPath('copies'));
  for (const [count, name] of ['new.pdf', 'copies/A.pdf'].entries()) {
    choice.path = info.outputPath(name);
    await saveAs(page).click();
    await expect.poll(() => names.length).toBe(count + 2);
    await expect(saveAs(page)).not.toHaveAttribute('aria-disabled', 'true');
    expect(await read(readFileSync(choice.path))).toBe('A1 A2');
  }
  const other = (await pdf('Other', 3)).buffer;
  writeFileSync(path!, other);
  choice.path = path;
  await saveAs(page).click();
  await expect(ask(page).getByRole('heading', { name: th.unreadableTitle })).toBeVisible();
  expect(names).toHaveLength(3);
  expect(readFileSync(path!).equals(other)).toBe(true);
});

test('downloads the file when the chosen place cannot be written', async ({ page }, info) => {
  const choice: Choice = { fail: true };
  await withPicker(page, choice);
  [choice.path] = await open(page, name => info.outputPath(name), 'A');
  const waiting = page.waitForEvent('download');
  await saveAs(page).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('A-แก้ไข.pdf');
  expect(await read(await bytes(download))).toBe('A1 A2');
  await expect(ask(page).getByRole('heading', { name: th.saveAsFailed })).toBeVisible();
  await ask(page).getByRole('button', { name: th.close, exact: true }).click();
  // The file on the disk is empty now, and a download can be blocked. So the work still counts as unsaved.
  await expect(page.locator('#unsaved')).toBeVisible();
  expect(await read(await bytes(await save(page)))).toBe('A1 A2');
  await expect(page.locator('#unsaved')).toBeHidden();
});

test('changes nothing on the page while the chosen file is written', async ({ page }, info) => {
  let release = (): void => {};
  const choice: Choice = { hold: new Promise(resolve => { release = resolve; }) };
  await withPicker(page, choice);
  [choice.path] = await open(page, name => info.outputPath(name), 'A');
  await cells(page).first().click();
  await tool(page, th.deletePages).click();
  await expect(cells(page)).toHaveCount(1);
  await saveAs(page).click();
  await expect.poll(() => readFileSync(choice.path!).length).toBe(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('#workspace')).toHaveJSProperty('inert', true);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['%PDF-'], 'B.pdf', { type: 'application/pdf' }));
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, cancelable: true }));
  });
  await expect(page.locator('#open-dialog')).toBeHidden();
  await expect(cells(page)).toHaveCount(1);
  await expect(page.locator('#unsaved')).toBeVisible();
  release();
  await expect(page.locator('#save-status')).toHaveText(th.savedAs);
  await expect(page.locator('#workspace')).toHaveJSProperty('inert', false);
  await expect(page.locator('#unsaved')).toBeHidden();
  await expect(saveAs(page)).toBeFocused();
  expect(await read(readFileSync(choice.path!))).toBe('A2');
});

test('asks for a new click when the file took too long', async ({ page }, info) => {
  const choice: Choice = { active: false };
  const { names } = await withPicker(page, choice);
  await open(page, name => info.outputPath(name), 'A');
  await saveAs(page).click();
  await expect(ask(page).getByRole('heading', { name: th.saveAsReady })).toBeVisible();
  await ask(page).getByRole('button', { name: th.cancel, exact: true }).click();
  await expect(saveAs(page)).not.toHaveAttribute('aria-disabled', 'true');
  expect(names).toEqual([]);
  choice.path = info.outputPath('new.pdf');
  await saveAs(page).click();
  await ask(page).getByRole('button', { name: th.saveAsChoose }).click();
  await expect(page.locator('#save-status')).toHaveText(th.savedAs);
  expect(await read(readFileSync(choice.path))).toBe('A1 A2');
});

test('has no such button where the browser cannot do it', async ({ page }, info) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }); });
  await page.reload();
  await open(page, name => info.outputPath(name), 'A');
  await expect(saveAs(page)).toBeHidden();
  await expect(page.locator('#save-file')).toBeVisible();
});
