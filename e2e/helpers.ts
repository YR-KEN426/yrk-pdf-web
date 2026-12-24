import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { expect, test, type Download, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import th from '../src/i18n/th.json' with { type: 'json' };

export interface TestFile { name: string; mimeType: string; buffer: Buffer }

/**
 * Opens the page before each test, and fails a test when the page logs an error, breaks the CSP or calls another site.
 * Gives the list of problems, for a test that causes one itself. An `expected` message is no problem.
 */
export function watchPage(expected?: string): string[] {
  const problems: string[] = [];
  test.beforeEach(async ({ page, baseURL }) => {
    problems.length = 0;
    page.on('console', message => { if (message.type() === 'error' && message.text() !== expected) problems.push(message.text()); });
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
  return problems;
}

export async function pdf(tag: string, count: number): Promise<TestFile> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  for (let index = 1; index <= count; index++) document.addPage([300, 400]).drawText(`${tag}${index}`, { x: 40, y: 180, size: 90, font });
  return { name: `${tag}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) };
}
export async function read(bytes: Uint8Array): Promise<string> {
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
export const bytes = async (download: Download) => new Uint8Array(readFileSync(await download.path()));
export const cells = (page: Page) => page.locator('.page');
export const tool = (page: Page, name: string) => page.locator('.toolbar').getByRole('button', { name, exact: true });
export const choose = async (page: Page, ...files: TestFile[]) => page.locator('#file-input').setInputFiles(files);
export async function save(page: Page): Promise<Download> {
  const waiting = page.waitForEvent('download');
  await page.locator('#save-file').click();
  return waiting;
}
export async function add(page: Page, ...files: TestFile[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await tool(page, th.addFiles).click();
  await (await chooser).setFiles(files);
}
