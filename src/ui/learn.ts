/**
 * What the end of Step by step offers to save for Auto-fill (src/ui/GuideEnd.tsx): the person's answers on this
 * document that Auto-fill would not already give. An answer to a blank that asks for one of the saved details
 * (the home phone, the employer, the emergency contact's name) saves that detail when none is saved yet; every
 * other answer, and one that differs from the detail saved, is remembered by its question (section and caption,
 * src/engine/details.ts questionKey), so the same question is answered the same way the next time it comes up.
 *
 * Pure: the guide calls it with the document's blanks and answers.
 */
import { blankValueFor } from '../engine/autofill';
import { detailFor, isDetailKey, MAX_ANSWER_LENGTH, questionKey, type DetailKey, type SavedAnswers } from '../engine/details';
import { profileKeyFor, type Profile } from '../engine/profile';
import type { Field, Item } from '../engine/types';
import { parseDate } from './format';
import { answerOn } from './guideSteps';

export interface Learned {
  /** Saved details to add: only ones not saved yet. */
  profile: Partial<Profile>;
  /** Answers to remember by question: new ones and changed ones. */
  answers: SavedAnswers;
  /** How many answers saving keeps. */
  count: number;
}

export interface LearnInput {
  fields: readonly Field[];
  items: readonly Item[];
  profile: Profile;
  answers: SavedAnswers | undefined;
  /** The other party's blanks (src/engine/autofill.ts isOthersFor): their answers are not the person's to keep. */
  isOthers: (field: Field) => boolean;
  today: Date;
  /** When the answers are saved, ms since 1970. */
  now: number;
}

/** Letters and digits only, lower case: "(555) 123-4567" and "5551234567" are one answer. */
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** The saved detail an answer on `field` is, when it is one detail and not a line built from several. */
function detailKeyOf(field: Field, fields: readonly Field[]): DetailKey | undefined {
  const detail = detailFor(field, fields);
  if (detail) return isDetailKey(detail) ? detail : undefined;
  // Detection's own kinds, where it is sure the blank is the person's (not a landlord's phone, a previous address).
  return field.confidence === 'none' ? undefined : profileKeyFor(field.kind);
}

export function learnedFrom({ fields, items, profile, answers, isOthers, today, now }: LearnInput): Learned {
  const byKey = new Map<DetailKey, { field: Field; text: string }[]>();
  const asked: { field: Field; text: string }[] = [];
  for (const field of fields) {
    if (field.filled || field.otherParty || field.tableRow || field.shared || isOthers(field)) continue;
    if (field.kind === 'signature' || field.kind === 'initials' || field.kind === 'check') continue;
    const text = answerOn(field, items)?.text.trim();
    if (!text || text.includes('\n') || text.length > MAX_ANSWER_LENGTH) continue;
    // Today's date is today's answer, not one to give again on another day.
    const date = field.kind === 'date' ? parseDate(text) : null;
    if (date && sameDay(date, today)) continue;
    // Auto-fill already gives this answer here: nothing new to save.
    const offer = blankValueFor(field, profile, today, { answers, fields });
    if (offer && plain(offer) === plain(text)) continue;
    const key = detailKeyOf(field, fields);
    if (key && !profile[key].trim()) {
      byKey.set(key, [...(byKey.get(key) ?? []), { field, text }]);
    } else {
      asked.push({ field, text });
    }
  }

  const patch: Partial<Profile> = {};
  for (const [key, given] of byKey) {
    // Two different answers for one detail ("Phone" on page 1 and page 3): each is kept for its own question instead.
    if (given.every((g) => plain(g.text) === plain(given[0].text))) patch[key] = given[0].text;
    else asked.push(...given);
  }

  const byQuestion = new Map<string, string | null>();
  for (const { field, text } of asked) {
    const key = questionKey(field);
    if (!key) continue;
    const had = byQuestion.get(key);
    // One question answered two ways on this form: neither is the answer to give next time.
    byQuestion.set(key, had === undefined || (had !== null && plain(had) === plain(text)) ? text : null);
  }
  const remembered: SavedAnswers = {};
  for (const [key, text] of byQuestion) {
    if (text === null || answers?.[key]?.text === text) continue;
    remembered[key] = { text, at: now };
  }
  return { profile: patch, answers: remembered, count: Object.keys(patch).length + Object.keys(remembered).length };
}
