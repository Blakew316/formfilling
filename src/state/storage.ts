/**
 * Remembers the signer's details and signatures in this browser only.
 * Reads and writes never throw: private windows and blocked storage just mean nothing is remembered.
 */
import { cleanAnswers, type SavedAnswers } from '../engine/details';
import { EMPTY_PROFILE, type Profile } from '../engine/profile';

export interface SavedInk {
  /** PNG data URL, trimmed to the ink. */
  src: string;
  /** Width divided by height. */
  aspect: number;
  /** Whose ink this is; added when handed to the editor, never stored. */
  signer?: string;
}

/** Pen colour for new text, marks and signatures. */
export type InkId = 'black' | 'blue';

export interface Saved {
  profile: Profile;
  signature: SavedInk | null;
  initials: SavedInk | null;
  /** Remembered pen colour; absent means black. */
  inkColor?: InkId;
  /** Answers saved at the end of Step by step, by question (src/engine/details.ts); absent when none. */
  answers?: SavedAnswers;
}

const KEY = 'suitup.v1';
const LEGACY_KEY = 'formfill.v1';

export function loadSaved(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY) ?? 'null') as Partial<Saved> | null;
    const answers = cleanAnswers(raw?.answers);
    return {
      profile: { ...EMPTY_PROFILE, ...(raw?.profile ?? {}) },
      signature: raw?.signature ?? null,
      initials: raw?.initials ?? null,
      inkColor: raw?.inkColor === 'blue' ? 'blue' : undefined,
      ...(answers ? { answers } : {}),
    };
  } catch {
    return { profile: EMPTY_PROFILE, signature: null, initials: null };
  }
}

export function storeSaved(saved: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Storage full or unavailable: the session still works, it just will not be remembered.
  }
}

export function clearSaved(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}
