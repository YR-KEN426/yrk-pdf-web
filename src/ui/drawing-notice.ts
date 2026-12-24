import type { TranslationKey } from '../i18n';
import type { OpenedPdf } from '../pdf/open';

/** What the pages of drawings do not show as the drawing has it. Empty when there is nothing to say. */
export function drawingNotice(files: readonly OpenedPdf[], translate: (key: TranslationKey) => string): string {
  const found = files.flatMap(({ drawing }) => drawing ?? []);
  const skipped = [...new Set(found.flatMap(({ warnings }) => warnings))];
  const missing = [...new Set(found.flatMap(drawing => drawing.missing))];
  return [
    skipped.length && translate('drawingSkipped').replace('{list}', skipped.slice(0, 5).join(', ') + (skipped.length > 5 ? ' …' : '')),
    missing.length && translate('textMissing').replace('{text}', missing.slice(0, 20).join(' ')),
    found.some(({ unitsKnown }) => !unitsKnown) && translate('drawingNoUnit'),
  ].filter(Boolean).join(' ');
}
