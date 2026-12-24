import type { TranslationKey } from '../i18n';
import { amountInEnglish, amountInThai, parseAmount } from '../thai/amount-in-words';
import { askForm } from './form-dialog';

/** Asks for an amount of money and gives it in words. `start` is the text the user already has, which may be an amount. */
export function askAmount(start: string, translate: (key: TranslationKey) => string): Promise<string | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>('#amount-dialog')!;
  const input = dialog.querySelector<HTMLInputElement>('#amount-input')!;
  const [thai, english] = ['#amount-thai', '#amount-english'].map(id => dialog.querySelector<HTMLElement>(id)!) as [HTMLElement, HTMLElement];
  const confirm = dialog.querySelector<HTMLButtonElement>('[type="submit"]')!;
  input.value = parseAmount(start) === undefined ? '' : start.trim();
  const read = (): string => (dialog.querySelector<HTMLInputElement>('[name="amount-language"]:checked')!.value === 'th' ? thai : english).textContent!;
  return askForm('#amount-dialog', {
    read,
    update() {
      const amount = parseAmount(input.value);
      thai.textContent = amount === undefined ? '' : amountInThai(amount);
      english.textContent = amount === undefined ? '' : amountInEnglish(amount);
      confirm.disabled = amount === undefined;
      dialog.querySelector('#amount-problem')!.textContent = amount === undefined && input.value.trim() ? translate('amountWrong') : '';
    },
  }).finally(() => { input.value = thai.textContent = english.textContent = ''; });
}
