import { Zip, ZipPassThrough } from 'fflate';

export interface ZipFile {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Packs files as they are made. PDFs are compressed already, so they are only stored. */
export class ZipWriter {
  /** Blobs, because a browser can move them out of the memory. */
  readonly #chunks: Blob[] = [];
  readonly #names = new Set<string>();
  #error: Error | undefined;
  readonly #zip = new Zip((error, chunk) => {
    if (error) this.#error = error;
    else this.#chunks.push(new Blob([chunk as Uint8Array<ArrayBuffer>]));
  });

  add({ name, bytes }: ZipFile): void {
    let free = name;
    for (let number = 2; this.#names.has(free.toLowerCase()); number++) free = name.replace(/(\.\w+)?$/, ` (${number})$1`);
    this.#names.add(free.toLowerCase());
    const entry = new ZipPassThrough(free);
    this.#zip.add(entry);
    entry.push(bytes, true);
  }

  finish(): Blob {
    this.#zip.end();
    if (this.#error) throw this.#error;
    return new Blob(this.#chunks, { type: 'application/zip' });
  }
}
