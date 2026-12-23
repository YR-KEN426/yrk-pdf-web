import type { SymbolContent } from '../pdf/overlays';

/** The colors for things on a page. */
export const colors: Record<string, SymbolContent['color']> = { black: [0, 0, 0], blue: [0.08, 0.24, 0.75], red: [0.78, 0.16, 0.16], green: [0.05, 0.45, 0.2] };
