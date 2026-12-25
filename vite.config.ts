import { defineConfig } from 'vite';
import { cadAssetsPlugin } from './build/cad-assets.ts';
import { cspPlugin } from './build/csp.ts';
import { licensesPlugin } from './build/licenses.ts';
import { pdfjsAssetsPlugin } from './build/pdfjs-assets.ts';
import { sitePagesPlugin } from './build/site-pages.ts';

export default defineConfig({
  base: '/',
  plugins: [sitePagesPlugin(), cspPlugin(), licensesPlugin(), pdfjsAssetsPlugin()],
  worker: { format: 'es', plugins: () => [cadAssetsPlugin()] },
  build: {
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
    rolldownOptions: { input: ['index.html', 'privacy/index.html', 'en/privacy/index.html'] },
  },
});
