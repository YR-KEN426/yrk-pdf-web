import { keep, release, untouched } from '../pdf/kept';
import type { Ask } from './ask';
import { download } from './download';

interface SavePicker {
  showSaveFilePicker?(options: { suggestedName: string; types: { accept: Record<string, string[]> }[] }): Promise<FileSystemFileHandle>;
}
const picker = window as Window & SavePicker;

/** Only some browsers let a page write where the user chooses. Phones are left out: this was made for computers. */
export const canSaveAs = (): boolean => !!picker.showSaveFilePicker && !/Android/i.test(navigator.userAgent);

/** `lost`: the chosen file may be damaged, and only a download was started in its place. */
export type Saved = 'chosen' | 'downloaded' | 'lost' | undefined;

/**
 * Lets the user choose the name and folder of a finished file. The browser asks before it replaces another file.
 * Choosing a file can empty it at once, so everything that is still needed must be in memory before that.
 * The caller keeps the page from changing meanwhile. Resolves to undefined when nothing was written,
 * and throws before the choice when a file cannot be read.
 */
export async function saveAs(blob: Blob, name: string, open: Iterable<File>, ask: Ask, signal: AbortSignal): Promise<Saved> {
  const copied = new Set<File>();
  try {
    // A file that cannot be copied stops this. It could be the one the user chooses.
    for (const file of open) if (await keep(file)) copied.add(file);
    return await write(blob, name, ask, signal);
  } finally {
    // Names do not tell which file was chosen: Windows has short ones, and another folder can have the same.
    for (const file of copied) if (await untouched(file)) release(file);
  }
}

async function write(blob: Blob, name: string, ask: Ask, signal: AbortSignal): Promise<Saved> {
  const choose = () => picker.showSaveFilePicker!({ suggestedName: name, types: [{ accept: { 'application/pdf': ['.pdf'] } }] });
  let handle: FileSystemFileHandle | undefined;
  while (!handle) {
    if (signal.aborted) return undefined;
    // The browser opens the window only shortly after a click, and a large file or a warning takes longer.
    if (!navigator.userActivation.isActive && !await ask({ title: 'saveAsReady', details: ['saveAsReadyDetail'], confirm: 'saveAsChoose' }, signal)) return undefined;
    try {
      handle = await choose();
    } catch (error) {
      const reason = error instanceof DOMException ? error.name : '';
      if (reason === 'AbortError') return undefined;
      if (reason === 'SecurityError' && !navigator.userActivation.isActive) continue; // The click got too old just now.
      download(blob, name); // No file was chosen, so none is damaged.
      return 'downloaded';
    }
  }
  let writer: FileSystemWritableFileStream | undefined;
  try {
    writer = await handle.createWritable();
    await writer.write(blob);
    await writer.close();
    if ((await handle.getFile()).size === blob.size) return 'chosen';
  } catch {
    await writer?.abort().catch(() => {});
  }
  download(blob, name);
  void ask({ title: 'saveAsFailed', details: ['saveAsFailedDetail'] });
  return 'lost';
}
