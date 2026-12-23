import { defineConfig } from 'vite';
import { cspPlugin } from './build/csp.ts';
import { licensesPlugin } from './build/licenses.ts';
import { pdfjsAssetsPlugin } from './build/pdfjs-assets.ts';

export default defineConfig({
  base: '/',
  plugins: [cspPlugin(), licensesPlugin(), pdfjsAssetsPlugin()],
  worker: { format: 'es' },
  build: {
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
});
