/**
 * Text someone wrote in as an answer on a filled-in form, told apart from the printed words, so that
 * captions, labels and headings are only ever read from the printed text. Used by grid.ts and, through
 * writtenAnswers, by detect.ts for titles.
 */
import type { Candidate } from './detect';
import { mergeH } from './cells';
import type { Segment } from './textModel';
import type { Rules } from './types';

type HLine = Rules['h'][number];

/** Captions are small; section titles and body text are larger. */
export const CAPTION_MAX = 9.5;
/** The tallest ruled row whose printed caption heads an answer written on its bottom line. */
const ROW_MAX = 40;
/** Printed marks that are not words: a "$" before an amount, the slashes of a date. */
export const DECORATION = /^[\s$()\-/.:#]*$/;

/**
 * Text someone wrote in as an answer, which is never a caption or a heading: writing over a blank
 * already found written on, or a line sitting on a ruled row's bottom line under that row's printed
 * caption, set in a font the caption does not use (how a filled-in application carries its answers).
 * Printed text under a caption, such as "Yes No" under a question or a table's second header line,
 * shares the form's fonts and stays printed text.
 */
export function answerText(segments: Segment[], hs: HLine[], existing: Candidate[]): Set<Segment> {
  const out = new Set<Segment>();
  const filled = existing.filter((f) => f.filled);
  for (const s of segments) {
    if (s.text.includes('_') || DECORATION.test(s.text)) continue;
    const over = filled.some((f) => s.left < f.rect.x + f.rect.w && s.right > f.rect.x && s.baseline >= f.rect.y && s.baseline <= f.rect.y + f.rect.h + 1);
    // On the row's bottom line, below a caption printed in the same row in other type.
    const bottom = hs.some((l) => l.x1 <= s.left + 2 && l.x2 >= s.right - 2 && l.y >= s.baseline - 1 && l.y - s.baseline <= s.fontSize * 0.6);
    // The row's top line: a ruled row is a few lines tall, so a rule far up the page is not this row's top.
    const top = bottom ? hs.filter((l) => l.x1 <= s.left + 2 && l.x2 >= s.left + 4 && l.y < s.baseline - s.fontSize * 0.6 && s.baseline - l.y <= ROW_MAX).sort((a, b) => b.y - a.y)[0] : undefined;
    const underCaption =
      !!top &&
      segments.some(
        (p) =>
          p !== s &&
          p.fontSize <= CAPTION_MAX &&
          !DECORATION.test(p.text) &&
          p.baseline > top.y + 1 &&
          p.baseline < s.baseline - s.fontSize * 0.6 &&
          p.left < s.right &&
          p.right > s.left &&
          !p.fonts.some((f) => s.fonts.includes(f)),
      );
    if (over || underCaption) out.add(s);
  }
  return out;
}

/** The answers already written in on a page (see answerText), which titles never read as a heading. */
export function writtenAnswers(rules: Rules | undefined, segments: Segment[], existing: Candidate[]): Set<Segment> {
  return answerText(segments, rules ? mergeH(rules.h) : [], existing);
}
