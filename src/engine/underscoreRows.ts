/**
 * Settles underscore blanks once a page's are all read: two that touch on one row are one blank ("this
 * _____ ________ day of", split by a drawn stretch of line or a new run of text), and lines of underscores
 * stacked under a lead-in ("Description of items to be purchased…:" over six rows) are the lines of one
 * answer, named by it the way ruleBlanks.ts names bare drawn lines. Called by detect.ts after blanks run on.
 */
import { captionLabel } from './classify';
import type { Candidate } from './detect';
import { tidyCaption } from './rowText';
import type { Segment } from './textModel';

/** Two blanks this close on one row, with nothing printed between, are one. */
const TOUCH = 2;

/** Merges underscore blanks that touch on one row into the first; the kind is the one a caption gave. */
export function joinTouching(fields: Candidate[], segments: Segment[]): Candidate[] {
  const drop = new Set<Candidate>();
  const row = fields.filter((f) => f.source === 'underscore' && !f.slots).sort((p, q) => p.baseline - q.baseline || p.rect.x - q.rect.x);
  for (let i = 0; i < row.length; i++) {
    const f = row[i];
    if (drop.has(f)) continue;
    for (let j = i + 1; j < row.length; j++) {
      const g = row[j];
      if (Math.abs(g.baseline - f.baseline) > 1) break;
      const end = f.rect.x + f.rect.w;
      if (g.rect.x - end > TOUCH || g.rect.x < f.rect.x || printedBetween(segments, f, end, g.rect.x)) continue;
      f.rect = { ...f.rect, w: g.rect.x + g.rect.w - f.rect.x };
      if (f.kind === 'unknown' && g.kind !== 'unknown') Object.assign(f, { kind: g.kind, label: g.label, confidence: g.confidence, ...(g.dateHint ? { dateHint: g.dateHint } : {}) });
      drop.add(g);
    }
  }
  return drop.size ? fields.filter((f) => !drop.has(f)) : fields;
}

/** True when a letter or digit is printed on the blank's row between x0 and x1. */
function printedBetween(segments: Segment[], f: Candidate, x0: number, x1: number): boolean {
  return segments.some((s) => Math.abs(s.baseline - f.baseline) < 2 && [...s.text].some((c, k) => /[\p{L}\p{N}]/u.test(c) && s.x0[k] >= x0 - 1 && s.x1[k] <= x1 + 1));
}

/**
 * Names lines of underscores stacked under a lead-in, nothing else printed on their rows: each takes the
 * lead-in as its caption and is "line 1", "line 2"… of that answer, typed by hand. They sit about a line of
 * text apart and start and end together; the lead-in is the row just above the first.
 */
export function stackedLines(fields: Candidate[], segments: Segment[]): void {
  const bare = fields
    .filter((f) => f.source === 'underscore' && !f.before && !f.slots && segments.filter((s) => Math.abs(s.baseline - f.baseline) < 2 && /[^_\s]/.test(s.text)).length === 0)
    .sort((p, q) => p.baseline - q.baseline);
  for (let i = 0; i < bare.length; ) {
    const group = [bare[i]];
    for (let j = i + 1; j < bare.length; j++) {
      const last = group[group.length - 1];
      const step = bare[j].baseline - last.baseline;
      if (step < 9 || step > 18 || Math.abs(bare[j].rect.x - last.rect.x) > 6 || Math.abs(bare[j].rect.x + bare[j].rect.w - last.rect.x - last.rect.w) > 6) break;
      group.push(bare[j]);
    }
    i += group.length;
    if (group.length < 2) continue;
    const first = group[0];
    const lead = segments
      .filter((s) => s.baseline < first.baseline - 4 && first.baseline - s.baseline < first.fontSize * 2.6 && s.left <= first.rect.x + 24 && /\p{L}/u.test(s.text) && !s.text.includes('__'))
      .sort((p, q) => q.baseline - p.baseline)[0];
    const caption = lead ? tidyCaption(lead.text).text : '';
    if (!lead || !caption || caption.split(/\s+/).length > 20) continue;
    group.forEach((f, k) => {
      Object.assign(f, {
        caption,
        captionRect: { x: lead.left, y: lead.baseline - lead.fontSize * 0.8, w: lead.right - lead.left, h: lead.fontSize },
        label: f.kind === 'unknown' ? captionLabel(caption) : f.label,
        section: `line ${k + 1}`,
        confidence: 'none',
      });
      // Named by its lead-in, not by words of its own row: detect.ts weighs no caption of its own again.
      delete f.captionFrom;
    });
  }
}
