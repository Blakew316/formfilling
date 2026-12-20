/**
 * The open document saved in another window of the site. library.ts tells every window which document
 * changed and merges a stale window's save into the stored copy, so nothing is lost there; this brings the
 * stored copy into this window's editor too, instead of it showing only its own changes until reopened.
 *
 * It waits while the person is typing in a text box or a form field and runs once they leave it, and it
 * merges anything done here while the stored copy was being read, so it never replaces fresh input.
 */
import { useEffect, useRef, type Dispatch } from 'react';
import { withTurns } from '../engine/pages';
import type { Content, EditorAction } from '../state/editor';
import { loadDoc, watchLibrary } from '../state/library';
import { baseOf, canonical, mergeDocs, type SyncDoc } from '../state/sync';
import type { OpenDocument } from './context';
import { openDocument } from './openDocument';
import { rebind } from './rebind';
import { alignSaved } from './relayout';
import { baselineRatio } from './textMetrics';

/**
 * The editor's content after the stored copy is taken in. `before` is what this window had saved when it
 * started reading, `mine` what it holds now, `stored` what the library holds (both windows' changes).
 * Changes made here since `before` are kept on top; the rest comes from `stored`.
 */
export function takeStored(before: Content, mine: Content, stored: Content): Content {
  if (mine === before) return stored;
  const copy = (content: Content, updatedAt: number): SyncDoc => ({ id: '', name: '', pages: 0, createdAt: 0, filled: 0, signed: false, updatedAt, pdf: '', content });
  return mergeDocs(baseOf(copy(before, 0)), copy(mine, 2), copy(stored, 1)).content;
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The focused element takes typing: a text box being written, or one of the PDF's own fields. */
function typingInField(): boolean {
  const el = document.activeElement;
  return !!el && !!el.closest('.page') && el.matches('textarea, select, input:not([type=checkbox]):not([type=radio])');
}

interface Options {
  doc: OpenDocument;
  setDoc: (doc: OpenDocument) => void;
  present: Content;
  editingId: string | null;
  dispatch: Dispatch<EditorAction>;
  /** Writes this window's waiting changes; false when they could not be stored. */
  flush: () => Promise<boolean>;
  notify: (message: string) => void;
}

export function useOtherWindow(o: Options): void {
  const live = useRef(o);
  live.current = o;
  const waiting = useRef(false);
  const resume = useRef<(() => void) | null>(null);

  useEffect(() => {
    const id = o.doc.id;
    let running = false;
    let again = false;
    let gone = false;
    // This window's own saves reach the channel too. Each is counted as it finishes (watchLibrary runs then;
    // its message arrives a task later) and skipped on arrival.
    let own = 0;
    const unwatch = watchLibrary((c) => {
      if (c.id === id) own++;
    });

    async function take(): Promise<void> {
      if (gone) return;
      if (live.current.editingId || typingInField()) {
        waiting.current = true;
        return;
      }
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        // This window's own changes go in first; library.ts merges them with the other window's.
        if (!(await live.current.flush())) return;
        const before = live.current.present;
        const record = await loadDoc(id);
        // Deleted in the other window: nothing to take, and saving here does not bring it back (library.ts).
        if (!record || gone) return;
        let doc = live.current.doc;
        const moved = !sameBytes(record.bytes, doc.bytes);
        if (moved) {
          // Pages were edited there: open the new file here, as a page edit made here does (src/ui/usePages.ts).
          const { openPdf } = await import('../pdf/pdfjs');
          const pdf = await openPdf(record.bytes, { scan: {}, password: doc.password });
          if (gone) return void pdf.proxy.loadingTask.destroy();
          const old = doc;
          doc = await openDocument(id, record.name, record.bytes, pdf);
          live.current.setDoc(doc);
          setTimeout(() => void old.proxy.loadingTask.destroy(), 4000);
        } else if (record.name !== doc.name) live.current.setDoc({ ...doc, name: record.name });
        // The stored copy as the editor holds content: on the pages as shown here (a copy saved before pages were turned
        // in the view, or by a window that shows them another way, says so in Content.turns), then bound to the blanks
        // open here, without the places stored with it (src/ui/rebind.ts). This window's own content is so already.
        const stored = rebind(alignSaved(record.content, doc.pages), doc.fields, baselineRatio);
        const here = (c: Content) => canonical(withTurns(c, doc.pages));
        if (!moved && canonical(stored) === here(before)) return;
        const mine = live.current.present;
        const merged = takeStored(before, mine, stored);
        // Saved once more as usual; that save also replaces one still waiting from before the merge, which
        // lacks the other window's changes. The other window finds nothing new in it and saves nothing.
        if (canonical(merged) !== here(mine)) live.current.dispatch({ type: 'edit', update: () => merged, select: null });
        live.current.notify('Changed in another window');
      } catch {
        // The stored copy could not be read or opened. This window keeps what it shows; its saves still merge.
      } finally {
        running = false;
        if (again) {
          again = false;
          void take();
        }
      }
    }

    let channel: BroadcastChannel | null = null;
    try {
      channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('suitup-library') : null;
    } catch {
      channel = null;
    }
    if (channel) {
      channel.onmessage = (e: MessageEvent<unknown>) => {
        if (e.data !== id) return;
        if (own > 0) own--;
        else void take();
      };
    }
    // A reload that waited for typing to end runs once the person leaves the field or the text box closes.
    const go = () =>
      setTimeout(() => {
        if (!waiting.current || live.current.editingId || typingInField()) return;
        waiting.current = false;
        void take();
      }, 0);
    resume.current = go;
    document.addEventListener('focusout', go);
    return () => {
      gone = true;
      unwatch();
      channel?.close();
      document.removeEventListener('focusout', go);
      resume.current = null;
    };
  }, [o.doc.id]);

  // A text box can close without focus leaving the page (Enter, Escape, Tab to the next blank).
  useEffect(() => {
    if (!o.editingId && waiting.current) resume.current?.();
  }, [o.editingId]);
}
