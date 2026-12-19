/**
 * Siri and Shortcuts in the native app (native/SuitUp/App/Intents.swift).
 *
 * The page posts two small lists under "shortcuts" once the library has loaded and whenever it
 * changes; the app keeps them in UserDefaults so Shortcuts can offer them without the page.
 * - docs: every saved document (id, name, updatedAt), for "Open Document" (the app calls openSaved).
 * - templates: forms to start again, for "Fill Template" (the app calls fillTemplate).
 *
 * A template is a saved document filled again as a new copy, the start screen's "Fill again".
 * Copies made that way ("Lease (2).pdf"), batch copies ("Lease · Acme Corp.pdf", src/engine/batch.ts)
 * and signed returns ("Lease · signed.pdf") fold into one template, keyed by the name they share,
 * so a saved shortcut keeps working as copies come and go. It fills from the newest plain copy.
 */
import type { SavedDocMeta } from '../state/library';
import { displayName, type FillAgainMode } from '../ui/Landing';

export interface ShortcutTemplate {
  id: string;
  name: string;
}

export interface ShortcutDoc {
  id: string;
  name: string;
  /** Milliseconds since 1970. */
  updatedAt: number;
}

/** File name without ".pdf", the " (2)" a copy gets (src/engine/reuse.ts copyName) and a " · <partner>" suffix. */
const stem = (name: string) =>
  name
    .replace(/\.pdf$/i, '')
    .replace(/\s·\s.*$/, '')
    .replace(/\s\(\d+\)$/, '');

/** Template id: the name every copy of a document shares, case folded. */
export function templateKey(name: string): string {
  return stem(name).trim().toLowerCase();
}

/** A batch copy or a signed return ("Lease · Acme Corp", "Lease · signed"): it holds someone else's entries. */
const derived = (name: string) => /\s·\s/.test(name.replace(/\.pdf$/i, ''));

interface Group {
  /** The most recently saved copy of any kind, for ordering and the name shown. */
  newest: SavedDocMeta;
  /** What Fill Template fills from: the newest plain copy, else the newest copy. */
  source: SavedDocMeta;
}

/** Each document with its copies, keyed by template id. */
function groups(docs: SavedDocMeta[]): Map<string, Group> {
  const out = new Map<string, Group>();
  for (const d of docs) {
    const key = templateKey(d.name);
    const g = out.get(key);
    if (!g) {
      out.set(key, { newest: d, source: d });
      continue;
    }
    if (d.updatedAt > g.newest.updatedAt) g.newest = d;
    const better = derived(g.source.name) && !derived(d.name);
    const same = derived(g.source.name) === derived(d.name);
    if (better || (same && d.updatedAt > g.source.updatedAt)) g.source = d;
  }
  return out;
}

/** One template per document and its copies, most recently used first. */
export function templateList(docs: SavedDocMeta[]): ShortcutTemplate[] {
  return [...groups(docs)]
    .sort((a, b) => b[1].newest.updatedAt - a[1].newest.updatedAt)
    .map(([id, g]) => ({ id, name: displayName(stem(g.source.name)) }));
}

/**
 * The saved document a template fills from, or null when none is saved: the newest plain copy, so a signed
 * return (the other party's entries, possibly locked) or a batch row is used only when nothing else is left.
 */
export function templateSource(docs: SavedDocMeta[], id: string): string | null {
  return groups(docs).get(id)?.source.id ?? null;
}

/** What the app keeps for Shortcuts. No previews: these live in UserDefaults. */
export function shortcutLists(docs: SavedDocMeta[]): { templates: ShortcutTemplate[]; docs: ShortcutDoc[] } {
  return {
    templates: templateList(docs),
    docs: [...docs].sort((a, b) => b.updatedAt - a.updatedAt).map((d) => ({ id: d.id, name: displayName(d.name), updatedAt: d.updatedAt })),
  };
}

interface TemplateDeps {
  /** The library as stored, not as last rendered: on a cold launch the app calls before the list has loaded. */
  list: () => Promise<SavedDocMeta[]>;
  /** Closes the open document, if any. */
  close: () => Promise<unknown>;
  fillAgain: (id: string, mode: FillAgainMode) => Promise<void>;
  /** The template is no longer saved. */
  missing: () => void;
}

/** fillTemplate(id, mode): a new copy from a template, the same path as "Fill again". mode is "blank" (default) or "mine". */
export function templateActions(deps: TemplateDeps) {
  return {
    fillTemplate: async (id: string, mode?: string) => {
      const source = templateSource(await deps.list(), id);
      if (!source) return deps.missing();
      await deps.close();
      await deps.fillAgain(source, mode === 'mine' ? 'mine' : 'blank');
    },
  };
}
