import { maxFileBytes, OpenProblem, problemKind, type ProblemKind } from '../pdf/open';

const megabyte = 1024 * 1024;

/** A drawing can need a hundred times its size in memory, and a phone closes a tab that needs too much. */
export const drawingLimits = { computer: 20 * megabyte, phone: 5 * megabyte };

/** What the user should know about a drawing that was opened. */
export interface DrawingNotes {
  /** The model first, then the layouts. */
  readonly pages: readonly string[];
  /** Kinds of objects that were not drawn, with counts. */
  readonly warnings: readonly string[];
  /** Characters the font does not have. */
  readonly missing: readonly string[];
  /** Without a unit in the file, distances are a guess. */
  readonly unitsKnown: boolean;
}

export type DrawingKind = 'dwg' | 'dxf' | 'old';

/** What kind of drawing a file is, or undefined for anything else. `start` has at least its first 16 bytes. */
export function drawingKind(name: string, start: Uint8Array): DrawingKind | undefined {
  // AC1012 is AutoCAD R13, the oldest version the converter reads. Older ones start with AC1009, AC2.10 or the like.
  const version = /^AC(\d\.\d+|\d{4})/.exec(String.fromCharCode(...start.subarray(0, 6)))?.[1];
  if (version) return version.includes('.') || Number(version) < 1012 ? 'old' : 'dwg';
  return /\.dxf$/i.test(name) ? 'dxf' : undefined;
}

export const isDrawing = (name: string): boolean => /\.(dwg|dxf)$/i.test(name);

/** Why the converter failed. .NET gives only the names of its messages. */
export function converterProblem(message: string): ProblemKind {
  return /out ?of ?memory|insufficientmemory/i.test(message) ? 'memory' : 'drawing';
}

/** Makes a PDF of a drawing, under the name of the drawing. Resolves to undefined when it is cancelled. */
export async function openDrawing(file: File, kind: DrawingKind, signal: AbortSignal): Promise<{ file: File; notes: DrawingNotes } | undefined> {
  if (kind === 'old') throw new OpenProblem('oldDrawing');
  const phone = matchMedia('(hover: none) and (pointer: coarse)').matches;
  if (file.size > (phone ? drawingLimits.phone : drawingLimits.computer)) throw new OpenProblem('drawingTooLarge');
  try {
    const [{ convertDrawing }, { finishDrawing }, { loadFont }] = await Promise.all([import('./convert'), import('./texts'), import('../thai/font')]);
    // The converter chooses its reader by the end of the name.
    const drawing = await convertDrawing(file, `${file.name.replace(/\.(dwg|dxf)$/i, '')}.${kind}`, signal);
    if (!drawing) return undefined;
    // Writing the texts takes much more memory, so what is too large stops here.
    if (drawing.pdf.length > maxFileBytes) throw new OpenProblem('drawingTooComplex');
    const { pages, warnings, unitsKnown } = drawing;
    const font = await loadFont('regular');
    if (signal.aborted) return undefined;
    const done = await finishDrawing(drawing, font, signal);
    if (!done || signal.aborted) return undefined;
    return { file: new File([done.pdf], file.name, { type: 'application/pdf' }), notes: { pages, warnings, unitsKnown, missing: done.missing } };
  } catch (error) {
    if (signal.aborted) return undefined;
    throw error instanceof OpenProblem ? error : new OpenProblem(problemKind(error), { cause: error });
  }
}
