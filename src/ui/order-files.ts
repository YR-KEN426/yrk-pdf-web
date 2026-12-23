import Sortable from 'sortablejs';
import type { TranslationKey } from '../i18n';
import type { OpenedPdf } from '../pdf/open';

/** Lets the user put several files in order, or leave some out. Resolves to undefined when the user cancels. */
export function orderFiles(files: OpenedPdf[], translate: (key: TranslationKey) => string): Promise<OpenedPdf[] | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>('#order-dialog')!;
  const list = dialog.querySelector<HTMLOListElement>('#file-list')!;
  const template = dialog.querySelector<HTMLTemplateElement>('#file-template')!;
  const status = dialog.querySelector<HTMLElement>('#order-status')!;
  const listeners = new AbortController();
  const { signal } = listeners;
  const pdfs = new Map<Element, OpenedPdf>();

  function update(): void {
    const rows = [...list.children];
    rows.forEach((row, index) => {
      row.querySelector<HTMLButtonElement>('[data-move="-1"]')!.disabled = index === 0;
      row.querySelector<HTMLButtonElement>('[data-move="1"]')!.disabled = index === rows.length - 1;
      row.querySelector<HTMLButtonElement>('[data-remove]')!.disabled = rows.length === 1;
    });
  }

  for (const pdf of files) {
    const row = (template.content.cloneNode(true) as DocumentFragment).querySelector('li')!;
    row.querySelector('.file-title')!.textContent = pdf.file.name;
    const pages = pdf.document.numPages;
    row.querySelector('.file-pages')!.textContent = translate(pages === 1 ? 'pageCountOne' : 'pageCount').replace('{n}', String(pages));
    for (const [selector, key] of [['[data-move="-1"]', 'moveFileUp'], ['[data-move="1"]', 'moveFileDown'], ['[data-remove]', 'removeFile']] as const) {
      row.querySelector(selector)!.setAttribute('aria-label', `${translate(key)}: ${pdf.file.name}`);
    }
    pdfs.set(row, pdf);
    list.append(row);
  }
  update();

  list.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    const row = button?.closest('li');
    if (!button || !row) return;
    if (button.dataset.remove !== undefined) {
      const near = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      update();
      near?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
      return;
    }
    if (button.dataset.move === '1') row.nextElementSibling!.after(row);
    else row.previousElementSibling!.before(row);
    update();
    // At the end of the list the button is disabled: go on with the other one.
    (button.disabled ? row.querySelector<HTMLElement>('[data-move]:not(:disabled)') : button)?.focus();
    status.textContent = translate('filePlace').replace('{name}', pdfs.get(row)!.file.name).replace('{n}', String([...list.children].indexOf(row) + 1));
  }, { signal });
  const sortable = Sortable.create(list, {
    animation: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150,
    forceFallback: true, fallbackTolerance: 5, delay: 300, delayOnTouchOnly: true, touchStartThreshold: 5, filter: 'button', preventOnFilter: false,
    onEnd: update,
  });

  return new Promise(resolve => {
    const finish = (result: OpenedPdf[] | undefined): void => {
      listeners.abort();
      sortable.destroy();
      list.replaceChildren();
      status.textContent = '';
      dialog.close();
      resolve(result);
    };
    dialog.querySelector('#order-confirm')!.addEventListener('click', () => finish([...list.children].map(row => pdfs.get(row)!)), { signal });
    dialog.querySelector('#order-cancel')!.addEventListener('click', () => finish(undefined), { signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(undefined); }, { signal });
    dialog.showModal();
    dialog.querySelector<HTMLElement>('#order-title')!.focus();
  });
}
