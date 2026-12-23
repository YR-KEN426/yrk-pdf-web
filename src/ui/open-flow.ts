import type { TranslationKey } from '../i18n';
import { OpenProblem, maxFileBytes, openPdf, type OpenedPdf } from '../pdf/open';
import { orderFiles } from './order-files';
import { problems } from './problems';
import type { Tool, Workspace } from './workspace';

/** What the chosen files are for: a tool, or more pages for the work that is open. */
type Purpose = Tool | 'add' | undefined;

function find<T extends Element>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

export interface OpenFlowOptions {
  translate(key: TranslationKey): string;
  workspace: Workspace;
}

/** File picking, drag and drop, and the loading, password and problem dialog. An open file stays open if the next one fails. */
export function setupOpenFlow({ translate, workspace }: OpenFlowOptions): void {
  const input = find<HTMLInputElement>('#file-input');
  const dialog = find<HTMLDialogElement>('#open-dialog');
  const form = find<HTMLFormElement>('#password-form');
  const password = find<HTMLInputElement>('#password');
  const showPassword = find<HTMLInputElement>('#show-password');
  const wrong = find<HTMLElement>('#password-error');
  const title = find<HTMLElement>('#problem-title');
  const detail = find<HTMLElement>('#problem-detail');
  const passwordFile = find<HTMLElement>('#password-file');
  const problemFile = find<HTMLElement>('#problem-file');
  let purpose: Purpose;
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
    password.setAttribute('aria-describedby', wrongPassword ? 'password-error password-file password-note' : 'password-file password-note');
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
  const busy = (): boolean => opening !== undefined || ['#ask-dialog', '#order-dialog', '#split-dialog'].some(id => find<HTMLDialogElement>(id).open);

  async function open(files: File[], purpose: Purpose): Promise<void> {
    if (busy() || !files.length) return;
    const controller = opening = new AbortController();
    let pdfs: OpenedPdf[] = [];
    let current: File | undefined;
    try {
      show('loading');
      const size = files.reduce((sum, file) => sum + file.size, purpose === 'add' ? workspace.size : 0);
      if (size > maxFileBytes) throw new OpenProblem('tooLarge');
      for (const file of files) {
        current = file;
        passwordFile.textContent = file.name;
        const pdf = await openPdf(file, { askPassword, signal: controller.signal });
        if (pdf) pdfs.push(pdf);
        if (!pdf || controller.signal.aborted) return;
        show('loading');
      }
      dialog.close();
      if (pdfs.length > 1) {
        const all = pdfs;
        const ordered = await orderFiles(all, translate);
        pdfs = all.filter(pdf => !ordered?.includes(pdf)); // What is left over is closed below.
        if (!ordered) return;
        await use(ordered, purpose);
        return;
      }
      const opened = pdfs;
      pdfs = [];
      await use(opened, purpose);
    } catch (error) {
      if (controller.signal.aborted) return;
      const [titleKey, detailKey] = problems[error instanceof OpenProblem ? error.kind : 'unknown'];
      setText(title, titleKey);
      setText(detail, detailKey);
      problemFile.hidden = files.length === 1 || !current;
      problemFile.textContent = current?.name ?? '';
      show('problem');
    } finally {
      for (const pdf of pdfs) void pdf.close();
      if (opening === controller) opening = undefined;
    }
  }

  async function use(pdfs: OpenedPdf[], purpose: Purpose): Promise<void> {
    if (purpose === 'add') workspace.add(pdfs);
    else await workspace.open(pdfs, purpose);
  }

  for (const button of document.querySelectorAll<HTMLElement>('[data-choose-file]')) {
    button.addEventListener('click', () => {
      // "Choose another" after a problem goes on with what the user was doing.
      if (!dialog.contains(button)) purpose = button.dataset.chooseFile as Purpose || undefined;
      if (dialog.open) dialog.close();
      input.click();
    });
  }
  input.addEventListener('change', () => {
    const files = [...input.files ?? []];
    input.value = ''; // Choosing the same file again must fire another change.
    void open(files, purpose);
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
    // Dropped next to open pages, files join them. Nothing is lost that way, and undo takes them out again.
    purpose = document.body.classList.contains('working') ? 'add' : undefined;
    void open([...event.dataTransfer!.files], purpose);
  });
}
