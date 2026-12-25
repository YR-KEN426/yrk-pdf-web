import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fillText } from '../build/static-text';
import { sitePages } from '../build/page-texts';
import { address, languages, sitePage, sitemap } from '../build/site-pages';
import en from '../src/i18n/en.json' with { type: 'json' };
import th from '../src/i18n/th.json' with { type: 'json' };

test('puts every text in the page, escaped', () => {
  expect(fillText('<p class="a" data-i18n="x"></p><b data-i18n-label="y"></b>', { x: 'a < b', y: '"c"' }))
    .toBe('<p class="a" data-i18n="x">a &lt; b</p><b data-i18n-label="y" aria-label="&quot;c&quot;"></b>');
  expect(() => fillText('<p data-i18n="none"></p>', {})).toThrow('none');
});

test('makes every page in both languages', () => {
  const template = readFileSync('index.html', 'utf8').replaceAll('\r\n', '\n');
  for (const page of sitePages) {
    for (const related of page.related) expect(sitePages.some(({ path }) => path === related)).toBe(true);
    for (const language of languages) {
      const html = sitePage(template, page, language);
      expect(html).not.toMatch(/data-i18n="[^"]+"[^<>]*><\//);
      expect(html).toContain(`>${(language === 'en' ? en : th).chooseAnother}</button>`);
      expect(html.includes('class="compare"')).toBe(!page.path);
      // Only the language switch, a sample and the like are Thai in an English page.
      if (language === 'en') expect(page.texts.en.questions.join() + (page.texts.en.steps ?? []).join() + page.texts.en.title).not.toMatch(/[\u0E00-\u0E7F]/);
      expect(sitemap()).toContain(`<loc>https://pdfweb.yrklab.com${address(page.path, language)}</loc>`);
      // Longer ones are cut off in search results.
      expect(page.texts[language].description.length).toBeLessThanOrEqual(165);
    }
  }
  expect(() => sitePage('<html></html>', sitePages[0]!, 'th')).toThrow('exactly once');
});
