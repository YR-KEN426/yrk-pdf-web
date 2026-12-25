import { escapeHtml } from './licenses.ts';

/** Puts the text in the page itself. Then nothing moves when the script starts, and search engines can read it. */
export function fillText(html: string, texts: Record<string, string>): string {
  const text = (key: string): string => {
    if (!(key in texts)) throw new Error(`There is no text ${key}`);
    return escapeHtml(texts[key]!);
  };
  return html
    .replace(/(<[^<>]*\sdata-i18n="([^"]+)"[^<>]*>)(?=<\/)/g, (_, tag: string, key: string) => tag + text(key))
    .replace(/\sdata-i18n-label="([^"]+)"/g, (attribute, key: string) => `${attribute} aria-label="${text(key)}"`);
}
