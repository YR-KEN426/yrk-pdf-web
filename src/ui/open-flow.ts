import { drawingKind, isDrawing, openDrawing, type DrawingNotes } from '../cad/drawing';
import type { TranslationKey } from '../i18n';
import { OpenProblem, maxFileBytes, openPdf, type OpenedPdf } from '../pdf/open';
import type { PicturePaper } from '../pdf/paper';
import { pictureFormat, readPicture, type Picture } from '../pdf/pictures';
import { orderFiles } from './order-files';
import { problems } from './problems';
import type { Tool, Workspace } from './workspace';

/** What the chosen files are for: a tool, or more pages for the work that is open. */
type Purpose = Tool | 'add' | undefined;

/** A chosen file that can be read: a PDF or a picture. */
interface Opened {
  name: string;
  pages?: number;
  pdf?: OpenedPdf;
  picture?: Picture;
}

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
  const loading = find<HTMLElement>('#loading-title');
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
  const busy = (): boolean => opening !== undefined || workspace.locked || ['#ask-dialog', '#order-dialog', '#split-dialog', '#sheets-dialog', '#images-dialog', '#place-dialog', '#viewer-dialog', '#edit-dialog', '#watermark-dialog', '#edges-dialog', '#signature-dialog', '#amount-dialog', '#stamp-dialog'].some(id => find<HTMLDialogElement>(id).open);

  async function open(files: File[], purpose: Purpose): Promise<void> {
    if (busy() || !files.length) return;
    const controller = opening = new AbortController();
    const { signal } = controller;
    /** Open files that are not in the workspace yet. */
    const pdfs = new Set<OpenedPdf>();
    let current: File | undefined;
    /** What is over the limit, with the files that are open already. */
    let total: number | undefined;
    const read = async (file: File, made = false, drawing?: DrawingNotes): Promise<OpenedPdf | undefined> => {
      const pdf = await openPdf(file, { askPassword, signal });
      if (!pdf) return undefined;
      const opened = { ...pdf, ...made && { made }, ...drawing && { drawing } };
      pdfs.add(opened);
      return signal.aborted ? undefined : opened;
    };
    try {
      setText(loading, 'loading');
      show('loading');
      // Of a drawing only its PDF counts, once there is one. The drawing itself has a limit of its own.
      let size = files.reduce((sum, file) => sum + (isDrawing(file.name) ? 0 : file.size), purpose === 'add' ? workspace.size : 0);
      if (size > maxFileBytes) {
        total = size;
        throw new OpenProblem('tooLarge');
      }
      let items: Opened[] = [];
      for (const file of files) {
        current = file;
        passwordFile.textContent = file.name;
        const start = new Uint8Array(await file.slice(0, 16).arrayBuffer());
        if (signal.aborted) return;
        const kind = drawingKind(file.name, start);
        if (kind || isDrawing(file.name)) {
          if (!kind) throw new OpenProblem('drawing');
          setText(loading, 'loadingDrawing');
          const drawing = await openDrawing(file, kind, signal);
          if (!drawing) return;
          // The PDF of a drawing can be much larger than the drawing.
          size += drawing.file.size - (isDrawing(file.name) ? 0 : file.size);
          if (size > maxFileBytes) throw new OpenProblem('drawingTooComplex');
          const pdf = await read(drawing.file, false, drawing.notes);
          if (!pdf) return;
          items.push({ name: file.name, pages: pdf.document.numPages, pdf });
          setText(loading, 'loading');
        } else if (pictureFormat(start)) {
          items.push({ name: file.name, picture: await readPicture(file) });
          if (signal.aborted) return;
        } else {
          const pdf = await read(file);
          if (!pdf) return;
          items.push({ name: file.name, pages: pdf.document.numPages, pdf });
        }
        show('loading');
      }
      if (items.length > 1 || items.some(item => item.picture)) {
        dialog.close();
        const answer = await orderFiles(items, translate);
        if (!answer) return;
        items = answer.files;
        if (items.some(item => item.picture)) {
          current = undefined;
          show('loading');
          items = await joinPictures(items, answer.paper, read);
          if (signal.aborted) return;
          // Pictures that were converted can be much larger than the files they come from.
          size = items.reduce((sum, item) => sum + item.pdf!.file.size, purpose === 'add' ? workspace.size : 0);
          if (size > maxFileBytes) {
            total = size;
            throw new OpenProblem('tooLarge');
          }
        }
      }
      if (dialog.open) dialog.close();
      const ordered = items.map(item => item.pdf!);
      for (const pdf of ordered) pdfs.delete(pdf); // What is left over is closed below.
      if (purpose === 'add') workspace.add(ordered);
      else await workspace.open(ordered, purpose);
    } catch (error) {
      if (controller.signal.aborted) return;
      const [titleKey, detailKey] = problems[error instanceof OpenProblem ? error.kind : 'unknown'];
      setText(title, titleKey);
      setText(detail, detailKey);
      // The user compares the size with the limit in the message.
      const large = error instanceof OpenProblem && (error.kind === 'tooLarge' || error.kind === 'drawingTooLarge');
      const size = total ?? current?.size ?? files.reduce((sum, file) => sum + file.size, 0);
      problemFile.hidden = !large && (files.length === 1 || !current);
      problemFile.textContent = [current?.name ?? (files.length === 1 && purpose !== 'add' ? files[0]!.name : ''), large ? `${(size / 1024 / 1024).toFixed(1)} MB` : ''].filter(Boolean).join(' · ');
      show('problem');
    } finally {
      for (const pdf of pdfs) void pdf.close();
      if (opening === controller) opening = undefined;
    }
  }

  /** Makes one PDF of all pictures that follow each other. A file for each of them would need a worker for each. */
  async function joinPictures(items: Opened[], paper: PicturePaper, read: (file: File, made: boolean) => Promise<OpenedPdf | undefined>): Promise<Opened[]> {
    const { picturesToPdf } = await import('../pdf/picture-pages');
    const joined: Opened[] = [];
    for (let index = 0; index < items.length; index++) {
      const { name, picture } = items[index]!;
      if (!picture) {
        joined.push(items[index]!);
        continue;
      }
      const pictures = [picture];
      while (items[index + 1]?.picture) pictures.push(items[++index]!.picture!);
      const file = new File([await picturesToPdf(pictures, paper)], `${name.replace(/\.[^.]*$/, '')}.pdf`, { type: 'application/pdf' });
      const pdf = await read(file, true);
      if (!pdf) return [];
      joined.push({ name, pdf });
    }
    return joined;
  }

  for (const button of document.querySelectorAll<HTMLElement>('[data-choose-file]')) {
    button.addEventListener('click', () => {
      // "Choose another" after a problem goes on with what the user was doing.
      if (!dialog.contains(button)) purpose = button.dataset.chooseFile as Purpose || undefined;
      if (dialog.open) dialog.close();
      input.accept = purpose === 'images' ? 'image/*' : '.pdf,.ai,.dwg,.dxf,application/pdf,image/*';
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

  // Nothing of a file stays in a closed dialog.
  dialog.addEventListener('close', () => { if (!dialog.open) passwordFile.textContent = problemFile.textContent = ''; });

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
