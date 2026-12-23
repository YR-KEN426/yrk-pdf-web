import type { TranslationKey } from '../i18n';

export interface Question {
  title: TranslationKey;
  details: TranslationKey[];
  /** Label of the button that goes on. Without it the dialog only informs. */
  confirm?: TranslationKey;
}

export type Ask = (question: Question, signal?: AbortSignal) => Promise<boolean>;

/** A dialog for warnings and problems. Resolves to true only when the user chooses to go on. */
export function createAsk(translate: (key: TranslationKey) => string): Ask {
  const dialog = document.querySelector<HTMLDialogElement>('#ask-dialog')!;
  const title = dialog.querySelector<HTMLElement>('#ask-title')!;
  const details = dialog.querySelector<HTMLElement>('#ask-details')!;
  const confirm = dialog.querySelector<HTMLButtonElement>('#ask-confirm')!;
  const cancel = dialog.querySelector<HTMLButtonElement>('#ask-cancel')!;

  function setText(element: HTMLElement, key: TranslationKey): void {
    element.dataset.i18n = key; // Lets a language change translate it again.
    element.textContent = translate(key);
  }

  /** Resolves when no other dialog is open, so two never stack. */
  async function turn(signal?: AbortSignal): Promise<void> {
    let other: HTMLDialogElement | null;
    while (!signal?.aborted && (other = document.querySelector<HTMLDialogElement>('dialog[open]'))) {
      const open = other;
      await new Promise<unknown>(resolve => {
        open.addEventListener('close', resolve, { once: true });
        signal?.addEventListener('abort', resolve, { once: true });
      });
    }
  }

  const show = (question: Question, signal?: AbortSignal): Promise<boolean> => new Promise(resolve => {
    if (signal?.aborted) return resolve(false);
    setText(title, question.title);
    details.replaceChildren(...question.details.map(key => {
      const paragraph = document.createElement('p');
      setText(paragraph, key);
      return paragraph;
    }));
    confirm.hidden = !question.confirm;
    if (question.confirm) setText(confirm, question.confirm);
    setText(cancel, question.confirm ? 'cancel' : 'close');

    const listeners = new AbortController();
    const finish = (answer: boolean): void => {
      listeners.abort();
      dialog.close();
      resolve(answer);
    };
    const options = { signal: listeners.signal };
    confirm.addEventListener('click', () => finish(true), options);
    cancel.addEventListener('click', () => finish(false), options);
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); }, options);
    signal?.addEventListener('abort', () => finish(false), options);
    dialog.showModal();
    title.focus();
  });

  let last: Promise<unknown> = Promise.resolve();
  return (question, signal) => {
    // One question at a time: two that wait for the same dialog must not share an answer.
    const answer = last.then(() => turn(signal)).then(() => show(question, signal));
    last = answer;
    return answer;
  };
}
