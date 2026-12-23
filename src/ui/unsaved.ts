/** Remembers whether there is work the user has not downloaded, and asks the browser to warn before the tab closes. */
export class Unsaved {
  #changed = false;

  constructor(
    private readonly notice: Pick<HTMLElement, 'hidden'>,
    private readonly target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window,
  ) {}

  get changed(): boolean {
    return this.#changed;
  }

  set changed(value: boolean) {
    this.#changed = value;
    // Phones may never show the browser's warning, so the page says it too.
    this.notice.hidden = !value;
    // Listening only while needed keeps the page eligible for the browser's back/forward cache.
    if (value) this.target.addEventListener('beforeunload', this.#warn);
    else this.target.removeEventListener('beforeunload', this.#warn);
  }

  readonly #warn = (event: Event): void => { event.preventDefault(); };
}
