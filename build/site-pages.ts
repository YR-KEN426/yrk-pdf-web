import type { Plugin } from 'vite';
import en from '../src/i18n/en.json' with { type: 'json' };
import th from '../src/i18n/th.json' with { type: 'json' };
import type { Language } from '../src/i18n/index.ts';
import { escapeHtml } from './licenses.ts';
import { sitePages, type SitePage } from './page-texts.ts';
import { fillText } from './static-text.ts';

export const origin = 'https://pdfweb.yrklab.com';
export const languages: Language[] = ['th', 'en'];
export const address = (path: string, language: Language): string => (language === 'en' ? '/en/' : '/') + path;

const words = {
  th: { how: 'วิธีใช้', notes: 'ควรรู้ก่อนใช้', questions: 'คำถามที่พบบ่อย', guides: 'วิธีใช้เครื่องมือยอดนิยม', related: 'เครื่องมือที่ใช้ต่อกันได้', picture: 'YRK PDF Web บนคอมและมือถือ' },
  en: { how: 'How to do it', notes: 'Good to know', questions: 'Questions and answers', guides: 'Guides to common tasks', related: 'Related tools', picture: 'YRK PDF Web on a computer and a phone' },
};

function replaceOnce(html: string, part: string | RegExp, replacement: string): string {
  if (html.split(part).length !== 2) throw new Error(`The page must have this exactly once: ${part}`);
  return html.replace(part, () => replacement);
}

/** Links that tell search engines which addresses are the same page in another language. */
const alternates = (path: string): [language: string, address: string][] => [
  ['th', origin + address(path, 'th')], ['en', origin + address(path, 'en')], ['x-default', origin + address(path, 'en')],
];

function head({ path, texts }: SitePage, language: Language): string {
  const { title, description, name } = texts[language];
  const url = origin + address(path, language);
  const picture = `${origin}/${language === 'en' ? 'og-en.jpg' : 'og.jpg'}`;
  const data = path
    ? {
        '@context': 'https://schema.org', '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'YRK PDF Web', item: origin + address('', language) },
          { '@type': 'ListItem', position: 2, name, item: url },
        ],
      }
    : {
        '@context': 'https://schema.org', '@type': 'WebApplication', name: 'YRK PDF Web', url, description,
        applicationCategory: 'BusinessApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript',
        inLanguage: languages, image: picture, isAccessibleForFree: true, license: 'https://www.apache.org/licenses/LICENSE-2.0',
        offers: { '@type': 'Offer', price: 0, priceCurrency: 'THB' },
        author: { '@type': 'Organization', name: 'YRK LAB', url: 'https://pdf.yrklab.com/' },
      };
  const property = (key: string, content: string): string => `<meta property="og:${key}" content="${escapeHtml(content)}">`;
  return [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<link rel="canonical" href="${url}">`,
    ...alternates(path).map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${href}">`),
    property('type', 'website'), property('site_name', 'YRK PDF Web'), property('locale', language === 'en' ? 'en_US' : 'th_TH'),
    property('title', title), property('description', description), property('url', url),
    property('image', picture), property('image:type', 'image/jpeg'), property('image:width', '1200'), property('image:height', '630'),
    property('image:alt', words[language].picture),
    '<meta name="twitter:card" content="summary_large_image">',
    `<script type="application/ld+json">${JSON.stringify(data).replaceAll('<', '\\u003c')}</script>`,
  ].join('\n    ');
}

function guide({ path, texts, related }: SitePage, language: Language): string {
  const { steps, notes, questions } = texts[language];
  const word = words[language];
  const list = (tag: 'ol' | 'ul', items: string[]): string => `<${tag}>${items.map(item => `<li>${item}</li>`).join('')}</${tag}>`;
  const links = sitePages.filter(page => path ? related.includes(page.path) : page.path)
    .map(page => `<a href="${address(page.path, language)}">${page.texts[language].name}</a>`);
  return `<section class="container guide" data-part="guide"><div class="article">${[
    steps && `<h2>${word.how}</h2>${list('ol', steps)}`,
    notes && `<h2>${word.notes}</h2>${list('ul', notes)}`,
    `<h2>${word.questions}</h2>${questions.map(([question, answer]) => `<h3>${question}</h3><p>${answer}</p>`).join('')}`,
    `<h2>${path ? word.related : word.guides}</h2>${list('ul', links)}`,
  ].filter(Boolean).join('\n')}</div></section>`;
}

/** Makes one page in one language from `index.html`, which is the home page and the program in one. */
export function sitePage(template: string, page: SitePage, language: Language): string {
  const { path, tool, texts } = page;
  const { heading, lead, choose, name } = texts[language];
  const texted = language === 'en' ? en : th;
  let html = replaceOnce(template, '<!-- page:head -->', head(page, language));
  html = replaceOnce(html, '<!-- page:guide -->', guide(page, language));
  html = replaceOnce(html, '<!-- page:crumb -->', path ? `<p class="crumb" data-part="crumb"><a href="${address('', language)}">YRK PDF Web</a> › ${name}</p>` : '');
  html = replaceOnce(html, 'href="/" data-language="th"', `href="${address(path, 'th')}" data-language="th"`);
  html = html.replaceAll('href="/en/" data-language="en"', `href="${address(path, 'en')}" data-language="en"`);
  if (path) {
    html = replaceOnce(html, /<h1 data-part="heading">.*?<\/h1>/, `<h1 class="tool-heading" data-part="heading">${heading}</h1>`);
    html = replaceOnce(html, /<p class="description" data-part="lead">.*?<\/p>/, `<p class="description" data-part="lead">${lead} <span class="nowrap">${escapeHtml(texted.noSignup)}</span></p>`);
    html = replaceOnce(html, '<span data-part="choose"><span data-i18n="chooseFiles"></span></span>', `<span data-part="choose">${choose}</span>`);
    html = replaceOnce(html, 'id="choose-files" data-choose-file>', `id="choose-files" data-choose-file="${tool}">`);
    // The guide belongs to this page, so it comes before the list of all tools. The comparison stays on the home page.
    const tools = html.match(/ *<section class="container tools" id="tools">[\s\S]*?<\/section>\n/)?.[0];
    if (!tools) throw new Error('The page has no list of tools');
    html = replaceOnce(html, tools, '');
    html = replaceOnce(html, '      <section class="windows-band" id="windows">', `${tools}      <section class="windows-band" id="windows">`);
    html = replaceOnce(html, /\n *<!-- The roles stay[\s\S]*?<p class="compare-note"[^>]*><\/p>/, '');
  }
  if (language === 'en') {
    html = replaceOnce(html, '<html lang="th">', '<html lang="en">');
    html = replaceOnce(html, / *<p class="english-offer".*<\/p>\n/, '');
    html = replaceOnce(html, ' data-english="/en/"', '');
    html = html.replaceAll('href="https://pdf.yrklab.com"', 'href="https://pdf.yrklab.com/en/"').replaceAll('href="/privacy/"', 'href="/en/privacy/"');
    html = replaceOnce(html, ' aria-current="true"', '');
    html = replaceOnce(html, 'data-language="en" lang="en" hreflang="en"', 'data-language="en" lang="en" hreflang="en" aria-current="true"');
  }
  return fillText(html, texted);
}

export function sitemap(): string {
  const paths = [...sitePages.map(page => page.path), 'privacy/'];
  const entries = paths.flatMap(path => languages.map(language => `  <url>
    <loc>${origin}${address(path, language)}</loc>
${alternates(path).map(([code, href]) => `    <xhtml:link rel="alternate" hreflang="${code}" href="${href}"/>`).join('\n')}
  </url>`));
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries.join('\n')}
</urlset>
`;
}

const isTemplate = (html: string): boolean => html.includes('<!-- page:head -->');

export function sitePagesPlugin(): Plugin {
  let serving = false;
  return {
    name: 'yrk-site-pages',
    enforce: 'post',
    configResolved(config) { serving = config.command === 'serve'; },
    transformIndexHtml: {
      order: 'pre',
      handler(html, { originalUrl }) {
        if (!serving || !isTemplate(html)) return html;
        const path = new URL(originalUrl ?? '/', origin).pathname;
        for (const page of sitePages) {
          for (const language of languages) if (address(page.path, language) === path) return sitePage(html, page, language);
        }
        return sitePage(html, sitePages[0]!, 'th');
      },
    },
    // The build has put the names of the scripts in the page by now, so every page starts the same program.
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const home = bundle['index.html'];
        if (home?.type !== 'asset') throw new Error('The build made no index.html');
        const template = String(home.source).replaceAll('\r\n', '\n');
        for (const page of sitePages) {
          for (const language of languages) {
            const fileName = `${address(page.path, language).slice(1)}index.html`;
            const source = sitePage(template, page, language);
            if (fileName === 'index.html') home.source = source;
            else this.emitFile({ type: 'asset', fileName, source });
          }
        }
        this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap() });
      },
    },
  };
}
