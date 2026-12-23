import type { TranslationKey } from '../i18n';
import { everyPages, parseRanges } from '../pdf/ranges';

/** More files than this take long and are rarely what someone wants. */
export const maxParts = 500;

/** Asks how to split. Resolves to the pages of each new file, or undefined when the user cancels. */
export function askSplit(pageCount: number, translate: (key: TranslationKey) => string): Promise<number[][] | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>('#split-dialog')!;
  const form = dialog.querySelector<HTMLFormElement>('#split-form')!;
  const ranges = dialog.querySelector<HTMLInputElement>('#split-ranges')!;
  const size = dialog.querySelector<HTMLInputElement>('#split-size')!;
  const result = dialog.querySelector<HTMLElement>('#split-result')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('#split-confirm')!;
  const listeners = new AbortController();
  const { signal } = listeners;
  let parts: number[][] | undefined;

  function read(): { parts: number[][] } | { message: string } {
    const byRange = form.elements.namedItem('split-by') as RadioNodeList;
    let found: number[][];
    if (byRange.value === 'size') {
      const number = Number(size.value);
      if (!Number.isInteger(number) || number < 1) return { message: translate('splitSizeWrong') };
      found = everyPages(pageCount, number);
    } else {
      const parsed = parseRanges(ranges.value, pageCount);
      if (!Array.isArray(parsed)) {
        if (parsed.kind === 'empty') return { message: translate('splitEmpty') };
        if (parsed.kind === 'text') return { message: translate('splitText').replace('{text}', parsed.text) };
        return { message: translate('splitPage').replace('{page}', String(parsed.page)).replace('{n}', String(pageCount)) };
      }
      found = parsed;
    }
    return found.length > maxParts ? { message: translate('splitTooMany').replace('{n}', String(maxParts)) } : { parts: found };
  }

  function update(): void {
    const answer = read();
    parts = 'parts' in answer ? answer.parts : undefined;
    result.textContent = 'parts' in answer
      ? translate(answer.parts.length === 1 ? 'splitResultOne' : 'splitResult').replace('{n}', String(answer.parts.length))
      : answer.message;
    confirm.disabled = !parts;
  }

  // Typing in a field chooses its option.
  ranges.addEventListener('input', () => { form.querySelector<HTMLInputElement>('#split-by-ranges')!.checked = true; update(); }, { signal });
  size.addEventListener('input', () => { form.querySelector<HTMLInputElement>('#split-by-size')!.checked = true; update(); }, { signal });
  form.addEventListener('change', update, { signal });
  update();

  return new Promise(resolve => {
    const finish = (answer: number[][] | undefined): void => {
      listeners.abort();
      dialog.close();
      resolve(answer);
    };
    form.addEventListener('submit', event => { event.preventDefault(); if (parts) finish(parts); }, { signal });
    dialog.querySelector('#split-cancel')!.addEventListener('click', () => finish(undefined), { signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(undefined); }, { signal });
    dialog.showModal();
    ranges.focus();
  });
}
