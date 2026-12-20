/**
 * The person's blanks, printed and the PDF's own form fields together, for every count of them: the panel's "3 of 12
 * left", the check before export's list, the library tile, the iPhone app's count, and whether Step by step opens by
 * itself. A form field's step (src/ui/widgetSteps.ts) counts as a blank while it holds no answer, as a printed blank
 * does until it is written on; boxes do not count, since leaving a box empty is an answer.
 */
import { isOthersFor, ownerOf } from '../engine/autofill';
import { openBlanks, type OpenBlank } from '../engine/blanks';
import type { Profile } from '../engine/profile';
import type { Field, FormWidget, Item, SignatureBlock } from '../engine/types';
import { widgetBlanks, widgetBlanksLeft } from './widgetAnswers';
import { widgetStepById } from './widgetSteps';

/** What of a document the counts read. */
export interface BlankDoc {
  fields: readonly Field[];
  blocks: SignatureBlock[];
  widgets: readonly FormWidget[];
  sealed?: boolean;
}

/** What of its content they read. */
export interface BlankContent {
  items: readonly Item[];
  formValues?: Readonly<Record<string, string>>;
  skipped?: readonly string[];
}

/** The person's blanks still empty, in reading order on the page: what is "left" and what the check before export lists. */
export function blanksLeft(doc: BlankDoc, content: BlankContent, profile: Profile): OpenBlank[] {
  const printed = openBlanks({ fields: doc.fields, items: content.items, skipped: content.skipped, isOthers: isOthersFor(doc.blocks, profile) });
  if (!doc.widgets.length) return printed;
  const own = widgetBlanksLeft({ widgets: doc.widgets, formValues: content.formValues ?? {}, items: content.items, skipped: content.skipped, sealed: doc.sealed, fields: doc.fields });
  return [...printed, ...own.map((s) => ({ id: s.id, page: s.field.page, rect: s.field.rect, label: s.field.label }))].sort(
    (a, b) => a.page - b.page || a.rect.y - b.rect.y || a.rect.x - b.rect.x,
  );
}

/** All the person's blanks, answered or not (the "12" of "3 of 12 left"): printed ones not the other party's, and form fields' steps. */
export function myBlanks(doc: BlankDoc, profile: Profile): Field[] {
  const printed = doc.fields.filter((f) => f.kind !== 'check' && ownerOf(f, doc.blocks, profile) !== 'other');
  if (!doc.widgets.length) return printed;
  return [...printed, ...widgetBlanks(doc.widgets, doc.sealed, doc.fields).map((s) => s.field)];
}

/** The element on the page that takes focus for a blank: its slot, or a form field's first input (a signature field's slot). */
export function blankElementId(widgets: readonly FormWidget[], id: string): string {
  const step = widgetStepById(widgets, id);
  return step && step.mode !== 'sign' ? `widget-${step.widgets[0].id}` : `slot-${id}`;
}
