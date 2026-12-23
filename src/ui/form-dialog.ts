/** Shows a dialog with a form. Resolves to what `read` gives when the user confirms, or to undefined when they cancel. */
export function askForm<T>(id: string, { read, update }: { read(): T; update?(): void }): Promise<T | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>(id)!;
  const form = dialog.querySelector('form')!;
  const listeners = new AbortController();
  const { signal } = listeners;
  if (update) form.addEventListener('input', update, { signal });
  update?.();
  return new Promise(resolve => {
    const finish = (answer: T | undefined): void => {
      listeners.abort();
      dialog.close();
      resolve(answer);
    };
    form.addEventListener('submit', event => { event.preventDefault(); finish(read()); }, { signal });
    dialog.querySelector('[data-cancel]')!.addEventListener('click', () => finish(undefined), { signal });
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(undefined); }, { signal });
    dialog.showModal();
  });
}
