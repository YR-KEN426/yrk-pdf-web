import { expect, test } from '@playwright/test';
import { CSP } from '../build/csp';
import th from '../src/i18n/th.json' with { type: 'json' };
import en from '../src/i18n/en.json' with { type: 'json' };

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
  for (const path of ['/', '/privacy/', '/en/privacy/', '/licenses.html']) {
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
  await page.getByRole('button', { name: 'EN' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle(en.title);
  await expect(page.getByText(en.description)).toBeVisible();
  await page.reload();
  await expect(page.getByText(en.description)).toBeVisible();
  await page.getByRole('button', { name: 'TH' }).click();
  await expect(page).toHaveTitle(th.title);
  await page.reload();
  await expect(page.getByText(th.description)).toBeVisible();
});

test.describe('English browser locale', () => {
  test.use({ locale: 'en-US' });

  test('defaults to English and remembers Thai over the locale', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByText(en.description)).toBeVisible();
    await page.getByRole('button', { name: 'TH' }).click();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'th');
    await expect(page.getByText(th.description)).toBeVisible();
  });

  test('falls back to English with an invalid stored language', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('language', 'invalid'));
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('falls back to English when storage is unavailable', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage unavailable'); } });
    });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

test('language switch works with unavailable storage', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage unavailable'); } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'EN' }).click();
  await expect(page.getByText(en.description)).toBeVisible();
});

test('fits 320px and 375px screens in both languages', async ({ page }) => {
  await page.goto('/');
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 640 });
    for (const language of ['TH', 'EN']) {
      await page.getByRole('button', { name: language }).click();
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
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
  await page.goto('/');
  const meta = (name: string) => page.locator(`meta[property="og:${name}"]`).getAttribute('content');
  expect(await meta('title')).toContain('YRK PDF Web');
  expect(await meta('description')).toContain('ไม่ถูกอัปโหลด');
  expect(await meta('type')).toBe('website');
  expect(await meta('url')).toBe('https://pdfweb.yrklab.com/');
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
  await page.getByRole('button', { name: 'EN' }).click();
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
    await page.getByRole('button', { name: language, exact: true }).click();
    for (const name of [text.howFiles, text.privacy]) await expect(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', address);
    await page.getByRole('link', { name: text.howFiles, exact: true }).click();
    await expect(page).toHaveURL(address);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goBack();
  }
  for (const path of ['/', '/privacy/', '/en/privacy/', '/licenses.html']) {
    await page.goto(path);
    const links = await page.locator('a[href^="/"]').evaluateAll(all => all.map(link => link.getAttribute('href')!));
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect((await request.get(link)).status(), link).toBe(200);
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
    await page.getByRole('button', { name: language, exact: true }).click();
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
