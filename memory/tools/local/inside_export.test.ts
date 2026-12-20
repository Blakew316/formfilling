// Local-only: after a walk with --export (memory/tools/walk.cjs), checks that every answer the walk typed into a
// detected blank sits inside that blank in the downloaded PDF.
// WALK = the walk's JSON (its `exported` names the downloaded file) ; PDF = the source PDF.
// Prints one line per answer that is missing or outside its blank, and every written text that sits in no blank.
// Answers typed into the PDF's own form fields are counted and left out: the field's own box places them.
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { detectFields } from '../../src/engine/detect';
import { stepTitle } from '../../src/ui/guideSteps';
import type { Field, Matrix } from '../../src/engine/types';

interface Step { n: number; page: string; label: string; kind: string; typedValue?: string; cur: string[] }
interface Run { str: string; x: number; y: number; right: number; used?: boolean }

const norm = (s: string) => s.replace(/[^a-z0-9]/gi, '').toLowerCase();
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Text runs of every page, on the page as shown (x right, y down), each with where its baseline starts and ends. */
async function runsOf(bytes: Uint8Array, views: Matrix[]): Promise<Run[][]> {
  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: pdfjs.VerbosityLevel.ERRORS });
  const doc = await task.promise;
  const out: Run[][] = [];
  for (let i = 0; i < doc.numPages; i++) {
    const content = await (await doc.getPage(i + 1)).getTextContent();
    const [a, b, c, d, e, f] = views[i];
    out.push(
      (content.items as { str: string; transform: number[]; width: number }[])
        .filter((it) => it.str.trim())
        .map((it) => {
          const [ux, uy] = [it.transform[4], it.transform[5]];
          const x = a * ux + c * uy + e;
          const y = b * ux + d * uy + f;
          return { str: it.str, x, y, right: x + it.width };
        }),
    );
  }
  await task.destroy();
  return out;
}

/** Where an answer written into `f` may lie: its box, a little wider, down to just under its line. */
const room = (f: Field) => ({ left: Math.min(f.rect.x, f.slots?.[0]?.x ?? Infinity) - 3, right: f.rect.x + f.rect.w + 3, top: f.rect.y - 3, bottom: f.baseline + 4 });
const inside = (r: Run, f: Field) => {
  const b = room(f);
  return r.x >= b.left && r.right <= b.right && r.y >= b.top && r.y <= b.bottom;
};

test('inside', async () => {
  const walk = JSON.parse(readFileSync(process.env.WALK!, 'utf8')) as { name: string; exported?: string; steps: Step[] };
  if (!walk.exported) throw new Error('the walk has no exported file: run it with --export');
  const source = new Uint8Array(readFileSync(process.env.PDF!));
  const doc = await pdfjs.getDocument({ data: source.slice(), verbosity: pdfjs.VerbosityLevel.ERRORS }).promise;
  const ex = await extractDocument(pdfjs as never, doc as never, source);
  const { fields } = detectFields(ex.texts);
  const views = ex.pages.map((p) => p.viewTransform);
  const before = await runsOf(source, views);
  const after = await runsOf(new Uint8Array(readFileSync(walk.exported)), views);
  // What the download added to each page.
  const key = (r: Run) => `${r.str}@${Math.round(r.x)},${Math.round(r.y)}`;
  const added = after.map((runs, i) => {
    const had = new Map<string, number>();
    for (const r of before[i] ?? []) had.set(key(r), (had.get(key(r)) ?? 0) + 1);
    return runs.filter((r) => {
      const n = had.get(key(r)) ?? 0;
      if (n) had.set(key(r), n - 1);
      return !n;
    });
  });

  const titled = new Map<string, Field[]>();
  for (const f of fields) {
    const k = `P${f.page + 1}|${stepTitle(f, fields).toLowerCase()}`;
    titled.set(k, [...(titled.get(k) ?? []), f]);
  }
  let widgets = 0;
  let ok = 0;
  const bad: string[] = [];
  const unmatched: string[] = [];
  const typed = walk.steps.filter((s) => s.kind === 'typed' && s.typedValue);
  for (const s of typed) {
    if (s.cur.length) {
      widgets++;
      continue;
    }
    const f = titled.get(`${s.page}|${s.label.toLowerCase()}`)?.shift();
    if (!f) {
      unmatched.push(`step ${s.n} ${s.page} "${s.label}"`);
      continue;
    }
    const want = norm(s.typedValue!);
    const here = added[f.page].filter((r) => !r.used && inside(r, f)).sort((p, q) => p.y - q.y || p.x - q.x);
    if (norm(here.map((r) => r.str).join('')) === want) {
      for (const r of here) r.used = true;
      ok++;
      continue;
    }
    const b = room(f);
    const stray = added[f.page].filter((r) => !r.used && norm(r.str) && want.includes(norm(r.str)) && !inside(r, f));
    const near = stray.sort((p, q) => Math.hypot(p.x - f.rect.x, p.y - f.baseline) - Math.hypot(q.x - f.rect.x, q.y - f.baseline))[0];
    bad.push(
      `step ${s.n} ${s.page} "${s.label}" typed "${s.typedValue}": in the blank "${here.map((r) => r.str).join(' ')}"; blank x ${r1(b.left)}..${r1(b.right)} y ${r1(b.top)}..${r1(b.bottom)}` +
        (near ? `; nearest "${near.str}" at x ${r1(near.x)}..${r1(near.right)} y ${r1(near.y)}` : ''),
    );
  }
  // Written text no step accounts for (a copy into a repeating blank, a date beside a signature): in some blank, or listed.
  const loose: string[] = [];
  let copies = 0;
  added.forEach((runs, i) => {
    for (const r of runs) {
      if (r.used) continue;
      if (fields.some((f) => f.page === i && inside(r, f))) copies++;
      else loose.push(`P${i + 1} "${r.str}" at x ${r1(r.x)}..${r1(r.right)} y ${r1(r.y)}`);
    }
  });
  console.log(
    `${walk.name}: typed ${typed.length} (form fields ${widgets}, blanks ${typed.length - widgets}); inside own blank ${ok}; outside or missing ${bad.length}; no blank found for ${unmatched.length}; other written text in a blank ${copies}, in none ${loose.length}`,
  );
  for (const line of bad) console.log(`  ! ${line}`);
  for (const line of unmatched) console.log(`  ? ${line}`);
  for (const line of loose) console.log(`  . ${line}`);
}, 180000);
