/** A text of the drawing, placed on its page in points with y going up. The PDF of the converter has everything but these. */
export interface CadText {
  readonly text: string;
  readonly page: number;
  readonly x: number;
  readonly y: number;
  /** Of a capital letter. */
  readonly height: number;
  /** In degrees, counter-clockwise. */
  readonly rotation: number;
  readonly widthFactor: number;
  /** Where the anchor is along the text: 0 at the start, 1 at the end. */
  readonly align: number;
  readonly vertical: 'baseline' | 'bottom' | 'middle' | 'top';
  readonly color: readonly [red: number, green: number, blue: number];
  /** The object number of its layer in the PDF. */
  readonly layer: number;
}

export interface Drawing {
  readonly pdf: Uint8Array<ArrayBuffer>;
  readonly texts: readonly CadText[];
  /** The model first, then the layouts. */
  readonly pages: readonly string[];
  /** Kinds of objects that were not drawn, with counts. */
  readonly warnings: readonly string[];
  /** The drawing says its unit. Without one, its scale is a guess. */
  readonly unitsKnown: boolean;
}

export type ToWorker = { data: ArrayBuffer; name: string } | { url: string; file: ArrayBuffer };
export type FromWorker = { need: string } | { drawing: Drawing } | { failed: string };
