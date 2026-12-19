/**
 * Smoke test of the real app, run inside the native web view when the app is launched with
 * `-SuitUpSelfTest YES` (native/scripts/build.sh does this in the iPhone Simulator and on the Mac
 * before anything ships). It goes through what the person does with a document, using the bundled
 * pdf.js, fonts, OCR worker and WebAssembly core as served by the app's loopback server, and
 * IndexedDB at the app's origin:
 *
 *   sample → open + detect → auto-fill + signature → export → reopen → library round trip → OCR a scan
 *
 * The app runs it in a non-persistent data store with iCloud off, so it never touches saved documents.
 * The result goes to the app on the "suitupSelfTest" handler, which prints it and exits.
 */
import { PDFDocument } from '@cantoo/pdf-lib';
import { planAutofill } from '../engine/autofill';
import { detectFields } from '../engine/detect';
import { exportPdf } from '../engine/exportPdf';
import { EMPTY_PROFILE, type Profile } from '../engine/profile';
import type { Item } from '../engine/types';
import { buildSampleContract } from '../sample/sampleContract';
import { createDoc, deleteDoc, loadDoc } from '../state/library';
import type { SavedInk } from '../state/storage';
import { inkForField, textsForField } from '../ui/fill';
import { baselineRatio } from '../ui/textMetrics';

export interface SelfTestStep {
  name: string;
  ms: number;
  detail: string;
}

export interface SelfTestReport {
  ok: boolean;
  steps: SelfTestStep[];
  error?: string;
}

const PROFILE: Profile = {
  ...EMPTY_PROFILE,
  fullName: 'Avery Stone',
  company: 'Lakeside Trading LLC',
  title: 'Managing Member',
  email: 'avery@example.com',
  street: '12 Harbor Road',
  city: 'Austin',
  state: 'TX',
  zip: '78701',
};

/** The sample has 6 blanks on page 1 and 8 on page 2 (tests/engine.test.ts checks the same). */
const SAMPLE_FIELDS = 14;

class Failed extends Error {}

function check(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Failed(message);
}

/** A drawn signature, as the signature dialog would save it. */
function testInk(): SavedInk {
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 120;
  const c = canvas.getContext('2d');
  check(!!c, 'No 2D canvas');
  c.strokeStyle = '#000';
  c.lineWidth = 5;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(16, 90);
  c.bezierCurveTo(80, 0, 120, 120, 180, 50);
  c.bezierCurveTo(230, 0, 260, 110, 344, 40);
  c.stroke();
  const src = canvas.toDataURL('image/png');
  canvas.width = canvas.height = 0;
  return { src, aspect: 3 };
}

/** Page 1 of `bytes` drawn as a picture and wrapped in a new PDF, like a phone scan of the printout. */
async function scanOf(bytes: Uint8Array): Promise<Uint8Array> {
  const { openPdf, renderThumb } = await import('../pdf/pdfjs');
  const opened = await openPdf(bytes);
  const jpeg = await renderThumb(opened.proxy, 1700, 1);
  await opened.proxy.loadingTask.destroy();
  const doc = await PDFDocument.create();
  const image = await doc.embedJpg(jpeg);
  doc.addPage([612, 792]).drawImage(image, { x: 0, y: 0, width: 612, height: 792 });
  return doc.save();
}

export async function selfTest(): Promise<SelfTestReport> {
  const steps: SelfTestStep[] = [];
  const step = async (name: string, run: () => Promise<string>) => {
    const start = performance.now();
    const detail = await run();
    steps.push({ name, ms: Math.round(performance.now() - start), detail });
  };

  try {
    const { openPdf } = await import('../pdf/pdfjs');
    let source: Uint8Array = new Uint8Array();
    let items: Item[] = [];
    let exported: Uint8Array = new Uint8Array();
    let pages: Awaited<ReturnType<typeof openPdf>>['pages'] = [];

    await step('sample', async () => {
      source = await buildSampleContract();
      return `${source.length} bytes`;
    });

    await step('detect', async () => {
      const opened = await openPdf(source);
      pages = opened.pages;
      const { fields, blocks } = detectFields(opened.texts);
      await opened.proxy.loadingTask.destroy();
      check(fields.length === SAMPLE_FIELDS, `found ${fields.length} blanks, expected ${SAMPLE_FIELDS}`);
      const plan = planAutofill({
        fields,
        blocks,
        profile: PROFILE,
        today: new Date(2026, 10, 25),
        filled: new Set(),
        hasSignature: true,
        hasInitials: false,
      });
      const ink = testInk();
      items = plan.flatMap((a): Item[] => (a.type === 'text' ? textsForField(a.field, a.text) : [inkForField(a.field, ink, a.role)]));
      check(items.some((it) => it.type === 'image'), 'auto-fill placed no signature');
      check(items.filter((it) => it.type === 'text').length >= 6, `auto-fill made ${items.length} fills`);
      return `${fields.length} blanks, ${items.length} fills`;
    });

    await step('export', async () => {
      exported = await exportPdf({ bytes: source, pages, items, formValues: {}, baselineRatio: baselineRatio() });
      const head = new TextDecoder().decode(exported.subarray(0, 5));
      check(head === '%PDF-', 'export is not a PDF');
      const again = await openPdf(exported);
      const text = again.texts.flatMap((p) => p.items.map((it) => it.str)).join(' ');
      await again.proxy.loadingTask.destroy();
      check(again.pages.length === 2, `export has ${again.pages.length} pages`);
      check(text.includes('Lakeside Trading LLC'), 'filled company missing from the export');
      return `${exported.length} bytes`;
    });

    await step('library', async () => {
      const content = { items, formValues: {} };
      const id = await createDoc('Self-test', source, pages.length, undefined, { content });
      try {
        const saved = await loadDoc(id);
        check(!!saved, 'saved document not found');
        check(saved.bytes.length === source.length, 'saved file changed size');
        check(saved.content.items.length === items.length, 'saved fills changed');
      } finally {
        await deleteDoc(id, { quiet: true });
      }
      return 'saved, reopened, deleted';
    });

    await step('ocr', async () => {
      const scan = await scanOf(source);
      const opened = await openPdf(scan, { scan: {} });
      const words = opened.texts[0]?.items.length ?? 0;
      const { fields } = detectFields(opened.texts);
      await opened.proxy.loadingTask.destroy();
      check(words > 20, `OCR read ${words} words`);
      check(fields.length >= 3, `found ${fields.length} blanks on the scan`);
      return `${words} words, ${fields.length} blanks`;
    });

    return { ok: true, steps };
  } catch (e) {
    const where = `step ${steps.length + 1}`;
    const message = e instanceof Error ? e.message : String(e);
    // openPdf and others rethrow with a message for people; the cause says what actually broke.
    const cause = e instanceof Error && e.cause !== undefined ? ` (cause: ${e.cause instanceof Error ? `${e.cause.name}: ${e.cause.message}` : String(e.cause)})` : '';
    return { ok: false, steps, error: e instanceof Failed ? `${where}: ${message}` : `${where}: ${e instanceof Error ? e.name : 'Error'}: ${message}${cause}` };
  }
}

/** Runs the test once and hands the result to the app. */
export async function runSelfTest(): Promise<void> {
  const report = await selfTest();
  const handler = (window as { webkit?: { messageHandlers?: { suitupSelfTest?: { postMessage(m: unknown): void } } } }).webkit
    ?.messageHandlers?.suitupSelfTest;
  handler?.postMessage(JSON.stringify(report));
}
