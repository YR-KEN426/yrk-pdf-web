import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const packageRoot = 'node_modules/pdfjs-dist';

/**
 * Files pdf.js fetches at run time, by path under /pdfjs-<version>/.
 * Left out on purpose: LiberationSans (GPL-2.0 with exceptions), the CC0 ICC profile,
 * the QuickJS sandbox, and the fallbacks for browsers without WebAssembly.
 */
export function pdfjsAssets(root: string): Map<string, string> {
  const files = [
    ...readdirSync(join(root, packageRoot, 'cmaps')).filter(name => name.endsWith('.bcmap')).map(name => `cmaps/${name}`),
    'standard_fonts/FoxitDingbats.pfb', 'standard_fonts/FoxitSymbol.pfb',
    'wasm/jbig2.wasm', 'wasm/openjpeg.wasm', 'wasm/qcms_bg.wasm',
  ];
  return new Map(files.map(file => [file, join(root, packageRoot, file)]));
}

export function pdfjsAssetsPlugin(): Plugin {
  let assets: Map<string, string>;
  let folder: string;
  return {
    name: 'yrk-pdfjs-assets',
    configResolved({ root }) {
      const { version } = JSON.parse(readFileSync(join(root, packageRoot, 'package.json'), 'utf8')) as { version: string };
      folder = `pdfjs-${version}`;
      assets = pdfjsAssets(root);
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = assets.get((request.url ?? '').replace(`/${folder}/`, ''));
        if (!file) return next();
        response.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        response.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [name, file] of assets) {
        this.emitFile({ type: 'asset', fileName: `${folder}/${name}`, source: readFileSync(file) });
      }
    },
  };
}
