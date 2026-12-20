// Local-only: the canonical blank-detection scorer. Runs the app's own detection (extractDocument + detectFields, and for
// pages that are only a picture the app's OCR path: src/pdf/scan.ts renderPage + analysePage with tesseract.js, as
// src/pdf/pdfjs.ts openPdf({ scan }) does) on every ground-truth PDF, matches found blanks to the real ones and reports
// recall, precision, duplicates, merges, edge errors, kinds, captions and how many guide steps would be titled "Blank".
// Coordinates: PDF points, origin top-left, y down (detection's page units).
//
//   OUT=<dir> [ONLY=a,b] [BASE=<earlier OUT>] npx vitest run tests/local/score.test.ts --silent=false
//
// Env: OUT output dir: score.json (full detail), table.txt (the printed table), progress.log. Without OUT the test is skipped.
//      ONLY comma-separated ground-truth file names (irs-w9, TXR-v18, irs-w9-scan, ...) and/or reference doc names.
//      BASE an earlier OUT: the change per family (both sides summed over the documents scored in both runs) and per document.
//      SCAN=0 skips the scan family (no OCR). OCR_WORKERS (default 3) recognisers in parallel. ASSETS=0 opens PDFs
//      without the app's pdf.js data files (cMaps, standard fonts); OCR_CORE=stock lets tesseract.js pick its own core.
//      GT_DIRS (":"-joined), TEXAS_PDFS, REG_DIR, OCR_CACHE override the default locations below.
// OCR: src/pdf/pdfjs.ts and src/pdf/ocr.ts cannot be imported in Node (both read document.baseURI at load; readScans also
// makes DOM canvases and points tesseract.js at the site's /ocr/ files), so readScans below does what src/pdf/ocr.ts does
// with Node parts: pdf.js's own Node canvas factory (@napi-rs/canvas) and tesseract.js in worker threads with the core,
// data and settings the app uses in a browser (simd-lstm core, eng 4.0.0_best_int, LSTM only, 300 dpi, page mode 3 then
// line mode 7 for second looks). Checked against the built app in Chromium on all five scans (corpus/tools/scan_app.cjs +
// compare_app.py): 250 of 250 blanks the same, same ids and labels, within 0.05pt. Recogniser answers are kept in
// OCR_CACHE under a hash of the exact picture handed over, so a later run re-reads only pictures that changed.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { test } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractDocument } from '../../src/pdf/extract';
import { analysePage, renderPage, wordsOf, type MakeCanvas, type Recognize, type ScanPage } from '../../src/pdf/scan';
import { detectFields, type PageText } from '../../src/engine/detect';
import { buildSegments } from '../../src/engine/textModel';
import { mergeH } from '../../src/engine/grid';
import { isOthersFor } from '../../src/engine/autofill';
import { EMPTY_PROFILE } from '../../src/engine/profile';
import { guideSteps, stepTitle } from '../../src/ui/guideSteps';
import type { Field, FieldKind, Rect } from '../../src/engine/types';

const SCRATCH = '/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad';
const env = process.env;
const GT_DIRS = (env.GT_DIRS ?? `${SCRATCH}/corpus/gt:${SCRATCH}/gt`).split(':').filter(Boolean);
const TEXAS_PDFS = env.TEXAS_PDFS ?? `${SCRATCH}/forms`;
const REG_DIR = env.REG_DIR ?? `${SCRATCH}/testdocs`;
const OCR_CACHE = env.OCR_CACHE ?? `${SCRATCH}/corpus/ocr-cache`;
/** Fields found in the reference documents on base c2af8ff; they have no ground truth, so only their counts are watched. */
const REG_BASE: Record<string, number> = { A1: 0, Addendum: 25, 'G-1': 0, 'Rental-signed': 57, Rental: 100, Reseller: 34 };
const ONLY = env.ONLY ? new Set(env.ONLY.split(',').map((s) => s.trim()).filter(Boolean)) : null;
const FAMILIES = ['fillable', 'printed', 'texas', 'scan'];

// ---------------------------------------------------------------------------------------------------------------------
// Geometry and matching

const r1 = (n: number) => Math.round(n * 10) / 10;
const rr = (r: Rect) => ({ x: r1(r.x), y: r1(r.y), w: r1(r.w), h: r1(r.h) });
const span = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const vOver = (a: Rect, b: Rect) => span(a.y, a.y + a.h, b.y, b.y + b.h);
const hOver = (a: Rect, b: Rect) => span(a.x, a.x + a.w, b.x, b.x + b.w);
const vOk = (a: Rect, b: Rect) => vOver(a, b) >= 0.4 * Math.min(a.h, b.h);
/** Overlapping by more than a sliver (15% of the smaller height): a field that misses the rule but sits on the blank. */
const touches = (a: Rect, b: Rect) => hOver(a, b) > 0 && vOver(a, b) >= 0.15 * Math.min(a.h, b.h);

/**
 * The match rule: same page (checked by the caller), vertical overlap at least 40% of the smaller height and horizontal
 * overlap at least 50% of the shorter width. Returns the pair's overlap (intersection over union) for the greedy
 * one-to-one assignment, or 0 when the pair does not qualify.
 */
function qualifies(a: Rect, b: Rect): number {
  const v = vOver(a, b);
  const h = hOver(a, b);
  if (v * h <= 0 || v < 0.4 * Math.min(a.h, b.h) || h < 0.5 * Math.min(a.w, b.w)) return 0;
  return (v * h) / (a.w * a.h + b.w * b.h - v * h);
}

// ---------------------------------------------------------------------------------------------------------------------
// Ground truth

interface GtFile {
  file: string;
  family?: string;
  pdf?: string;
  blanks: GtBlank[];
  circleChoices?: GtBlank[];
}
interface GtBlank {
  page: number;
  rect?: Rect;
  line?: { x1: number; x2: number; y: number };
  kind: string;
  caption?: string | null;
  visual?: string;
  who?: string;
  section?: string | null;
}
interface Blank {
  i: number;
  page: number;
  rect: Rect;
  kind: string;
  caption: string | null;
  who: string;
  visual: string;
  /** gt: the ground truth says; line: a Texas line blank; rules: worked out here from the page's drawn rules. */
  visualFrom: 'gt' | 'line' | 'rules';
}

/** Texas forms give a writing line instead of a box: the area is x1..x2 from 14pt above the line to 2pt below it. */
function blankRect(b: GtBlank): Rect {
  if (b.rect) return b.rect;
  const l = b.line!;
  return { x: l.x1, y: l.y - 14, w: l.x2 - l.x1, h: 16 };
}

interface PageGeom {
  h: { x1: number; x2: number; y: number }[];
  v: { x: number; y1: number; y2: number }[];
  cells: Rect[];
}

/**
 * What a printed blank looks like, worked out from the page's vector rules the way the fillable ground truth was labelled
 * (corpus/tools/classify.py, without its pixel checks): 'line' (a rule or underscores along its bottom), 'box' (a cell
 * around it), 'comb' (one cell per character), 'check' (a tick target) or 'none'.
 */
function inferVisual(r: Rect, kind: string, g: PageGeom): string {
  if (kind === 'check' || kind === 'radio') return 'check';
  const x2 = r.x + r.w, y2 = r.y + r.h, hh = r.h, ww = r.w;
  const hl = g.h.filter((l) => span(l.x1, l.x2, r.x, x2) >= 0.5 * ww);
  const bots = hl.filter((l) => l.y >= y2 - 0.4 * hh - 1 && l.y <= y2 + Math.max(3, 0.3 * hh));
  const bottom = bots.length ? bots.reduce((a, b) => (Math.abs(a.y - y2) <= Math.abs(b.y - y2) ? a : b)) : null;
  const tops = hl.filter((l) => l.y >= r.y - Math.max(36, 2 * hh) && l.y <= r.y + 0.4 * hh && (!bottom || l.y < bottom.y - 3));
  const top = tops.length ? tops.reduce((a, b) => (a.y >= b.y ? a : b)) : null;
  const lo = top && r.y - top.y <= Math.max(12, 0.75 * hh) ? top.y : r.y;
  const hi = bottom ? bottom.y : y2;
  const need = Math.max(0.6 * hh, 0.8 * (hi - lo));
  const vl = g.v.filter((l) => span(l.y1, l.y2, lo, hi) >= need);
  const left = vl.some((l) => l.x >= r.x - 8 && l.x <= r.x + Math.min(8, 0.3 * ww));
  const right = vl.some((l) => l.x >= x2 - Math.min(8, 0.3 * ww) && l.x <= x2 + 8);
  const cells = g.cells.filter((c) => span(c.x, c.x + c.w, r.x, x2) >= 0.6 * c.w && span(c.y, c.y + c.h, r.y - 3, y2 + 3) >= 0.6 * c.h).length;
  const ticks: number[] = [];
  for (const x of g.v.filter((l) => l.x > r.x + 0.04 * ww && l.x < x2 - 0.04 * ww && span(l.y1, l.y2, r.y, y2) >= 0.25 * hh).map((l) => l.x).sort((a, b) => a - b))
    if (!ticks.length || x - ticks[ticks.length - 1] > 1.5) ticks.push(x);
  if (cells >= 3 || ticks.length >= 2) return 'comb';
  if ((top && bottom && (left || right)) || (bottom && left && right)) return 'box';
  if (bottom) return 'line';
  if (top && left && right) return 'box';
  return 'none';
}

// ---------------------------------------------------------------------------------------------------------------------
// Kinds and captions

const NAME_KINDS = new Set<FieldKind>(['fullName', 'firstName', 'lastName', 'middleInitial', 'company']);
const ADDRESS_KINDS = new Set<FieldKind>(['address', 'street', 'cityStateZip', 'city', 'state', 'zip']);
const ANSWERED_BY_BUTTON = new Set<FieldKind>(['check', 'signature', 'initials']);

/**
 * Ground-truth kinds mapped loosely onto the engine's FieldKind. Kinds the engine has no word for (text, multiline,
 * number, money, comb, ssn, license, select) count as right with any typed kind; they are wrong only as a checkbox,
 * signature or initials.
 */
function kindOk(gt: string, k: FieldKind): boolean {
  switch (gt) {
    case 'check':
    case 'radio':
      return k === 'check';
    case 'signature':
      return k === 'signature';
    case 'initials':
      return k === 'initials';
    case 'date':
      return k === 'date';
    case 'phone':
      return k === 'phone';
    case 'email':
      return k === 'email';
    case 'name':
      return NAME_KINDS.has(k);
    case 'address':
      return ADDRESS_KINDS.has(k);
    case 'city':
      return k === 'city' || k === 'cityStateZip';
    case 'state':
      return k === 'state' || k === 'cityStateZip';
    case 'zip':
      return k === 'zip' || k === 'cityStateZip';
    default:
      return !ANSWERED_BY_BUTTON.has(k);
  }
}

/** Case, punctuation, a trailing "…" and a leading item number ("1", "2a", "4b.", "(3)", "(b)", "a.") left out. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/^\s*(?:\(?\d{1,2}[a-z]?[.)]?|\([a-z]\)|[a-z][.)])\s+(?=\S)/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
/** As norm, with words in parentheses left out too. */
const normBare = (s: string) => norm(s.replace(/\([^)]*\)?/g, ' '));
const squash = (s: string) => s.replace(/ /g, '');

/**
 * exact: the same words (also once parenthesised words are left out, or spaces: "E-mail" / "Email"); partial: one holds the
 * other whole, or a label shortened with "…" begins the caption; else miss.
 */
function captionMatch(gt: string, got: string): 'exact' | 'partial' | 'miss' {
  const a = norm(gt), b = norm(got);
  if (!b || !a) return 'miss';
  const shortened = /…\s*$/.test(got);
  if (!shortened && (a === b || squash(a) === squash(b) || normBare(gt) === normBare(got) || squash(normBare(gt)) === squash(normBare(got)))) return 'exact';
  if (shortened && (squash(a).startsWith(squash(b)) || squash(normBare(gt)).startsWith(squash(b)))) return 'partial';
  if (` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `)) return 'partial';
  return 'miss';
}

// ---------------------------------------------------------------------------------------------------------------------
// Printed words near a spot (for reading misses and phantoms in score.json)

interface Word {
  t: string;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  b: number;
}

function pageWords(t: PageText): Word[] {
  const out: Word[] = [];
  for (const s of buildSegments(t.items, t.charWidth)) {
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s.text))) {
      const x1 = s.x0[m.index], x2 = s.x1[m.index + m[0].length - 1];
      if (x1 === undefined || x2 === undefined) continue;
      out.push({ t: m[0], x1, x2, y1: s.baseline - 0.8 * s.fontSize, y2: s.baseline + 0.2 * s.fontSize, b: s.baseline });
    }
  }
  return out;
}

function dist(w: Word, r: Rect): number {
  const dx = Math.max(0, w.x1 - (r.x + r.w), r.x - w.x2);
  const dy = Math.max(0, w.y1 - (r.y + r.h), r.y - w.y2);
  return Math.hypot(dx, dy);
}

/** Up to 8 printed words within 40pt of the rect (nearest first, then read in order), and the words inside it. */
function nearWords(words: Word[], r: Rect): { near: string; inside: string } {
  const inside = words.filter((w) => hOver({ x: w.x1, y: w.y1, w: w.x2 - w.x1, h: w.y2 - w.y1 }, r) > 0.5 * (w.x2 - w.x1) && w.b > r.y && w.b - 0.5 * (w.y2 - w.y1) < r.y + r.h);
  const near = words
    .map((w) => ({ w, d: dist(w, r) }))
    .filter((e) => e.d <= 40 && !inside.includes(e.w))
    .sort((a, b) => a.d - b.d)
    .slice(0, 8)
    .map((e) => e.w)
    .sort((a, b) => Math.round(a.b) - Math.round(b.b) || a.x1 - b.x1);
  const join = (ws: Word[]) => ws.map((w) => w.t).join(' ').slice(0, 120);
  return { near: join(near), inside: join(inside) };
}

// ---------------------------------------------------------------------------------------------------------------------
// OCR: the app's scan path, with tesseract.js in Node worker threads

const req = createRequire(import.meta.url);

interface Pool {
  recognize: Recognize;
  close(): Promise<void>;
  tag: string;
  stats: { calls: number; cached: number };
}

let pool: Pool | null = null;

/**
 * Starts the recognisers. tesseract.js on its own picks its relaxed-SIMD core in Node 22, which the app never uses, so
 * the workers run a copy of its Node worker script whose core is chosen the way src/pdf/ocr.ts chooses in a browser
 * (simd-lstm with WebAssembly SIMD, else lstm), with the app's language data (vite.config.ts OCR_FILES).
 */
async function startPool(size: number): Promise<Pool> {
  const tessMain = req.resolve('tesseract.js');
  const tess = resolve(dirname(tessMain), '..');
  const nm = resolve(tess, '..');
  const core = join(nm, 'tesseract.js-core');
  const lang = join(nm, '@tesseract.js-data/eng/4.0.0_best_int');
  const simd = WebAssembly.validate(
    new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]),
  );
  // OCR_CORE=stock: tesseract.js's own Node worker and core choice (relaxed SIMD in Node 22), to see what the app's choice changes.
  const stock = env.OCR_CORE === 'stock';
  const coreFile = stock ? 'stock' : simd ? 'tesseract-core-simd-lstm.js' : 'tesseract-core-lstm.js';
  const version = (dir: string) => (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string }).version;
  const tag = `tesseract.js@${version(tess)} core@${version(core)}/${coreFile} eng/4.0.0_best_int lstm dpi300`;
  mkdirSync(join(OCR_CACHE, 'words'), { recursive: true });
  const script = [
    "'use strict';",
    "const { parentPort } = require('worker_threads');",
    `const worker = require(${JSON.stringify(join(tess, 'src/worker-script/index.js'))});`,
    `const gunzip = require(${JSON.stringify(join(tess, 'src/worker-script/node/gunzip.js'))});`,
    `const cache = require(${JSON.stringify(join(tess, 'src/worker-script/node/cache.js'))});`,
    'let core = null;',
    'const getCore = async (_oem, _corePath, res) => {',
    "  if (!core) { res.progress({ status: 'loading tesseract core', progress: 0 });",
    `    core = require(${JSON.stringify(join(core, coreFile))});`,
    "    res.progress({ status: 'loading tesseract core', progress: 1 }); }",
    '  return core;',
    '};',
    "parentPort.on('message', (packet) => worker.dispatchHandlers(packet, (obj) => parentPort.postMessage(obj)));",
    'worker.setAdapter({ getCore, gunzip, fetch: global.fetch, ...cache });',
    '',
  ].join('\n');
  const workerPath = join(OCR_CACHE, `worker-${createHash('sha256').update(script).digest('hex').slice(0, 12)}.cjs`);
  if (!existsSync(workerPath)) writeFileSync(workerPath, script);

  const { createWorker, OEM } = (await import('tesseract.js')) as typeof import('tesseract.js');
  type W = Awaited<ReturnType<typeof createWorker>>;
  const started: Promise<{ worker: W; mode: string | null }>[] = [];
  const idle: { worker: W; mode: string | null }[] = [];
  const waiting: ((s: { worker: W; mode: string | null }) => void)[] = [];
  const spawn = async () => {
    const worker = await createWorker('eng', OEM.LSTM_ONLY, { ...(stock ? {} : { workerPath }), langPath: lang, gzip: true, cacheMethod: 'none' } as never);
    await worker.setParameters({ user_defined_dpi: '300' } as never);
    return { worker, mode: null as string | null };
  };
  const acquire = () => {
    const free = idle.pop();
    if (free) return Promise.resolve(free);
    if (started.length < size) {
      const s = spawn();
      started.push(s);
      return s;
    }
    return new Promise<{ worker: W; mode: string | null }>((res) => waiting.push(res));
  };
  const release = (s: { worker: W; mode: string | null }) => {
    const next = waiting.shift();
    if (next) next(s);
    else idle.push(s);
  };
  const PAGE_MODE = { page: '3', line: '7' } as const;
  const stats = { calls: 0, cached: 0 };
  const recognize: Recognize = async (pgm, mode) => {
    stats.calls++;
    const key = createHash('sha256').update(tag).update(mode).update(pgm).digest('hex');
    const file = join(OCR_CACHE, 'words', `${key}.json`);
    if (existsSync(file)) {
      stats.cached++;
      return JSON.parse(readFileSync(file, 'utf8'));
    }
    const slot = await acquire();
    try {
      if (slot.mode !== mode) {
        await slot.worker.setParameters({ tessedit_pageseg_mode: PAGE_MODE[mode] } as never);
        slot.mode = mode;
      }
      const { data } = await slot.worker.recognize(Buffer.from(pgm), {}, { blocks: true, text: false } as never);
      const words = wordsOf(data as never);
      writeFileSync(file, JSON.stringify(words));
      return words;
    } finally {
      release(slot);
    }
  };
  const close = async () => {
    await Promise.all(started.map((s) => s.then((x) => x.worker.terminate()).catch(() => undefined)));
  };
  return { recognize, close, tag, stats };
}

/** The scanned pages read as openPdf({ scan }) reads them, put into the extracted text the same way. */
async function readScans(doc: { getPage(n: number): Promise<unknown>; canvasFactory?: unknown }, pages: number[], texts: PageText[]): Promise<void> {
  const width = Math.min(Number(env.OCR_WORKERS ?? 3), pages.length);
  pool ??= await startPool(Math.max(1, Number(env.OCR_WORKERS ?? 3)));
  const factory = (doc as { canvasFactory: { create(w: number, h: number): ReturnType<MakeCanvas> } }).canvasFactory;
  const makeCanvas: MakeCanvas = (w, h) => factory.create(w, h);
  const queue = [...pages];
  const read = new Map<number, ScanPage>();
  const reader = async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      const page = (await doc.getPage(i + 1)) as { cleanup(): void };
      const rendered = await renderPage(page as never, makeCanvas);
      read.set(i, await analysePage(rendered, makeCanvas, pool!.recognize));
      page.cleanup();
    }
  };
  await Promise.all(Array.from({ length: width }, reader));
  for (const [i, page] of read) texts[i] = { ...texts[i], items: page.items, rules: page.rules, skew: page.skew, turn: page.turn };
}

// ---------------------------------------------------------------------------------------------------------------------
// Running detection the way the app does

interface Run {
  texts: PageText[];
  fields: Field[];
  steps: Field[];
  titles: Map<string, string>;
  scanPages: number[];
  secs: number;
  ocrSecs: number;
}

/** pdf.js gets the data files the app serves it (src/pdf/pdfjs.ts assetOptions), as paths into node_modules; ASSETS=0 leaves them out. */
function assetOptions() {
  if (env.ASSETS === '0') return {};
  const dir = resolve(dirname(req.resolve('pdfjs-dist/package.json')));
  return { cMapUrl: `${dir}/cmaps/`, standardFontDataUrl: `${dir}/standard_fonts/`, wasmUrl: `${dir}/wasm/`, iccUrl: `${dir}/iccs/` };
}

async function runDetection(file: string): Promise<Run> {
  const t0 = Date.now();
  const bytes = new Uint8Array(readFileSync(file));
  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: pdfjs.VerbosityLevel.ERRORS, ...assetOptions() });
  const doc = await task.promise;
  try {
    const ex = await extractDocument(pdfjs as never, doc as never, bytes);
    let ocrSecs = 0;
    if (ex.scanPages.length && env.SCAN !== '0') {
      const t1 = Date.now();
      await readScans(doc as never, ex.scanPages, ex.texts);
      ocrSecs = (Date.now() - t1) / 1000;
    }
    const det = detectFields(ex.texts);
    const others = isOthersFor(det.blocks, EMPTY_PROFILE);
    const steps = guideSteps({ fields: det.fields, items: [], isOthers: others });
    const titles = new Map(det.fields.map((f) => [f.id, stepTitle(f, det.fields)]));
    return { texts: ex.texts, fields: det.fields, steps, titles, scanPages: ex.scanPages, secs: (Date.now() - t0) / 1000, ocrSecs };
  } finally {
    await task.destroy();
  }
}

const readsBlank = (title: string) => title === 'Blank' || title.startsWith('Blank · ');

// ---------------------------------------------------------------------------------------------------------------------
// Scoring one document

interface Tally {
  docs: number;
  blanks: number;
  found: number;
  fields: number;
  phantoms: number;
  duplicates: number;
  merged: number;
  mergedBlanks: number;
  matched: number;
  xs: number;
  xe: number;
  kindN: number;
  kindOk: number;
  capN: number;
  capExact: number;
  capPartial: number;
  steps: number;
  blankTitles: number;
  circles: number;
  circlesFound: number;
}
const tally = (): Tally => ({
  docs: 0, blanks: 0, found: 0, fields: 0, phantoms: 0, duplicates: 0, merged: 0, mergedBlanks: 0, matched: 0, xs: 0, xe: 0,
  kindN: 0, kindOk: 0, capN: 0, capExact: 0, capPartial: 0, steps: 0, blankTitles: 0, circles: 0, circlesFound: 0,
});
function add(into: Tally, t: Partial<Tally>) {
  for (const k of Object.keys(t) as (keyof Tally)[]) into[k] += t[k] ?? 0;
}
function rates(t: Tally) {
  const pct = (a: number, b: number) => (b ? r1((100 * a) / b) : null);
  return {
    recall: pct(t.found, t.blanks),
    precision: pct(t.fields - t.phantoms, t.fields),
    xStartErr: t.matched ? r1(t.xs / t.matched) : null,
    xEndErr: t.matched ? r1(t.xe / t.matched) : null,
    kindAcc: pct(t.kindOk, t.kindN),
    captionExact: pct(t.capExact, t.capN),
    captionPartial: pct(t.capExact + t.capPartial, t.capN),
    blankTitlePct: pct(t.blankTitles, t.steps),
  };
}

function fieldOut(f: Field, title: string) {
  return { id: f.id, page: f.page + 1, rect: rr(f.rect), kind: f.kind, label: f.label, caption: f.caption ?? null, title, source: f.source, confidence: f.confidence };
}

function scoreDoc(gt: GtFile, family: string, run: Run) {
  const geoms = new Map<number, PageGeom>();
  const geom = (p: number): PageGeom => {
    let g = geoms.get(p);
    if (!g) {
      const t = run.texts[p];
      const unders: PageGeom['h'] = [];
      for (const s of t ? buildSegments(t.items, t.charWidth) : []) {
        const re = /_{3,}/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(s.text))) {
          const a = s.x0[m.index], b = s.x1[m.index + m[0].length - 1];
          if (a !== undefined && b !== undefined) unders.push({ x1: a, x2: b, y: s.baseline + 1.5 });
        }
      }
      g = { h: [...mergeH(t?.rules?.h ?? []), ...unders], v: t?.rules?.v ?? [], cells: [...(t?.rules?.cells ?? []), ...(t?.rules?.boxes ?? [])] };
      geoms.set(p, g);
    }
    return g;
  };
  const wordCache = new Map<number, Word[]>();
  const words = (p: number) => {
    let w = wordCache.get(p);
    if (!w) wordCache.set(p, (w = run.texts[p] ? pageWords(run.texts[p]) : []));
    return w;
  };

  const toBlank = (b: GtBlank, i: number): Blank => {
    const rect = blankRect(b);
    const page = b.page - 1;
    const tick = b.kind === 'check' || b.kind === 'radio';
    const visual = b.visual ?? (b.line ? (tick ? 'check' : 'line') : inferVisual(rect, b.kind, geom(page)));
    return { i, page, rect, kind: b.kind, caption: b.caption ?? null, who: b.who ?? 'applicant', visual, visualFrom: b.visual ? 'gt' : b.line ? 'line' : 'rules' };
  };
  const blanks = gt.blanks.map(toBlank);
  const circles = (gt.circleChoices ?? []).map(toBlank);
  const fields = run.fields;

  // Greedy one-to-one: best overlapping pairs first.
  const pairs: { b: number; f: number; o: number }[] = [];
  fields.forEach((f, fi) => {
    blanks.forEach((b, bi) => {
      if (b.page !== f.page) return;
      const o = qualifies(b.rect, f.rect);
      if (o > 0) pairs.push({ b: bi, f: fi, o });
    });
  });
  pairs.sort((a, b) => b.o - a.o);
  const fieldOf = new Map<number, number>();
  const blankOf = new Map<number, number>();
  for (const p of pairs) {
    if (fieldOf.has(p.b) || blankOf.has(p.f)) continue;
    fieldOf.set(p.b, p.f);
    blankOf.set(p.f, p.b);
  }
  const qualifyingBlanks = new Map<number, number[]>();
  for (const p of pairs) qualifyingBlanks.set(p.f, [...(qualifyingBlanks.get(p.f) ?? []), p.b]);

  // Optional targets (options printed to be circled): a field on one is not a phantom; one left unfound is not a miss.
  const circleHit = new Set<number>();
  const circleOf = new Map<number, number>();
  fields.forEach((f, fi) => {
    if (blankOf.has(fi)) return;
    let best = -1, bo = 0;
    circles.forEach((c, ci) => {
      if (c.page !== f.page || circleHit.has(ci)) return;
      const o = qualifies(c.rect, f.rect);
      if (o > bo) [best, bo] = [ci, o];
    });
    if (best >= 0) {
      circleHit.add(best);
      circleOf.set(fi, best);
    }
  });

  const t = tally();
  t.docs = 1;
  t.blanks = blanks.length;
  t.found = fieldOf.size;
  t.fields = fields.length;
  t.circles = circles.length;
  t.circlesFound = circleHit.size;
  t.steps = run.steps.length;
  t.blankTitles = run.steps.filter((f) => readsBlank(run.titles.get(f.id)!)).length;

  const perVisual = new Map<string, Tally>();
  const perKind = new Map<string, Tally>();
  const into = (m: Map<string, Tally>, k: string) => {
    let x = m.get(k);
    if (!x) m.set(k, (x = tally()));
    return x;
  };
  const confusion: Record<string, Record<string, number>> = {};

  const matches: unknown[] = [];
  const kindErrors: unknown[] = [];
  const captionErrors: unknown[] = [];
  const mergedOut: unknown[] = [];
  const mergedInto = new Map<number, number>();
  for (const [fi, bi] of blankOf) {
    const others = (qualifyingBlanks.get(fi) ?? []).filter((b) => b !== bi && !fieldOf.has(b));
    if (!others.length) continue;
    t.merged++;
    t.mergedBlanks += others.length;
    into(perVisual, blanks[bi].visual).merged++;
    for (const b of others) {
      mergedInto.set(b, fi);
      into(perVisual, blanks[b].visual).mergedBlanks++;
    }
    const f = fields[fi];
    mergedOut.push({ page: f.page + 1, field: fieldOut(f, run.titles.get(f.id)!), blanks: [bi, ...others].map((b) => ({ i: b, rect: rr(blanks[b].rect), kind: blanks[b].kind, caption: blanks[b].caption })) });
  }

  blanks.forEach((b, bi) => {
    const v = into(perVisual, b.visual);
    const k = into(perKind, b.kind);
    v.blanks++;
    k.blanks++;
    const fi = fieldOf.get(bi);
    if (fi === undefined) return;
    const f = fields[fi];
    const xs = f.rect.x - b.rect.x;
    const xe = f.rect.x + f.rect.w - (b.rect.x + b.rect.w);
    const ok = kindOk(b.kind, f.kind);
    const title = run.titles.get(f.id)!;
    const got = f.caption?.trim() || f.label;
    const cap = b.caption ? captionMatch(b.caption, got) : null;
    for (const x of [t, v, k]) {
      x.found += x === t ? 0 : 1;
      x.matched++;
      x.xs += Math.abs(xs);
      x.xe += Math.abs(xe);
      x.kindN++;
      x.kindOk += ok ? 1 : 0;
      if (cap) {
        x.capN++;
        x.capExact += cap === 'exact' ? 1 : 0;
        x.capPartial += cap === 'partial' ? 1 : 0;
      }
    }
    (confusion[b.kind] ??= {})[f.kind] = (confusion[b.kind][f.kind] ?? 0) + 1;
    matches.push({ i: bi, page: b.page + 1, kind: b.kind, visual: b.visual, field: f.id, fkind: f.kind, dxs: r1(xs), dxe: r1(xe), dy: r1(f.rect.y + f.rect.h - (b.rect.y + b.rect.h)), cap, title });
    if (!ok) kindErrors.push({ i: bi, page: b.page + 1, rect: rr(b.rect), gtKind: b.kind, kind: f.kind, caption: b.caption, label: f.label, title });
    if (cap && cap !== 'exact') captionErrors.push({ i: bi, page: b.page + 1, kind: b.kind, gt: b.caption, got, title, match: cap });
  });

  // Misses: why each blank went unfound.
  const misses = blanks
    .filter((_, bi) => !fieldOf.has(bi))
    .map((b) => {
      const merged = mergedInto.get(b.i);
      let reason = 'none';
      let nearest: unknown = null;
      if (merged !== undefined) {
        reason = 'merged';
        nearest = fieldOut(fields[merged], run.titles.get(fields[merged].id)!);
      } else {
        const touching = fields.filter((f) => f.page === b.page && touches(f.rect, b.rect));
        if (touching.length) {
          const f = touching.reduce((a, c) => (vOver(c.rect, b.rect) * hOver(c.rect, b.rect) > vOver(a.rect, b.rect) * hOver(a.rect, b.rect) ? c : a));
          // partial-v: a field over it sits too high or low (or is too tall); partial-h: it covers too little of its width.
          reason = !vOk(f.rect, b.rect) ? 'partial-v' : 'partial-h';
          nearest = fieldOut(f, run.titles.get(f.id)!);
        }
      }
      return { i: b.i, page: b.page + 1, rect: rr(b.rect), kind: b.kind, visual: b.visual, visualFrom: b.visualFrom, caption: b.caption, who: b.who, reason, nearest, ...nearWords(words(b.page), b.rect) };
    });

  // Phantoms: fields matching nothing; duplicates: fields on a blank another field already took.
  const phantoms: unknown[] = [];
  const duplicates: unknown[] = [];
  fields.forEach((f, fi) => {
    if (blankOf.has(fi) || circleOf.has(fi)) return;
    const q = qualifyingBlanks.get(fi);
    const title = run.titles.get(f.id)!;
    if (q?.length) {
      const bi = q.reduce((a, c) => (qualifies(blanks[c].rect, f.rect) > qualifies(blanks[a].rect, f.rect) ? c : a));
      t.duplicates++;
      into(perVisual, blanks[bi].visual).duplicates++;
      duplicates.push({ page: f.page + 1, field: fieldOut(f, title), blank: { i: bi, rect: rr(blanks[bi].rect), kind: blanks[bi].kind, caption: blanks[bi].caption }, takenBy: fields[fieldOf.get(bi)!].id });
      return;
    }
    t.phantoms++;
    const touching = blanks.filter((b) => b.page === f.page && touches(f.rect, b.rect));
    phantoms.push({ ...fieldOut(f, title), reason: touching.length ? (touching.some((b) => vOk(f.rect, b.rect)) ? 'partial-h' : 'partial-v') : 'none', touches: touching.map((b) => b.i), ...nearWords(words(f.page), f.rect) });
  });

  const byVisual = Object.fromEntries([...perVisual].map(([k, v]) => [k, { ...v, ...rates(v) }]));
  const byKind = Object.fromEntries([...perKind].map(([k, v]) => [k, { ...v, ...rates(v) }]));
  return {
    file: gt.file,
    family,
    pages: run.texts.length,
    pageSizes: run.texts.map((p) => [r1(p.width), r1(p.height)]),
    scanPages: run.scanPages.length,
    secs: r1(run.secs),
    ocrSecs: r1(run.ocrSecs),
    ...t,
    ...rates(t),
    byVisual,
    byKind,
    confusion,
    missList: misses,
    phantomList: phantoms,
    duplicateList: duplicates,
    mergedList: mergedOut,
    kindErrors,
    captionErrors,
    blankTitleSteps: run.steps.filter((f) => readsBlank(run.titles.get(f.id)!)).map((f) => ({ id: f.id, page: f.page + 1, rect: rr(f.rect), kind: f.kind, source: f.source, ...nearWords(words(f.page), f.rect) })),
    matches,
    fieldList: fields.map((f, fi) => ({ ...fieldOut(f, run.titles.get(f.id)!), blank: blankOf.get(fi) ?? null })),
    tally: t,
    perVisualTally: Object.fromEntries(perVisual),
    perKindTally: Object.fromEntries(perKind),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Report

const pad = (s: unknown, n: number) => String(s ?? '-').padStart(n);
const padR = (s: unknown, n: number) => String(s ?? '-').padEnd(n);
const pc = (v: number | null) => (v === null ? '-' : v.toFixed(1));

function row(name: string, t: Tally, extra = '') {
  const r = rates(t);
  return (
    padR(name, 24) + pad(t.blanks, 6) + pad(t.found, 6) + pad(pc(r.recall), 7) + pad(t.fields, 6) + pad(t.phantoms, 6) + pad(pc(r.precision), 7) +
    pad(t.duplicates, 5) + pad(t.merged, 5) + pad(r.xStartErr, 6) + pad(r.xEndErr, 6) + pad(pc(r.kindAcc), 7) +
    pad(t.capN ? `${pc(r.captionExact)}/${pc(r.captionPartial)}` : '-', 12) + pad(t.steps, 6) + pad(t.blankTitles, 6) + extra
  );
}
const HEAD =
  padR('', 24) + pad('blank', 6) + pad('found', 6) + pad('recall', 7) + pad('field', 6) + pad('phant', 6) + pad('prec', 7) + pad('dup', 5) + pad('merg', 5) +
  pad('xs', 6) + pad('xe', 6) + pad('kind%', 7) + pad('cap ex/part', 12) + pad('steps', 6) + pad('Blank', 6);
/** Per visual: what can be put on a blank (phantoms, steps and titles belong to documents, not to a kind of blank). */
function vrow(name: string, t: Tally) {
  const r = rates(t);
  return (
    padR(name, 24) + pad(t.blanks, 6) + pad(t.found, 6) + pad(pc(r.recall), 7) + pad(t.duplicates, 5) + pad(t.merged, 5) + pad(t.mergedBlanks, 6) +
    pad(r.xStartErr, 6) + pad(r.xEndErr, 6) + pad(pc(r.kindAcc), 7) + pad(t.capN ? `${pc(r.captionExact)}/${pc(r.captionPartial)}` : '-', 12)
  );
}
const VHEAD = pad('blank', 6) + pad('found', 6) + pad('recall', 7) + pad('dup', 5) + pad('merg', 5) + pad('mergB', 6) + pad('xs', 6) + pad('xe', 6) + pad('kind%', 7) + pad('cap ex/part', 12);

// Skipped unless OUT is set, so a plain `npm test` in a worktree holding this file stays green and fast.
test.skipIf(!env.OUT)('score', async () => {
  const out = env.OUT!;
  mkdirSync(out, { recursive: true });
  const progress = join(out, 'progress.log');
  writeFileSync(progress, '');
  const log = (s: string) => appendFileSync(progress, `${new Date().toISOString().slice(11, 19)} ${s}\n`);
  const t0 = Date.now();

  const gts: { gt: GtFile; family: string; pdf: string; path: string }[] = [];
  for (const dir of GT_DIRS) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const gt = JSON.parse(readFileSync(join(dir, name), 'utf8')) as GtFile;
      if (!Array.isArray(gt.blanks)) continue;
      gt.file ??= name.replace(/\.json$/, '');
      const family = gt.family ?? (gt.blanks.some((b) => b.line) ? 'texas' : 'other');
      const pdf = gt.pdf ?? join(TEXAS_PDFS, `${gt.file}.pdf`);
      if (ONLY && !ONLY.has(gt.file)) continue;
      if (env.SCAN === '0' && family === 'scan') continue;
      gts.push({ gt, family, pdf, path: join(dir, name) });
    }
  }

  const docs: ReturnType<typeof scoreDoc>[] = [];
  const errors: { file: string; error: string }[] = [];
  try {
    for (const { gt, family, pdf } of gts) {
      try {
        if (!existsSync(pdf)) throw new Error(`PDF not found: ${pdf}`);
        const run = await runDetection(pdf);
        const d = scoreDoc(gt, family, run);
        docs.push(d);
        log(`${gt.file} ${family} blanks=${d.blanks} found=${d.found} fields=${d.fields} secs=${d.secs} ocr=${d.ocrSecs}`);
      } catch (e) {
        errors.push({ file: gt.file, error: String((e as Error)?.stack ?? e) });
        log(`${gt.file} ERROR ${(e as Error)?.message}`);
      }
    }

    // Reference documents: no ground truth; the count of blanks found is what must not move unexpectedly.
    const regression: { name: string; fields: number | null; base: number | null; steps?: number; blankTitles?: number; scanPages?: number; error?: string }[] = [];
    const regNames = Object.keys(REG_BASE).filter((n) => !ONLY || ONLY.has(n) || !Object.keys(REG_BASE).some((m) => ONLY.has(m)));
    for (const name of regNames) {
      const file = join(REG_DIR, `${name}.pdf`);
      try {
        const run = await runDetection(file);
        // Counts only: Rental-signed holds a real person's details, so nothing from its text is written or printed.
        regression.push({ name, fields: run.fields.length, base: REG_BASE[name] ?? null, steps: run.steps.length, blankTitles: run.steps.filter((f) => readsBlank(run.titles.get(f.id)!)).length, scanPages: run.scanPages.length });
      } catch (e) {
        regression.push({ name, fields: null, base: REG_BASE[name] ?? null, error: (e as Error).message });
      }
    }

    // Totals.
    const fam = new Map<string, Tally>();
    const vis = new Map<string, Tally>();
    const kind = new Map<string, Tally>();
    const all = tally();
    const confusion: Record<string, Record<string, Record<string, number>>> = {};
    for (const d of docs) {
      add(all, d.tally);
      add((fam.get(d.family) ?? fam.set(d.family, tally()).get(d.family))!, d.tally);
      for (const [k, v] of Object.entries(d.perVisualTally)) add((vis.get(k) ?? vis.set(k, tally()).get(k))!, v);
      for (const [k, v] of Object.entries(d.perKindTally)) add((kind.get(k) ?? kind.set(k, tally()).get(k))!, v);
      for (const [g, m] of Object.entries(d.confusion)) for (const [k, n] of Object.entries(m)) ((confusion[d.family] ??= {})[g] ??= {})[k] = (confusion[d.family][g][k] ?? 0) + n;
    }
    const famOrder = [...FAMILIES.filter((f) => fam.has(f)), ...[...fam.keys()].filter((f) => !FAMILIES.includes(f))];
    // Per visual and family (fillable 'box' and printed 'box' fail differently).
    const visFam = new Map<string, Tally>();
    for (const d of docs) for (const [k, v] of Object.entries(d.perVisualTally)) add((visFam.get(`${d.family}/${k}`) ?? visFam.set(`${d.family}/${k}`, tally()).get(`${d.family}/${k}`))!, v);

    const lines: string[] = [];
    lines.push(`blank-detection score  ${new Date().toISOString()}  docs=${docs.length} errors=${errors.length}  ${r1((Date.now() - t0) / 1000)}s` + (pool ? `  ocr calls=${pool.stats.calls} cached=${pool.stats.cached}` : ''));
    lines.push('xs/xe: mean |x-start| / |x-end| error (pt) over matches; cap ex/part: caption exact / exact+partial %; Blank: guide steps titled "Blank"');
    lines.push('');
    lines.push(HEAD + pad('secs', 7));
    for (const f of famOrder) {
      for (const d of docs.filter((x) => x.family === f)) lines.push(row(`${d.file}`, d.tally, pad(d.secs, 7)));
      lines.push(row(`= ${f}`, fam.get(f)!));
      lines.push('');
    }
    lines.push(row('= ALL', all));
    lines.push('');
    lines.push(HEAD.replace(/^ {24}/, padR('family', 24)));
    for (const f of famOrder) lines.push(row(f, fam.get(f)!));
    lines.push(row('ALL', all));
    lines.push('');
    lines.push(padR('visual', 24) + VHEAD);
    const visOrder = ['box', 'line', 'check', 'comb', 'none'];
    for (const v of [...visOrder.filter((x) => vis.has(x)), ...[...vis.keys()].filter((x) => !visOrder.includes(x))]) lines.push(vrow(v, vis.get(v)!));
    lines.push('');
    lines.push(padR('family/visual', 24) + VHEAD);
    for (const k of [...visFam.keys()].sort((a, b) => FAMILIES.indexOf(a.split('/')[0]) - FAMILIES.indexOf(b.split('/')[0]) || a.localeCompare(b))) lines.push(vrow(k, visFam.get(k)!));
    lines.push('');
    lines.push(padR('gt kind', 24) + pad('blank', 6) + pad('found', 6) + pad('recall', 7) + pad('kind%', 7) + '  engine kinds (matched)');
    for (const [k, v] of [...kind].sort((a, b) => b[1].blanks - a[1].blanks)) {
      const r = rates(v);
      const engine: Record<string, number> = {};
      for (const fm of Object.values(confusion)) for (const [ek, n] of Object.entries(fm[k] ?? {})) engine[ek] = (engine[ek] ?? 0) + n;
      lines.push(padR(k, 24) + pad(v.blanks, 6) + pad(v.found, 6) + pad(pc(r.recall), 7) + pad(pc(r.kindAcc), 7) + '  ' + Object.entries(engine).sort((a, b) => b[1] - a[1]).map(([ek, n]) => `${ek}:${n}`).join(' '));
    }
    lines.push('');
    lines.push('reference docs (fields found; base c2af8ff): ' + regression.map((r) => `${r.name} ${r.fields ?? 'ERR'}${r.base !== null && r.fields !== r.base ? ` (base ${r.base})` : ''}`).join(', '));
    const regMoved = regression.filter((r) => r.base !== null && r.fields !== r.base);
    lines.push(regMoved.length ? `REFERENCE COUNTS MOVED: ${regMoved.map((r) => `${r.name} ${r.base}->${r.fields ?? 'ERR'}`).join(', ')}` : 'reference counts as on base');
    for (const e of errors) lines.push(`ERROR ${e.file}: ${e.error.split('\n')[0]}`);

    // Against an earlier run.
    let baseCmp: unknown = null;
    if (env.BASE && existsSync(join(env.BASE, 'score.json'))) {
      const base = JSON.parse(readFileSync(join(env.BASE, 'score.json'), 'utf8')) as { docs: (Partial<Tally> & { file: string })[] };
      // Both sides are summed over the documents scored in both runs, so ONLY and a grown GT set compare like with like.
      const keys = Object.keys(tally()) as (keyof Tally)[];
      const pick = (o: Partial<Tally>): Tally => {
        const t = tally();
        for (const k of keys) t[k] = typeof o[k] === 'number' ? o[k] : 0;
        return t;
      };
      const nowFam = new Map<string, Tally>();
      const baseFam = new Map<string, Tally>();
      const nowAll = tally();
      const baseAll = tally();
      const unseen: string[] = [];
      for (const d of docs) {
        const b = base.docs.find((x) => x.file === d.file);
        if (!b) {
          unseen.push(d.file);
          continue;
        }
        add(nowFam.get(d.family) ?? nowFam.set(d.family, tally()).get(d.family)!, d.tally);
        add(baseFam.get(d.family) ?? baseFam.set(d.family, tally()).get(d.family)!, pick(b));
        add(nowAll, d.tally);
        add(baseAll, pick(b));
      }
      const dv = (a: number | null, b: number | null | undefined) => (a === null || b === null || b === undefined ? '-' : `${a - b >= 0 ? '+' : ''}${r1(a - b)}`);
      lines.push('');
      lines.push(`against ${env.BASE} (same documents on both sides${unseen.length ? `; not in base: ${unseen.join(', ')}` : ''}):`);
      lines.push(padR('family', 12) + pad('recall', 8) + pad('prec', 8) + pad('found', 7) + pad('phant', 7) + pad('dup', 6) + pad('merg', 6) + pad('kind%', 7) + pad('capEx', 7) + pad('Blank', 7));
      for (const f of [...famOrder, 'ALL']) {
        const now = f === 'ALL' ? nowAll : nowFam.get(f);
        const b = f === 'ALL' ? baseAll : baseFam.get(f);
        if (!now || !b) continue;
        const r = rates(now);
        const q = rates(b);
        lines.push(padR(f, 12) + pad(dv(r.recall, q.recall), 8) + pad(dv(r.precision, q.precision), 8) + pad(dv(now.found, b.found), 7) + pad(dv(now.phantoms, b.phantoms), 7) + pad(dv(now.duplicates, b.duplicates), 6) + pad(dv(now.merged, b.merged), 6) + pad(dv(r.kindAcc, q.kindAcc), 7) + pad(dv(r.captionExact, q.captionExact), 7) + pad(dv(now.blankTitles, b.blankTitles), 7));
      }
      const changed = docs
        .map((d) => ({ d, b: base.docs.find((x) => x.file === d.file) }))
        .filter(({ d, b }) => b && (b.found !== d.found || b.fields !== d.fields || b.phantoms !== d.phantoms || b.duplicates !== d.duplicates || b.merged !== d.merged));
      for (const { d, b } of changed) lines.push(`  ${padR(d.file, 24)} found ${b!.found}->${d.found}  fields ${b!.fields}->${d.fields}  phantoms ${b!.phantoms}->${d.phantoms}  dup ${b!.duplicates}->${d.duplicates}  merged ${b!.merged}->${d.merged}`);
      baseCmp = { base: env.BASE, changed: changed.map(({ d }) => d.file) };
    }

    const table = lines.join('\n');
    writeFileSync(join(out, 'table.txt'), table + '\n');
    const summary = (t: Tally) => ({ ...t, ...rates(t) });
    writeFileSync(
      join(out, 'score.json'),
      JSON.stringify(
        {
          generated: new Date().toISOString(),
          cwd: process.cwd(),
          rules: {
            match: 'same page; vertical overlap >= 40% of the smaller height; horizontal overlap >= 50% of the shorter width; greedy one-to-one by IoU',
            texasLine: 'line {x1,x2,y} -> x1..x2, y-14..y+2',
            precision: 'fields not matching any blank (phantoms) count against it; duplicates are counted separately',
            duplicates: 'fields qualifying only for blanks another field already took',
            merged: 'matched fields that also qualify for blanks left unmatched (mergedBlanks counts those blanks)',
            kind: 'gt kinds mapped loosely onto FieldKind (see kindOk)',
            caption: 'field.caption, else field.label, against gt caption: lower case, punctuation and a leading item number dropped; exact also when equal without parenthesised words; partial when one holds the other whole',
            blankTitle: 'guide steps (guideSteps, no items, isOthersFor with the empty profile) whose stepTitle reads "Blank"',
            visual: 'from the ground truth; Texas blanks are line; printed blanks inferred from vector rules (inferVisual), visualFrom says which',
            circleChoices: 'options printed to be circled: optional, not in recall; a field on one is not a phantom',
            ocr: pool ? pool.tag : 'not used',
          },
          families: { ...Object.fromEntries([...fam].map(([k, v]) => [k, summary(v)])), ALL: summary(all) },
          visuals: Object.fromEntries([...vis].map(([k, v]) => [k, summary(v)])),
          visualsByFamily: Object.fromEntries([...visFam].map(([k, v]) => [k, summary(v)])),
          kinds: Object.fromEntries([...kind].map(([k, v]) => [k, summary(v)])),
          confusion,
          regression,
          errors,
          baseCompare: baseCmp,
          docs: docs.map(({ tally: _t, perVisualTally: _v, perKindTally: _k, ...d }) => d),
        },
        null,
        1,
      ),
    );
    console.log(table);
  } finally {
    await pool?.close();
    pool = null;
  }
}, 3_600_000);
