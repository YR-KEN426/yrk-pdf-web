import type { TranslationKey } from '../i18n';
import { sheetCount, type Layout, type SheetOptions } from '../pdf/sheet-layout';
import type { Paper } from '../pdf/paper';
import { askForm } from './form-dialog';

/** Asks how to put several pages on a sheet. */
export function askSheets(pageCount: number, translate: (key: TranslationKey) => string): Promise<SheetOptions | undefined> {
  const layout = document.querySelector<HTMLSelectElement>('#sheets-layout')!;
  const paper = document.querySelector<HTMLSelectElement>('#sheets-paper')!;
  const result = document.querySelector<HTMLElement>('#sheets-result')!;
  const note = document.querySelector<HTMLElement>('#sheets-note')!;
  const read = (): SheetOptions => ({
    layout: layout.value === 'booklet' ? 'booklet' : Number(layout.value) as Layout,
    paper: paper.value as Paper,
  });
  return askForm('#sheets-dialog', {
    read,
    update() {
      const count = sheetCount(pageCount, read().layout);
      result.textContent = translate(count === 1 ? 'sheetsResultOne' : 'sheetsResult').replace('{n}', String(count));
      note.hidden = layout.value !== 'booklet';
    },
  });
}
