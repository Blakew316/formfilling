/**
 * What the open Step by step is on, for the page under it: the blank of the step shown, and the answer being
 * typed for it laid out as it will be written. The guide (src/ui/Guide.tsx) sets it as steps change and as each
 * key is typed; the page (src/ui/PageView.tsx, src/ui/GuideSpot.tsx) marks that blank and shows the answer in it,
 * and src/ui/useGuideStage.ts brings the blank into view. A small store of its own rather than state in the
 * workspace, so a key typed in the guide redraws the answer on the page and nothing else.
 */
import { useSyncExternalStore } from 'react';
import type { TextItem } from '../engine/types';

export interface GuideFocus {
  /** The blank of the step shown; null at the end of the pass, or with no guide open. */
  id: string | null;
  /** The answer in the guide's box, laid out on the blank as it will be written; null when it would change nothing on the page. */
  preview: TextItem[] | null;
  /** The box holds something other than the answer on the page, which is hidden meanwhile (the preview, or nothing, takes its place). */
  replacing: boolean;
  /** The preview is too long for its blank. */
  long: boolean;
  /** On one of the PDF's own form fields: the typed answer as it will be written into its fields, by field name, shown in them meanwhile; null when it would change nothing. */
  values: Readonly<Record<string, string>> | null;
}

export interface GuideFocusStore {
  get: () => GuideFocus;
  set: (next: GuideFocus) => void;
  subscribe: (listener: () => void) => () => void;
}

export const NO_FOCUS: GuideFocus = { id: null, preview: null, replacing: false, long: false, values: null };

/** One store per workspace; listeners hear only real changes. */
export function createGuideFocus(): GuideFocusStore {
  let now = NO_FOCUS;
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    set: (next) => {
      if (next.id === now.id && next.preview === now.preview && next.replacing === now.replacing && next.long === now.long && next.values === now.values) return;
      now = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

const none = () => () => undefined;

/**
 * One part of the guide's focus, re-rendering only when that part changes. `pick` returns a value kept in the
 * store (a string, a flag, the preview list), never a new object, which would read as a change every time.
 */
export function useGuideFocus<T>(store: GuideFocusStore | null | undefined, pick: (focus: GuideFocus) => T): T {
  return useSyncExternalStore(store?.subscribe ?? none, () => pick(store?.get() ?? NO_FOCUS), () => pick(NO_FOCUS));
}
