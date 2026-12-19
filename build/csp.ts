import type { Plugin } from 'vite';

export const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'";

export const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${CSP}">`;

export function cspPlugin(): Plugin {
  return {
    name: 'yrk-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const charset = /<meta\s+charset=["']utf-8["']\s*\/?>/i;
        if (!charset.test(html)) throw new Error('HTML is missing UTF-8 charset');
        return html.replace(charset, match => `${match}\n    ${cspMeta}`);
      },
    },
  };
}
