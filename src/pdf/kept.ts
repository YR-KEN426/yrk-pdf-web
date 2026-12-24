/** Bytes of chosen files that may be written over. The browser stops reading a file once it changes on the disk. */
const kept = new WeakMap<File, Blob>();

/** What a file held when it was chosen. */
export const contentOf = (file: File): Blob => kept.get(file) ?? file;

/** Copies a file into memory, so its pages can still be saved after the file on the disk is gone. False when there is a copy already. */
export async function keep(file: File): Promise<boolean> {
  if (kept.has(file)) return false;
  kept.set(file, new Blob([await file.arrayBuffer()]));
  return true;
}

/** Whether the file on the disk still holds what its copy does. */
export async function untouched(file: File): Promise<boolean> {
  try {
    const [now, then] = (await Promise.all([file.arrayBuffer(), contentOf(file).arrayBuffer()])).map(buffer => new Uint8Array(buffer)) as [Uint8Array, Uint8Array];
    return now.length === then.length && now.every((byte, at) => byte === then[at]);
  } catch {
    return false;
  }
}

/** Goes back to the file on the disk. Then a change by another program is noticed again, and not written over. */
export function release(file: File): void {
  kept.delete(file);
}
