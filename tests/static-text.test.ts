import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fillText } from '../build/static-text';
import th from '../src/i18n/th.json' with { type: 'json' };

test('puts every text in the page, escaped', () => {
  expect(fillText('<p class="a" data-i18n="x"></p><b data-i18n-label="y"></b>', { x: 'a < b', y: '"c"' }))
    .toBe('<p class="a" data-i18n="x">a &lt; b</p><b data-i18n-label="y" aria-label="&quot;c&quot;"></b>');
  expect(() => fillText('<p data-i18n="none"></p>', {})).toThrow('none');
  const page = fillText(readFileSync('index.html', 'utf8'), th);
  expect(page).not.toMatch(/data-i18n="[^"]+"[^<>]*><\//);
  expect(page).toContain(`>${th.headline}</span>`);
});
