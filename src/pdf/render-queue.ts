/** Runs a few jobs at a time, lowest key first. A job that is still waiting can be taken out. */
export class RenderQueue {
  readonly #waiting = new Map<number, () => Promise<void>>();
  #running = 0;

  constructor(private readonly limit: number) {}

  add(key: number, job: () => Promise<void>): void {
    this.#waiting.set(key, job);
    this.#next();
  }

  delete(key: number): void {
    this.#waiting.delete(key);
  }

  clear(): void {
    this.#waiting.clear();
  }

  #next(): void {
    while (this.#running < this.limit && this.#waiting.size) {
      const key = Math.min(...this.#waiting.keys());
      const job = this.#waiting.get(key)!;
      this.#waiting.delete(key);
      this.#running++;
      void (async () => job())().catch(() => {}).finally(() => {
        this.#running--;
        this.#next();
      });
    }
  }
}
