import type { TranslationKey } from '../i18n';
import { OpenProblem, openPdf, type OpenedPdf } from '../pdf/open';
import { problems } from './problems';

function find<T extends Element>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

export interface OpenFlowOptions {
  translate(key: TranslationKey): string;
  onOpen(pdf: OpenedPdf): Promise<void>;
}

/** File picking, drag and drop, and the loading, password and problem dialog. An open file stays open if the next one fails. */
export function setupOpenFlow({ translate, onOpen }: OpenFlowOptions): void {
  const input = find<HTMLInputElement>('#file-input');
  const dialog = find<HTMLDialogElement>('#open-dialog');
  const form = find<HTMLFormElement>('#password-form');
  const password = find<HTMLInputElement>('#password');
  const showPassword = find<HTMLInputElement>('#show-password');
  const wrong = find<HTMLElement>('#password-error');
  const title = find<HTMLElement>('#problem-title');
  const detail = find<HTMLElement>('#problem-detail');
  let opening: AbortController | undefined;
  let answer: ((value: string | undefined) => void) | undefined;

  function show(panel: 'loading' | 'password' | 'problem'): void {
    for (const section of dialog.querySelectorAll<HTMLElement>('[data-panel]')) {
      section.hidden = section.dataset.panel !== panel;
    }
    dialog.setAttribute('aria-labelledby', `${panel}-title`);
    if (!dialog.open) dialog.showModal();
    // The control that had the focus may be hidden now. Moving it also makes screen readers read the new panel.
    (panel === 'password' ? password : find<HTMLElement>(`#${panel}-title`)).focus();
  }

  function setText(element: HTMLElement, key: TranslationKey): void {
    element.dataset.i18n = key; // Lets a language change translate it again.
    element.textContent = translate(key);
  }

  function clearPassword(): void {
    password.value = '';
    password.type = 'password';
    showPassword.checked = false;
  }

  function askPassword(wrongPassword: boolean): Promise<string | undefined> {
    clearPassword();
    wrong.hidden = !wrongPassword;
    password.setAttribute('aria-invalid', String(wrongPassword));
    password.setAttribute('aria-describedby', wrongPassword ? 'password-error password-note' : 'password-note');
    show('password');
    return new Promise(resolve => { answer = resolve; });
  }

  function reply(value: string | undefined): void {
    answer?.(value);
    answer = undefined;
    clearPassword();
  }

  function cancel(): void {
    opening?.abort();
    opening = undefined; // Another file can be opened even if the cancelled one is still stopping.
    reply(undefined);
    dialog.close();
  }

  /** A file being opened, or a warning waiting for an answer, comes first. */
  const busy = (): boolean => opening !== undefined || find<HTMLDialogElement>('#ask-dialog').open;

  async function open(files: File[]): Promise<void> {
    if (busy() || !files.length) return;
    const controller = opening = new AbortController();
    try {
      if (files.length > 1) throw new OpenProblem('multiple');
      show('loading');
      const pdf = await openPdf(files[0]!, { askPassword, signal: controller.signal });
      if (controller.signal.aborted) void pdf?.close();
      if (!pdf || controller.signal.aborted) return;
      dialog.close();
      await onOpen(pdf);
    } catch (error) {
      if (controller.signal.aborted) return;
      const [titleKey, detailKey] = problems[error instanceof OpenProblem ? error.kind : 'unknown'];
      setText(title, titleKey);
      setText(detail, detailKey);
      show('problem');
    } finally {
      if (opening === controller) opening = undefined;
    }
  }

  for (const button of document.querySelectorAll('[data-choose-file]')) {
    button.addEventListener('click', () => {
      if (dialog.open) dialog.close();
      input.click();
    });
  }
  input.addEventListener('change', () => {
    const files = [...input.files ?? []];
    input.value = ''; // Choosing the same file again must fire another change.
    void open(files);
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const value = password.value;
    show('loading');
    reply(value);
  });
  showPassword.addEventListener('change', () => { password.type = showPassword.checked ? 'text' : 'password'; });
  for (const button of dialog.querySelectorAll('[data-cancel]')) button.addEventListener('click', cancel);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    cancel();
  });

  // Always take over file drops: the browser would otherwise leave the page to show the file.
  const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') ?? false;
  const highlight = (on: boolean): void => { document.body.classList.toggle('dropping', on); };
  window.addEventListener('dragover', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const accept = !busy();
    event.dataTransfer!.dropEffect = accept ? 'copy' : 'none';
    highlight(accept);
  });
  window.addEventListener('dragleave', event => { if (!event.relatedTarget) highlight(false); });
  window.addEventListener('drop', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    highlight(false);
    void open([...event.dataTransfer!.files]);
  });
}
