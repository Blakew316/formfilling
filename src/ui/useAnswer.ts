/**
 * Writes Step by step's typed answers through the editor, as typing on the page does: see useAnswer.
 */
import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject } from 'react';
import type { Field, Item } from '../engine/types';
import { newId, type Content, type EditorAction, type EditorState } from '../state/editor';
import type { Saved } from '../state/storage';
import { textForField, textsForField } from './fill';
import { spills } from './fit';
import type { FormatContext } from './format';
import { answerOn } from './guideSteps';
import { withInk } from './inkColor';

export interface AnswerDeps {
  live: MutableRefObject<{ state: EditorState; saved: Saved }>;
  dispatch: Dispatch<EditorAction>;
  /** Evens out the answers on one printed line (evenLines, src/ui/fit.ts), as every write from the page does. */
  even: (items: Item[]) => Item[];
  /** Settles a text item once its editing ends (Workspace's commitText); `quiet` leaves "too long" to the caller. */
  commitText: (id: string, before?: string, quiet?: boolean) => void;
  pageWidth: (page: number) => number;
  /** The wording context for a set of answers: the document's date style and page widths (formatContext, src/ui/fill.ts). */
  context: (items: readonly Item[]) => FormatContext;
  /** The document's content now: an answer is settled once a render shows it. */
  present: Content;
}

/**
 * Writes Step by step's answers as typing them on the page does. The answer goes onto its blank as a
 * typed run (a new text item, or the text of the answer already there changed), and once that has
 * rendered commitText settles it exactly as an edit is settled when typing ends: laid into the printed
 * template (phone brackets, date slashes and the document's date style, comb boxes), learned into the
 * details, copied to the blanks that repeat it. It runs after the render because commitText reads the
 * document as it then is. An answer emptied out is removed, as an emptied text box is. Returns true when
 * the answer is too long for its blank, measured as it will be laid out; it is written all the same and
 * flagged, as on the page, and the guide says so on the step.
 */
export function useAnswer({ live, dispatch, even, commitText, pageWidth, context, present }: AnswerDeps): (field: Field, text: string) => boolean {
  const settle = useRef<{ id: string; before: string }[]>([]);
  useEffect(() => {
    if (!settle.current.length) return;
    const list = settle.current;
    settle.current = [];
    for (const s of list) commitText(s.id, s.before, true);
  }, [present, commitText]);

  return useCallback(
    (field: Field, raw: string) => {
      const { state: s, saved } = live.current;
      // One line, as on the page, where a tab becomes a space.
      const text = raw.replace(/[\r\n\t]+/g, ' ');
      const existing = answerOn(field, s.present.items);
      if (!text.trim()) {
        if (existing) dispatch({ type: 'edit', update: (c) => ({ ...c, items: c.items.filter((it) => it.id !== existing.id) }) });
        return false;
      }
      if (existing?.text === text) return false;
      const id = existing?.id ?? newId();
      const typed = existing ? { ...existing, text } : withInk([{ ...textForField(field, ''), id, text }], saved.inkColor)[0];
      settle.current.push({ id, before: existing?.text ?? '' });
      dispatch({
        type: 'edit',
        update: (c) => {
          const items = existing ? c.items.map((it) => (it.id === id ? typed : it)) : even([...c.items, typed]);
          // Answered after all: no longer one the person chose to leave empty.
          const skipped = c.skipped?.includes(field.id) ? c.skipped.filter((sid) => sid !== field.id) : c.skipped;
          return { ...c, items, ...(skipped !== c.skipped && { skipped }) };
        },
      });
      const ctx = context([...s.present.items, typed]);
      return existing?.placed !== 'user' && textsForField(field, text.trim(), ctx).some((p) => spills(field, p, pageWidth(field.page)));
    },
    [live, dispatch, even, pageWidth, context],
  );
}
