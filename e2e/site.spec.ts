import { expect, test } from '@playwright/test';
import { CSP } from '../build/csp';
import { sitePages } from '../build/page-texts';
import { address, languages } from '../build/site-pages';
import th from '../src/i18n/th.json' with { type: 'json' };
import en from '../src/i18n/en.json' with { type: 'json' };
import { cells, choose, pdf } from './helpers';

const home = sitePages[0]!.texts;
const addresses = sitePages.flatMap(page => languages.map(language => address(page.path, language)));

test('production pages load without external requests or policy violations', async ({ page, baseURL }) => {
  const errors: string[] = [];
  const external: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (new URL(request.url()).origin !== baseURL) external.push(request.url());
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', event => {
      console.error(event.effectiveDirective);
    });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(th.headline + th.headlineEnd);
  await expect(page.getByText(th.name, { exact: true })).toBeVisible();
  for (const path of [...addresses, '/privacy/', '/en/privacy/', '/licenses.html']) {
    await page.goto(path);
    expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toBe(CSP);
    expect(await page.locator('head').evaluate(head => {
      const children = [...head.children];
      return children[0]?.matches('meta[charset]') && children[1]?.matches('meta[http-equiv="Content-Security-Policy"]');
    })).toBe(true);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(path === '/licenses.html' ? 1 : 0);
  }
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

for (const [kind, directive] of [
  ['fetch', 'connect-src'], ['image', 'img-src'], ['script', 'script-src-elem'],
  ['iframe', 'frame-src'],
] as const) {
  test(`CSP blocks external ${kind}`, async ({ page }) => {
    const external: string[] = [];
    await page.route('https://blocked.invalid/**', async route => {
      external.push(route.request().url());
      await route.abort();
    });
    await page.goto('/');
    const violations = await page.evaluate(async kind => {
      const url = 'https://blocked.invalid/resource';
      return new Promise<{ blocked: string; directive: string; disposition: string }>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('No CSP violation event')), 5000);
        document.addEventListener('securitypolicyviolation', event => {
          if (!event.blockedURI.startsWith('https://blocked.invalid')) return;
          clearTimeout(timeout);
          resolve({ blocked: event.blockedURI, directive: event.effectiveDirective, disposition: event.disposition });
        });
        if (kind === 'fetch') void fetch(url).catch(() => {});
        else {
          const element = document.createElement(kind === 'image' ? 'img' : kind);
          element.setAttribute('src', url);
          document.body.append(element);
        }
      });
    }, kind);
    expect(violations.blocked).toContain('https://blocked.invalid');
    expect(violations.disposition).toBe('enforce');
    expect([directive, ...(kind === 'script' ? ['script-src'] : [])]).toContain(violations.directive);
    expect(external).toEqual([]);
  });
}

test('external workers are denied and CSP enforces worker-src', async ({ page }) => {
  const external: string[] = [];
  await page.route('https://blocked.invalid/**', async route => {
    external.push(route.request().url());
    await route.abort();
  });
  await page.goto('/');
  const violations = await page.evaluate(async () => {
    // Browsers can reject a cross-origin Worker with SecurityError before CSP.
    const denied = new Promise<boolean>(resolve => {
      try {
        const worker = new Worker('https://blocked.invalid/worker.js');
        worker.addEventListener('error', () => { worker.terminate(); resolve(true); });
        worker.addEventListener('message', () => { worker.terminate(); resolve(false); });
      } catch (error) {
        resolve(error instanceof DOMException && error.name === 'SecurityError');
      }
    });
    const blob = URL.createObjectURL(new Blob(['postMessage("unexpected")'], { type: 'text/javascript' }));
    try {
      const violation = new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('No worker-src violation')), 5000);
        document.addEventListener('securitypolicyviolation', event => {
          if (event.effectiveDirective === 'worker-src' && event.blockedURI.startsWith('blob')) {
            clearTimeout(timeout);
            resolve(event.disposition);
          }
        });
      });
      try { new Worker(blob); } catch { /* Policy may throw synchronously. */ }
      return { denied: await denied, disposition: await violation };
    } finally {
      URL.revokeObjectURL(blob);
    }
  });
  expect(violations).toEqual({ denied: true, disposition: 'enforce' });
  expect(external).toEqual([]);
});

test('switches language and remembers the selection', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'th');
  await expect(page.getByText(th.description)).toBeVisible();
  await page.getByRole('link', { name: 'EN', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle(home.en.title);
  await expect(page.getByText(en.description)).toBeVisible();
  await page.reload();
  await expect(page.getByText(en.description)).toBeVisible();
  await expect(page.locator('.brand-mark')).toHaveCount(1);
  await expect(page.locator('.brand')).toHaveText(en.name); // The mark is a drawing, not a letter.
  await page.getByRole('link', { name: 'TH', exact: true }).click();
  await expect(page).toHaveTitle(home.th.title);
  await page.reload();
  await expect(page.getByText(th.description)).toBeVisible();
});

test.describe('English browser locale', () => {
  test.use({ locale: 'en-US' });
  const offer = 'This page is also in English.';

  test('gets the page it asked for, and hears about the English one', async ({ page }) => {
    await page.goto('/merge-pdf/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'th');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('รวมไฟล์ PDF');
    await expect(page.getByText(offer)).toBeVisible();
    await page.getByRole('link', { name: 'View in English' }).click();
    await expect(page).toHaveURL('/en/merge-pdf/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Merge PDF files');
    await expect(page.getByText(offer)).toHaveCount(0);
    // The home page follows the choice, and choosing Thai again ends it.
    await page.goto('/#tools');
    await expect(page).toHaveURL('/en/#tools');
    await page.getByRole('link', { name: 'TH', exact: true }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByText(offer)).toBeHidden();
    await page.reload();
    await expect(page.getByText(th.description)).toBeVisible();
  });

  test('works with an invalid stored language and without storage', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('language', 'invalid'));
    await page.goto('/');
    await expect(page.getByText(offer)).toBeVisible();
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage unavailable'); } });
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'th');
    await expect(page.getByText(offer)).toBeVisible();
    await page.goto('/en/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

test('every page names itself and its other language for search engines', async ({ page, request }) => {
  const seen = new Set<string>();
  for (const { path, texts } of sitePages) {
    for (const language of languages) {
      // As a search engine first gets it, before any script runs.
      const html = await (await request.get(address(path, language))).text();
      expect(html).toContain(`<html lang="${language}">`);
      expect(html).toContain(`<title>${texts[language].title}</title>`);
      expect(html).not.toContain('<!-- page:');
      await page.goto(address(path, language));
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(page.locator('h1:visible')).toHaveCount(1);
      const links = await page.locator('link[rel="canonical"], link[rel="alternate"]').evaluateAll(all => all.map(link => [link.getAttribute('hreflang'), link.getAttribute('href')]));
      const at = (code: 'th' | 'en') => `https://pdfweb.yrklab.com${address(path, code)}`;
      expect(links).toEqual([[null, at(language)], ['th', at('th')], ['en', at('en')], ['x-default', at('en')]]);
      JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);
      for (const text of [texts[language].title, texts[language].description]) {
        expect(seen.has(text), text).toBe(false);
        seen.add(text);
      }
    }
  }
});

test('the sitemap lists pages that exist, and robots.txt and llms.txt point to them', async ({ request }) => {
  const read = async (path: string) => { const response = await request.get(path); expect(response.status(), path).toBe(200); return response.text(); };
  const listed = [...(await read('/sitemap.xml')).matchAll(/<loc>https:\/\/pdfweb\.yrklab\.com([^<]+)<\/loc>/g)].map(match => match[1]!);
  expect(listed.sort()).toEqual([...addresses, '/privacy/', '/en/privacy/'].sort());
  for (const path of listed) expect(await read(path)).toContain(`<link rel="canonical" href="https://pdfweb.yrklab.com${path}">`);
  expect(await read('/robots.txt')).toContain('Sitemap: https://pdfweb.yrklab.com/sitemap.xml');
  const linked = [...(await read('/llms.txt')).matchAll(/\(https:\/\/pdfweb\.yrklab\.com([^)]+)\)/g)].map(match => match[1]!);
  for (const path of listed) if (!['/', '/en/'].includes(path)) expect(linked).toContain(path);
  for (const path of linked) expect([...listed, '/']).toContain(path);
});

test('the button of a tool page opens that tool', async ({ page }) => {
  for (const [path, dialog] of [['/en/split-pdf/', '#split-dialog'], ['/sign-pdf/', '#signature-dialog'], ['/certified-copy-stamp/', '#stamp-dialog']] as const) {
    await page.goto(path);
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#choose-files').click();
    await (await chooser).setFiles([await pdf('A', 3)]);
    await expect(page.locator(dialog), path).toBeVisible();
  }
});

test('changing the language keeps the open file, and the page behind it changes too', async ({ page }) => {
  await page.goto('/merge-pdf/');
  await choose(page, await pdf('A', 2));
  await expect(cells(page)).toHaveCount(2);
  await page.getByRole('link', { name: 'EN', exact: true }).click();
  await expect(page).toHaveURL('/en/merge-pdf/');
  await expect(page).toHaveTitle(sitePages.find(({ path }) => path === 'merge-pdf/')!.texts.en.title);
  await expect(cells(page)).toHaveCount(2);
  await page.getByRole('button', { name: en.closeFile }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Merge PDF files');
  await expect(page.getByRole('heading', { name: 'How to do it' })).toBeVisible();
  await expect(page.locator('#home')).not.toContainText('วิธีใช้');
  await expect(page.locator('#choose-files')).toBeFocused();
});

test('offline, the parts that stay in the old language say so, and a second click changes them', async ({ page, context }) => {
  await page.goto('/merge-pdf/');
  await choose(page, await pdf('A', 1));
  await expect(cells(page)).toHaveCount(1);
  await context.setOffline(true);
  const english = page.getByRole('link', { name: 'EN', exact: true });
  await english.click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const heading = page.locator('[data-part="heading"]');
  await expect(heading).toHaveAttribute('lang', 'th');
  await expect(heading).toHaveText('รวมไฟล์ PDF');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://pdfweb.yrklab.com/en/merge-pdf/');
  await expect(cells(page)).toHaveCount(1);
  await page.getByRole('button', { name: en.closeFile }).click();
  await english.click();
  await expect(heading).toHaveText('รวมไฟล์ PDF');
  await context.setOffline(false);
  await english.click();
  await expect(heading).toHaveText('Merge PDF files');
  await expect(page.locator('[data-part][lang]')).toHaveCount(0);
});

test('choosing the language of the page stays on it, and ends the offer of English', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ locale: 'en-US', baseURL });
  await page.goto('/split-pdf/');
  await expect(page.locator('.english-offer')).toBeVisible();
  await page.evaluate(() => { document.documentElement.dataset.same = 'yes'; });
  await page.getByRole('link', { name: 'TH', exact: true }).click();
  await expect(page.locator('.english-offer')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-same', 'yes');
  await page.reload();
  await expect(page.locator('.english-offer')).toBeHidden();
  await page.close();
});

test('going back after a language change keeps the open file', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: th.tools, exact: true }).click();
  await expect(page).toHaveURL('/#tools');
  await choose(page, await pdf('A', 2));
  await expect(cells(page)).toHaveCount(2);
  await page.getByRole('link', { name: 'EN', exact: true }).click();
  await expect(page).toHaveURL('/en/');
  await page.evaluate(() => { document.documentElement.dataset.same = 'yes'; });
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expect(page.locator('html')).toHaveAttribute('data-same', 'yes');
  await expect(cells(page)).toHaveCount(2);
});

test('language switch works with unavailable storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage unavailable'); } });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'EN', exact: true }).click();
  await expect(page.getByText(en.description)).toBeVisible();
});

test('fits 320px and 375px screens in both languages', async ({ page }) => {
  for (const path of addresses) {
    await page.goto(path);
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 640 });
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
    }
  }
});

test('the first page does not wait for the parts that shape Thai or read PDFs', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', request => { loaded.push(request.url()); });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  expect(loaded.filter(url => /harfbuzz|Sarabun|Charm|pdfjs|pdf-worker|\.wasm/.test(url))).toEqual([]);
});

test('a shared link shows a picture that exists at the stated size', async ({ page }) => {
  for (const [path, title, uploaded] of [['/', 'YRK PDF Web', 'ไม่ถูกอัปโหลด'], ['/en/dwg-viewer/', 'DWG viewer', 'not uploaded']] as const) {
    await page.goto(path);
    const meta = (name: string) => page.locator(`meta[property="og:${name}"]`).getAttribute('content');
    expect(await meta('title')).toContain(title);
    expect(await meta('description')).toContain(uploaded);
    expect(await meta('type')).toBe('website');
    expect(await meta('url')).toBe(`https://pdfweb.yrklab.com${path}`);
    const picture = new URL((await meta('image'))!);
    expect(picture.origin).toBe('https://pdfweb.yrklab.com');
    const size = await page.evaluate(async path => {
      const image = new Image();
      image.src = path;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight].map(String);
    }, picture.pathname);
    expect(size).toEqual(['1200', '630']);
    expect([await meta('image:width'), await meta('image:height')]).toEqual(size);
  }
});

test('home has sixteen tools, and each opens a file chooser', async ({ page }) => {
  await page.goto('/');
  const tiles = page.locator('#tools li');
  await expect(tiles).toHaveCount(16);
  await expect(tiles.getByRole('heading', { level: 3 })).toHaveCount(16);
  await expect(tiles.locator('a, button, [tabindex]')).toHaveText([th.merge, th.split, th.organize, th.imagesToPdf, th.pdfToImages, th.nup, th.symbols, th.addTextTool, th.editTextTool, th.watermark, th.edges, th.signature, th.amount, th.stamp, th.openDrawing, th.measureDrawing]);
  for (const name of [th.chooseFiles, th.merge, th.split, th.organize, th.imagesToPdf, th.pdfToImages, th.nup, th.symbols, th.addTextTool, th.editTextTool, th.watermark, th.edges, th.signature, th.amount, th.stamp, th.openDrawing, th.measureDrawing]) {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('button', { name, exact: true }).click();
    const chooser = await chooserPromise;
    expect(chooser.isMultiple()).toBe(true);
    expect(await chooser.element().getAttribute('accept')).toBe(name === th.imagesToPdf ? 'image/*' : '.pdf,.ai,.dwg,.dxf,application/pdf,image/*');
  }
});

test('production includes asset licenses and CSP-safe markup', async ({ page, request }) => {
  const response = await request.get('/');
  expect(response.ok()).toBe(true);
  expect(await response.text()).not.toMatch(/\sstyle\s*=|<style[\s>]/i);
  await page.goto('/licenses.html');
  const content = await page.locator('main').innerText();
  expect(content).not.toMatch(/GENERAL PUBLIC LICENSE|LIBERATION/i);
  for (const notice of ['IBM Plex Sans Thai', 'The Sarabun Project Authors', 'The Charm Project Authors', 'harfbuzzjs 1.6.4', 'OFL-1.1', 'SIL OPEN FONT LICENSE Version 1.1', 'Lucide 1.96.0 (plus, sun, moon, check, rotate-ccw, rotate-cw, arrow-left, arrow-right, trash-2, copy-check, undo-2, redo-2, file-plus, scissors, arrow-up, arrow-down, x, image-plus, layout-grid, image-down, minus, type, droplet, panel-top, signature, banknote, stamp, pen-line)', 'ISC License', 'The MIT License (MIT)', 'Cole Bemis', 'pdfjs-dist 6.5.438', '@cantoo/pdf-lib 2.11.1', 'PDFium Authors', 'Adobe Systems Incorporated', 'qcms']) {
    expect(content).toContain(notice);
  }
});

test('loads the bundled Thai font from the same origin', async ({ page, baseURL }) => {
  const fontRequests: string[] = [];
  page.on('request', request => {
    if (request.resourceType() === 'font') fontRequests.push(request.url());
  });
  await page.goto('/');
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(font => font.family === 'IBM Plex Sans Thai' && font.status === 'loaded');
  });
  expect(loaded).toBe(true);
  expect(fontRequests.length).toBeGreaterThan(0);
  for (const url of fontRequests) expect(new URL(url).origin).toBe(baseURL);
});

test('theme follows system changes, then persists an explicit override', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: th.useLight })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: th.useDark }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('link', { name: 'EN', exact: true }).click();
  await expect(page.getByRole('button', { name: en.useLight })).toBeVisible();
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(html).toHaveCSS('color-scheme', 'dark');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(['language', 'theme']);
  await page.getByRole('button', { name: en.useLight }).click();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
});

test('invalid saved theme falls back to the system', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('theme', 'invalid'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('theme works without storage', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage unavailable'); } });
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: th.useDark }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: th.useLight }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('every page links to the privacy policy in both languages', async ({ page, request }) => {
  await page.goto('/');
  for (const [language, text, address, title] of [['TH', th, '/privacy/', th.privacy], ['EN', en, '/en/privacy/', en.privacy]] as const) {
    await page.getByRole('link', { name: language, exact: true }).click();
    const policies = await page.locator('a[href*="privacy"]').evaluateAll(all => all.map(link => link.getAttribute('href')));
    expect(policies).toEqual(Array<string>(3).fill(address));
    for (const name of [text.howFiles, text.privacy]) await expect(page.getByRole('link', { name, exact: true }).last()).toBeVisible();
    await page.getByRole('link', { name: text.howFiles, exact: true }).click();
    await expect(page).toHaveURL(address);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goBack();
  }
  await page.evaluate(() => localStorage.clear()); // Or the Thai home page goes on to the English one.
  for (const path of [...addresses, '/privacy/', '/en/privacy/', '/licenses.html']) {
    await page.goto(path);
    const links = await page.locator('a[href^="/"]').evaluateAll(all => all.map(link => link.getAttribute('href')!));
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect((await request.get(link)).status(), link).toBe(200);
  }
});

test('every tool page shows the terms of use and the source code', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of addresses) {
    const text = path.startsWith('/en/') ? en : th;
    await page.goto(path);
    for (const part of [text.legalUse, text.legalSignature, text.legalName]) await expect(page.locator('.legal').getByText(part, { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: text.sourceCode, exact: true })).toHaveAttribute('href', 'https://github.com/YR-KEN426/yrk-pdf-web');
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
  }
});

test('privacy pages fit a small phone and follow the theme', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const path of ['/privacy/', '/en/privacy/']) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});

test('compares with the Windows program in both languages', async ({ page }) => {
  await page.goto('/');
  for (const [language, text] of [['TH', th], ['EN', en]] as const) {
    await page.getByRole('link', { name: language, exact: true }).click();
    const table = page.getByRole('table', { name: text.compareHeading });
    const cells = (name: string) => table.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) }).getByRole('cell');
    await expect(table.getByRole('columnheader')).toHaveText([text.compareWork, text.compareWeb, text.compareStore, text.compareExe, text.comparePortable]);
    await expect(cells(text.compareCount)).toHaveText([text.compareCountWeb, ...Array<string>(3).fill(text.compareCountWindows)]);
    const tools = String(await page.locator('#tools [data-choose-file]').count());
    for (const value of [text.compareCountWeb, text.compareAllWeb]) expect(value).toContain(tools);
    await expect(cells(text.compareWarning)).toHaveText([text.compareWarningNo, text.compareWarningNo, text.compareWarningExe, text.compareWarningPortable]);
    await expect(cells(text.compareFont)).toHaveText([text.compareFontWeb, ...Array<string>(3).fill(text.compareFontWindows)]);
    await expect(cells(text.compareDrawings)).toHaveText([text.compareDrawingsWeb, text.compareDrawingsWindows]);
    await expect(cells(text.compareSize)).toHaveText([text.compareSizeWeb, text.compareSizeWindows]);
    await expect(cells(text.compareAi)).toHaveText([text.compareAiWeb, text.compareAiWindows]);
    await expect(cells(text.compareTwo)).toHaveText([text.compareNo, text.compareYes, text.compareYes, text.compareYes]);
    await expect(cells(text.compareSign)).toHaveText([text.compareNo, text.compareYes, text.compareYes, text.compareYes]);
    // On a phone the rows are grids, and still a table.
    await page.setViewportSize({ width: 320, height: 700 });
    await expect(cells(text.compareAll)).toHaveText([text.compareAllWeb, text.compareAllWindows]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 1280, height: 720 });
  }
});
