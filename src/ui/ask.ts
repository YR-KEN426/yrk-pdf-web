import type { TranslationKey } from '../i18n';

export interface Question {
  title: TranslationKey;
  details: TranslationKey[];
  /** Label of the button that goes on. Without it the dialog only informs. */
  confirm?: TranslationKey;
  /** Goes in the place of {pages} in the details. */
  pages?: string;
}

/** `over` is the open dialog a question is about. That question shows at once, on top of it: others wait until it closes. */
export type Ask = (question: Question, signal?: AbortSignal, over?: HTMLDialogElement) => Promise<boolean>;

export interface Leaving {
  /** Resolves when the user cancels the dialog, and confirms that when work would get lost. */
  cancelled: Promise<undefined>;
  /** Waits for the answer when the question is open. True when the user drops the work. */
  dropped(): Promise<boolean>;
}

/** Lets the user cancel a dialog with its button or Escape. While `unsaved` says that work would get lost, a question comes first. */
export function whenCancelled(dialog: HTMLDialogElement, button: HTMLElement, unsaved: () => boolean, ask: Ask, signal: AbortSignal): Leaving {
  let answer: Promise<boolean> | undefined;
  const cancelled = new Promise<undefined>(resolve => {
    const leave = async (): Promise<void> => {
      if (answer) return;
      if (unsaved()) {
        answer = ask({ title: 'discardEditTitle', details: ['discardDetail'], confirm: 'discard' }, signal, dialog);
        const sure = await answer;
        if (signal.aborted) return;
        if (!sure) {
          answer = undefined;
          if (!dialog.open) dialog.showModal();
          return;
        }
      }
      resolve(undefined);
    };
    button.addEventListener('click', () => void leave(), { signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); void leave(); }, { signal });
    // Browsers can close a dialog at a second Escape in a row, whatever the page wants.
    dialog.addEventListener('close', () => { if (!dialog.open) void leave(); }, { signal });
  });
  return { cancelled, dropped: async () => await answer ?? false };
}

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

  /** Resolves when no other dialog is open, so two never stack by accident. */
  async function turn(signal?: AbortSignal): Promise<void> {
    let other: HTMLDialogElement | null;
    while (!signal?.aborted && (other = document.querySelector<HTMLDialogElement>('dialog[open]'))) {
      const open = other;
      const listeners = new AbortController();
      await new Promise<unknown>(resolve => {
        open.addEventListener('close', resolve, { signal: listeners.signal });
        signal?.addEventListener('abort', resolve, { signal: listeners.signal });
      });
      listeners.abort();
    }
  }

  const show = (question: Question, signal?: AbortSignal): Promise<boolean> => new Promise(resolve => {
    if (signal?.aborted) return resolve(false);
    setText(title, question.title);
    details.replaceChildren(...question.details.map(key => {
      const paragraph = document.createElement('p');
      setText(paragraph, key);
      if (question.pages) paragraph.textContent = translate(key).replace('{pages}', question.pages);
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
    dialog.addEventListener('close', () => { if (!dialog.open) finish(false); }, options);
    signal?.addEventListener('abort', () => finish(false), options);
    dialog.showModal();
    title.focus();
  });

  let last: Promise<unknown> = Promise.resolve();
  return (question, signal, over) => {
    if (over) return dialog.open ? Promise.resolve(false) : show(question, signal);
    // One question at a time: two that wait for the same dialog must not share an answer.
    const answer = last.then(() => turn(signal)).then(() => show(question, signal));
    last = answer;
    return answer;
  };
}
