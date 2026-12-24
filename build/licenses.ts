import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { cspMeta } from './csp.ts';

const allowed = new Set(['MIT', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'ISC', '0BSD', 'Zlib', 'OFL-1.1']);

export function isAllowedLicense(expression: string): boolean {
  const tokens = expression.match(/[^\s()]+|[()]/g) ?? [];
  let index = 0;
  function term(): boolean {
    const token = tokens[index++];
    if (token === '(') {
      return group() && tokens[index++] === ')';
    }
    return token !== undefined && allowed.has(token);
  }
  function group(): boolean {
    if (!term()) return false;
    while (tokens[index] === 'AND' || tokens[index] === 'OR') {
      index++;
      if (!term()) return false;
    }
    return true;
  }
  return group() && index === tokens.length;
}

export function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

interface LicenseEntry {
  name: string;
  license: string;
  files: string[];
}

// Add distributed fonts and other assets here, with their license file paths.
const assets: LicenseEntry[] = [
  { name: 'IBM Plex Sans Thai', license: 'OFL-1.1', files: ['src/assets/fonts/OFL.txt'] },
  { name: 'Charm', license: 'OFL-1.1', files: ['src/assets/fonts/Charm-OFL.txt'] },
  { name: 'Sarabun', license: 'OFL-1.1', files: ['src/assets/fonts/Sarabun-OFL.txt'] },
  { name: 'Lucide 1.96.0 (plus, sun, moon, check, rotate-ccw, rotate-cw, arrow-left, arrow-right, trash-2, copy-check, undo-2, redo-2, file-plus, scissors, arrow-up, arrow-down, x, image-plus, layout-grid, image-down, minus, type, droplet, panel-top, signature, banknote, stamp, pen-line)', license: 'ISC AND MIT', files: ['src/assets/icons/LICENSE'] },
  { name: 'Adobe CMap resources (pdf.js)', license: 'BSD-3-Clause', files: ['node_modules/pdfjs-dist/cmaps/LICENSE'] },
  { name: 'Foxit Symbol and Dingbats fonts (pdf.js)', license: 'BSD-3-Clause', files: ['node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT'] },
  { name: 'JBIG2 decoder (pdf.js)', license: 'BSD-3-Clause AND Apache-2.0', files: ['node_modules/pdfjs-dist/wasm/LICENSE_JBIG2', 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_JBIG2'] },
  { name: 'OpenJPEG (pdf.js)', license: 'BSD-2-Clause', files: ['node_modules/pdfjs-dist/wasm/LICENSE_OPENJPEG', 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG'] },
  { name: 'YRK PDF drawing converter', license: 'Apache-2.0', files: ['vendor/cad/licenses/yrk-pdf.txt', 'vendor/cad/licenses/yrk-pdf-notice.txt'] },
  { name: 'ACadSharp 3.8.67', license: 'MIT', files: ['vendor/cad/licenses/acadsharp.txt'] },
  { name: 'CSUtilities and CSMath (ACadSharp)', license: 'MIT', files: ['vendor/cad/licenses/csutilities.txt'] },
  { name: '.NET runtime for WebAssembly', license: 'MIT', files: ['vendor/cad/licenses/dotnet.txt', 'vendor/cad/licenses/dotnet-notices.txt'] },
  { name: 'qcms (pdf.js)', license: 'MIT', files: ['node_modules/pdfjs-dist/wasm/LICENSE_QCMS', 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_QCMS'] },
];

interface LockPackage {
  dev?: boolean;
  optional?: boolean;
}

function runtimeLicenses(root: string): LicenseEntry[] {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, LockPackage>;
  };
  const entries = Object.entries(lock.packages)
    // @napi-rs/canvas is a Node.js-only option of pdf.js and never reaches the site.
    .filter(([path, pkg]) => path !== '' && !pkg.dev && !path.startsWith('node_modules/@napi-rs/'))
    .map(([path, pkg]) => {
      const directory = join(root, path);
      if (pkg.optional && !existsSync(directory)) return undefined;
      const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
        name: string; version: string; license?: string;
      };
      const files = readdirSync(directory, { withFileTypes: true })
        .filter(file => file.isFile() && /^(licen[cs]e|copying|notice)([._-].*)?$/i.test(file.name))
        .map(file => join(directory, file.name));
      if (!files.some(file => /[\\/](licen[cs]e|copying)/i.test(file))) {
        throw new Error(`Missing license file: ${manifest.name}`);
      }
      return { name: `${manifest.name} ${manifest.version}`, license: manifest.license ?? '', files };
    });
  return entries.filter((entry): entry is LicenseEntry => entry !== undefined);
}

function renderEntry(entry: LicenseEntry): string {
  if (!isAllowedLicense(entry.license)) {
    throw new Error(`Disallowed license: ${entry.name}: ${entry.license}`);
  }
  if (!entry.files.length) throw new Error(`Missing license file: ${entry.name}`);
  const texts = entry.files.map(file => {
    const text = readFileSync(file, 'utf8');
    if (!text.trim()) throw new Error(`Empty license file: ${file}`);
    return `<pre>${escapeHtml(text)}</pre>`;
  });
  return `<section><h2>${escapeHtml(entry.name)}</h2><p>${escapeHtml(entry.license)}</p>${texts.join('\n')}</section>`;
}

export function licensesPlugin(): Plugin {
  let root: string;
  return {
    name: 'yrk-licenses',
    apply: 'build',
    configResolved(config) { root = config.root; },
    generateBundle() {
      const entries = [...runtimeLicenses(root), ...assets.map(entry => ({
        ...entry, files: entry.files.map(file => resolve(root, file)),
      }))];
      const body = entries.length
        ? entries.map(renderEntry).join('\n')
        : '<p>ไม่มีส่วนประกอบภายนอกที่ส่งขึ้นเว็บ</p><p lang="en">No third-party runtime components are distributed.</p>';
      this.emitFile({
        type: 'asset',
        fileName: 'licenses.html',
        source: `<!doctype html>
<html lang="th">
<head>
  <meta charset="UTF-8">
  ${cspMeta}
  <meta name="robots" content="noindex">
  <meta name="referrer" content="no-referrer">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <title>ใบอนุญาตของส่วนประกอบ | Component licenses</title>
</head>
<body>
  <main>
    <h1>ใบอนุญาตของส่วนประกอบ <span lang="en">/ Component licenses</span></h1>
    ${body}
    <p><a href="/">YRK PDF Web</a> · <a href="/privacy/">นโยบายความเป็นส่วนตัว</a> · <a href="/en/privacy/" lang="en">Privacy policy</a></p>
  </main>
</body>
</html>`,
      });
    },
  };
}
