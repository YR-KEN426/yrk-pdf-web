import type { TranslationKey } from '../i18n';
import type { ImageKind } from '../pdf/page-images';
import { askForm } from './form-dialog';

export interface ImageOptions {
  kind: ImageKind;
  dpi: number;
  /** Only the selected pages. */
  selected: boolean;
}

/** Asks how to save pages as pictures. */
export function askImages(selectedCount: number, pageCount: number, translate: (key: TranslationKey) => string): Promise<ImageOptions | undefined> {
  const kind = document.querySelector<HTMLSelectElement>('#images-kind')!;
  const dpi = document.querySelector<HTMLSelectElement>('#images-dpi')!;
  const only = document.querySelector<HTMLInputElement>('#images-selected')!;
  const result = document.querySelector<HTMLElement>('#images-result')!;
  only.closest('label')!.hidden = selectedCount === 0 || selectedCount === pageCount;
  only.checked = selectedCount > 0;
  return askForm('#images-dialog', {
    read: () => ({ kind: kind.value as ImageKind, dpi: Number(dpi.value), selected: only.checked }),
    update() {
      const count = only.checked ? selectedCount : pageCount;
      result.textContent = translate(count === 1 ? 'imagesResultOne' : 'imagesResult').replace('{n}', String(count));
    },
  });
}
