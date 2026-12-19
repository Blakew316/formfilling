/**
 * When the editor writes its content to the library: shortly after each change, at once when asked
 * (closing the document, hiding or leaving the page), and not at all when the content on screen is
 * the content last written. That last rule is what lets undoing back to the saved state count as a
 * change: it is compared with what was written, not with what the document opened with.
 *
 * A write that fails stays queued until a newer change replaces it, so the next flush (closing the
 * document, hiding the page) writes it again instead of closing without it. There is no retry on a
 * timer: one firing after the document was closed and opened again would write over newer work.
 */

export type SaveState = 'saved' | 'saving' | 'error';

export interface Autosave<T extends object> {
  /** The content on screen is now `content`. Queues a write unless it is what was last written. */
  change(content: T): void;
  /** Writes the queued content now. The write itself starts before this returns its promise. */
  flush(): Promise<void>;
}

export interface AutosaveOptions<T extends object> {
  /** Content already stored (what the document opened with). */
  saved: T;
  write: (content: T) => Promise<void>;
  /** Quiet time after a change before it is written, in ms. */
  delay: number;
  onState: (state: SaveState) => void;
}

export function createAutosave<T extends object>({ saved, write, delay, onState }: AutosaveOptions<T>): Autosave<T> {
  /** What storage holds, as far as this editor knows; null after a failed write. */
  let written: T | null = saved;
  let queued: T | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  async function flush(): Promise<void> {
    stop();
    const content = queued;
    if (!content) return;
    queued = null;
    // Called before any await so the write is under way even if the page is closing.
    const done = write(content);
    written = content;
    try {
      await done;
      if (!queued) onState('saved');
    } catch {
      if (written === content) written = null;
      onState('error');
      // Nothing newer to write: kept, so closing the document tries it again rather than losing it.
      queued ??= content;
    }
  }

  function change(content: T): void {
    stop();
    if (content === written) {
      queued = null;
      onState('saved');
      return;
    }
    queued = content;
    onState('saving');
    timer = setTimeout(() => void flush(), delay);
  }

  return { change, flush };
}
