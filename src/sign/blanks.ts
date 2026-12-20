/**
 * Which blanks go to the partner. Candidates are the blanks still empty on the owner's copy: found
 * blanks, plus the PDF's own text boxes and checkboxes, leaving out any under a redaction or whiteout
 * (the same tests as the check before export, src/engine/blanks.ts). The partner's are picked with the same
 * other-party rule that keeps Auto-fill and "Initial every page" off the counterparty's lines
 * (ownerOf, src/engine/autofill.ts). When no block is clearly theirs, blocks nobody could place are
 * picked instead; when there are none either, nothing is picked and the owner chooses. A blank the
 * owner skipped is offered but never picked, and neither is a co-signer's line ("Tenant", "Tenant"): it is
 * no more the partner's than the owner's.
 */
import { ownerOf } from '../engine/autofill';
import { coverBoxes, covered, filledIds } from '../engine/blanks';
import { kindLabel } from '../engine/classify';
import type { Profile } from '../engine/profile';
import type { Field, FormWidget, SignatureBlock } from '../engine/types';
import type { Content } from '../state/editor';
import type { SendBlank } from './package';

export interface SendSource {
  fields: Field[];
  blocks: SignatureBlock[];
  widgets: FormWidget[];
}

/** A blank's name for lists: its own label, or what kind of blank it is, or "Blank" (as the batch sheet names it). */
export function blankLabel(blank: Pick<SendBlank, 'label' | 'kind'>): string {
  return blank.label || kindLabel(blank.kind) || 'Blank';
}

/** A form field's name made readable, for a box with no caption: "Page1[0].TaxId[0]" becomes "Tax Id". */
function nameLabel(name: string): string {
  return name.split('.').pop()!.replace(/\[\d+\]/g, '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
}

/**
 * A form widget as a blank, with a field shaped like a found blank so the same layout code places its value.
 * `paired` marks a check box whose name it shares with boxes of other on-values (Yes and No): its label says which.
 */
function widgetBlank(w: FormWidget, paired: boolean): SendBlank {
  const id = `w:${w.id}`;
  const kind = w.type === 'checkbox' ? 'check' : w.kind;
  const fontSize = Math.min(w.fontSize || 11, w.rect.h * 0.72);
  // The editor names an uncaptioned box by its field name too (src/ui/PageView.tsx).
  const name = w.label || nameLabel(w.name);
  const label = paired ? `${name}: ${w.exportValue}` : name;
  const field: Field = {
    id,
    page: w.page,
    rect: w.rect,
    baseline: w.rect.y + Math.min(w.rect.h, fontSize * 1.25) * 0.82,
    fontSize,
    kind,
    label,
    confidence: 'auto',
    source: w.type === 'checkbox' ? 'box' : 'cell',
  };
  return {
    id,
    page: w.page,
    rect: w.rect,
    kind,
    label,
    field,
    widget: w.name,
    widgetType: w.type === 'checkbox' ? 'checkbox' : 'text',
    ...(w.type === 'checkbox' && w.exportValue && { exportValue: w.exportValue }),
    ...(w.maxLength && { maxLength: w.maxLength }),
    ...(w.comb && { comb: true }),
  };
}

export function sendCandidates(src: SendSource, content: Content, profile: Profile): { blanks: SendBlank[]; preset: string[] } {
  const taken = filledIds(content.items);
  const boxes = coverBoxes(content.items);
  const owners = new Map<string, ReturnType<typeof ownerOf>>();
  const blanks: SendBlank[] = [];
  for (const f of src.fields) {
    // A blank that already holds writing or ink in the PDF is not the partner's to fill.
    if (f.filled || taken.has(f.id) || covered(f, boxes)) continue;
    owners.set(f.id, ownerOf(f, src.blocks, profile));
    // The block is the owner's business; the partner's page needs only how to lay values out.
    const { blockId: _block, ...field } = f;
    blanks.push({ id: f.id, page: f.page, rect: f.rect, kind: f.kind, label: f.label, field });
  }
  // One blank per answer: a text field once per name, a check box once per name and on-value.
  const answers = new Set<string>();
  const key = (w: FormWidget) => (w.type === 'checkbox' ? `${w.name}\n${w.exportValue ?? ''}` : w.name);
  const onValues = new Map<string, Set<string>>();
  for (const w of src.widgets) if (w.type === 'checkbox') onValues.set(w.name, (onValues.get(w.name) ?? new Set()).add(w.exportValue ?? ''));
  for (const w of src.widgets) {
    if (w.readOnly || (w.type !== 'text' && w.type !== 'checkbox') || answers.has(key(w)) || covered(w, boxes)) continue;
    if ((content.formValues[w.name] ?? w.value).trim() && (content.formValues[w.name] ?? w.value) !== 'Off') continue;
    answers.add(key(w));
    blanks.push(widgetBlank(w, w.type === 'checkbox' && !!w.exportValue && onValues.get(w.name)!.size > 1));
  }
  blanks.sort((a, b) => a.page - b.page || a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const skipped = new Set(content.skipped);
  const coSigners = new Set(src.fields.filter((f) => f.coSigner).map((f) => f.id));
  const pick = (owner: 'other' | 'unknown') => blanks.filter((b) => owners.get(b.id) === owner && !skipped.has(b.id) && !coSigners.has(b.id)).map((b) => b.id);
  const other = pick('other');
  return { blanks, preset: other.length ? other : pick('unknown') };
}
