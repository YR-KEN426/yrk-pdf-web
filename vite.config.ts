import { defineConfig } from 'vite';
import { cspPlugin } from './build/csp.ts';
import { licensesPlugin } from './build/licenses.ts';
import { pdfjsAssetsPlugin } from './build/pdfjs-assets.ts';
import { staticTextPlugin } from './build/static-text.ts';

export default defineConfig({
  base: '/',
  plugins: [staticTextPlugin(), cspPlugin(), licensesPlugin(), pdfjsAssetsPlugin()],
  worker: { format: 'es' },
  build: {
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    rolldownOptions: { input: ['index.html', 'privacy/index.html', 'en/privacy/index.html'] },
  },
});
