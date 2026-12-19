import { defineConfig } from 'vite';
import { cspPlugin } from './build/csp.ts';
import { licensesPlugin } from './build/licenses.ts';

export default defineConfig({
  base: '/',
  plugins: [cspPlugin(), licensesPlugin()],
  build: {
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
});
