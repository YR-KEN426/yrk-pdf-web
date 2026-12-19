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
  await expect(page.getByRole('heading', { name: th.name })).toBeVisible();
  for (const path of ['/', '/licenses.html']) {
    await page.goto(path);
    expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toBe(CSP);
    expect(await page.locator('head').evaluate(head => {
      const children = [...head.children];
      return children[0]?.matches('meta[charset]') && children[1]?.matches('meta[http-equiv="Content-Security-Policy"]');
    })).toBe(true);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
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

test('fits a 320px screen in both languages', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  for (const language of ['TH', 'EN']) {
    await page.getByRole('button', { name: language }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});
