import { describe, expect, test } from 'vitest';
import th from '../src/i18n/th.json';
import en from '../src/i18n/en.json';
import { CSP } from '../build/csp';
import { escapeHtml, isAllowedLicense } from '../build/licenses';

test('translations have matching, nonempty keys', () => {
  expect(Object.keys(th).sort()).toEqual(Object.keys(en).sort());
  for (const value of [...Object.values(th), ...Object.values(en)]) {
    expect(value.trim()).not.toBe('');
  }
});

test('CSP matches plan', () => {
  expect(CSP).toBe("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'");
});

describe('license validation', () => {
  test.each(['MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'ISC', '0BSD', 'Zlib', 'OFL-1.1', 'MIT OR Apache-2.0', 'MIT AND (ISC OR BSD-3-Clause)'])('allows %s', expression => {
    expect(isAllowedLicense(expression)).toBe(true);
  });
  test.each(['GPL-3.0', 'AGPL-3.0-only', 'MIT OR GPL-3.0', 'MIT WITH exception', 'MIT AND', '(MIT', 'MIT ISC', '', 'MIT OR ()'])('rejects %s', expression => {
    expect(isAllowedLicense(expression)).toBe(false);
  });
  test('escapes HTML', () => {
    expect(escapeHtml('<a href="x">&\'</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  });
});
