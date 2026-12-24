import type { Plugin } from 'vite';

/** The .NET runtime imports its .wasm files to learn where they are. Gives it their addresses. */
export function cadAssetsPlugin(): Plugin {
  return {
    name: 'yrk-cad-assets',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!source.endsWith('.wasm') || !importer?.replaceAll('\\', '/').includes('/vendor/cad/')) return null;
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      return resolved && `${resolved.id}?url`;
    },
  };
}
