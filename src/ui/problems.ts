import type { TranslationKey } from '../i18n';
import type { ProblemKind } from '../pdf/open';

export const problems: Record<ProblemKind, [title: TranslationKey, detail: TranslationKey]> = {
  corrupt: ['corruptTitle', 'corruptDetail'],
  aiWithoutPdf: ['aiWithoutPdfTitle', 'aiWithoutPdfDetail'],
  drawing: ['drawingTitle', 'drawingDetail'],
  oldDrawing: ['oldDrawingTitle', 'oldDrawingDetail'],
  drawingTooLarge: ['drawingTooLargeTitle', 'drawingTooLargeDetail'],
  drawingTooComplex: ['drawingTooComplexTitle', 'drawingTooComplexDetail'],
  unsupported: ['unsupportedTitle', 'unsupportedDetail'],
  tooLarge: ['tooLargeTitle', 'tooLargeDetail'],
  memory: ['memoryTitle', 'memoryDetail'],
  unreadable: ['unreadableTitle', 'unreadableDetail'],
  connection: ['connectionTitle', 'connectionDetail'],
  unknown: ['unknownTitle', 'unknownDetail'],
};
