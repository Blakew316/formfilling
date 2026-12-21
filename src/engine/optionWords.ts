/**
 * The words of one choice among several set in a line, cut from the rest of its sentence: "❑ no If yes, …" is
 * "no", "❑ has /" (before "❑ has not") is "has", "❑ will not submit an application deposit" (after "❑ submits")
 * is "will not submit". Also what is left of a piece after its choice's words, which the boxes after it answer.
 * Used by checkboxes.ts when it names the boxes on a page.
 */

/**
 * Cuts an option's words where a new sentence or clause starts after it: "no If yes, co-applicant must…" and
 * "No, if Yes, please explain" are "no" and "No" (a condition of its own, ", if this claim is about …", stays),
 * "in person that Applicant was" is "in person", and "Yes or" (before the next box's "No") is "Yes", as "has /"
 * (before "❑ has not") is "has" and the last of a bracketed set, "will not be able) to …", ends there.
 */
export function optionText(text: string): string {
  return (/^[^()]*\s[^()]*(?=\))|^[^()\s]{4,}(?=\))/.exec(text)?.[0] ?? text)
    .split(/\s+(?=(?:If|Note|Please|See)\b)|,\s+(?=if\s+(?:[Yy]es|YES|[Nn]o|NO|so)\b)|[.;:]\s|\s+(?=(?:that|which|who)\s)/)[0]
    .replace(/[\s:,/]+$/, '')
    .replace(/\s+(?:or|and|and\/or)$/i, '')
    .trim();
}

/**
 * The second of two choices set in a sentence ends with its verb: after "❑ submits", "❑ will not submit an
 * application deposit" is the choice "will not submit"; after "❑ has", "❑ has not viewed the Property" is
 * "has not". The rest of the sentence is what both choices answer. Undefined when it is no such choice, as
 * after a choice that is itself negative ("❑ was not able / ❑ will not be able").
 */
export function negatedChoice(text: string, prev: string | undefined): string | undefined {
  const m = /^((?:\S+\s+){0,2}?not)\b\s*(\S+)?/i.exec(text.trim());
  if (!m || !prev || prev.trim().split(/\s+/).length > 3 || /\bnot\b/i.test(prev)) return undefined;
  const stem = (w: string) => w.toLowerCase().replace(/(?:es|s|ed|ing)$/, '').slice(0, 5);
  const verb = m[2]?.replace(/[.,;:]+$/, '') ?? '';
  const last = prev.trim().split(/\s+/).pop() ?? '';
  return verb && stem(verb) === stem(last) ? `${m[1]} ${verb}` : m[1];
}

/**
 * What is left of a piece after its option's words: the question for the boxes after it ("that Applicant was").
 * Nothing when only the word joining two choices is left ("Yes or" before "❑ No"), so the next box answers the
 * same question as this one.
 */
export function restOf(text: string): string {
  const rest = text.slice(optionText(text).length).replace(/^[\s.;:,/)]+/, '').trim();
  return /^(?:or|and|and\/or|nor)$/i.test(rest) ? '' : rest;
}
