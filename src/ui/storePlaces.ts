/**
 * Stores, once per device, the places of the blanks each saved document names, as today's detection finds them.
 * A document saved before places were kept reopens by its blank ids alone (src/ui/blankIds.ts), which holds only
 * while detection gives the ids it was saved with. This runs before a detection change reaches the device, so
 * such documents keep their answers and the blanks left empty on purpose after it (memory/HANDOFF.md).
 * A document that is open, protected by a password, unreadable or changed meanwhile is left for its own next save.
 */
import { listDocs, loadDoc, putDoc } from '../state/library';
import { hasPlaces, withPlaces } from '../state/places';
import type { Content } from '../state/editor';
import { withTurns } from '../engine/pages';
import { openDocument } from './openDocument';
import { relayout } from './relayout';

const DONE = 'suitup.placesStored';

/** True when the content names a blank: an answer tied to one, or a blank left empty. */
const names = (c: Content) => c.items.some((it) => it.fieldId) || !!c.skipped?.length;

export async function storePlaces(openId: () => string | undefined): Promise<void> {
  try {
    if (localStorage.getItem(DONE)) return;
  } catch {
    return;
  }
  for (const meta of await listDocs()) {
    if (meta.id === openId() || meta.locked) continue;
    try {
      const record = await loadDoc(meta.id);
      if (!record || hasPlaces(record.content) || !names(record.content)) continue;
      const doc = await openDocument(meta.id, meta.name, record.bytes);
      doc.proxy.loadingTask.destroy();
      const content = withPlaces(withTurns(relayout(record.content, doc.fields, doc.pages), doc.pages), doc.fields);
      const now = await loadDoc(meta.id);
      if (!now || meta.id === openId() || JSON.stringify(now.content) !== JSON.stringify(record.content)) continue;
      await putDoc({ ...now, content }, { quiet: true });
    } catch {
      // Left as it is: it reopens as before and stores its places at its next save.
    }
  }
  try {
    localStorage.setItem(DONE, '1');
  } catch {
    // Tried again next time.
  }
}
