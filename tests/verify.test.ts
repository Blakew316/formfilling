/**
 * Verify a copy (src/engine/verify.ts): a copy with its signing record checks out until anything
 * changes what it shows; files without a record, protected files and older text-only records.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import { exportPdf } from '../src/engine/exportPdf';
import { sha256Hex } from '../src/engine/hash';
import { appendRecord, RECORD_KEY } from '../src/engine/record';
import type { PageInfo } from '../src/engine/types';
import { matchLibrary, verifyCopy } from '../src/engine/verify';
import { buildSampleContract } from '../src/sample/sampleContract';
import type { Content } from '../src/state/editor';
import { loadIssued } from '../src/state/issued';
import { deliveredPdf } from '../src/ui/output';

// Text measuring needs a canvas; the copies here hold no text that needs it.
// Text is measured to keep it inside its blank and on the page (src/ui/fit.ts); a rough width does here.
vi.mock('../src/ui/textMetrics', () => ({ baselineRatio: () => 0.9, DOC_LINE_HEIGHT: 1.2, MIN_FIT_SIZE: 8, textWidth: (t: string, size: number) => t.length * size * 0.5, rasterizeText: async () => null }));

const NAME = 'Café – Services Agreement.pdf';
const SIGNED = Date.UTC(2026, 11, 18, 15, 4, 5);

async function pagesOf(bytes: Uint8Array): Promise<PageInfo[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p, index) => ({ index, width: p.getWidth(), height: p.getHeight(), viewTransform: [1, 0, 0, -1, 0, p.getHeight()] }));
}

/** A filled copy with its signing record, the way Download makes one. */
async function signedCopy() {
  const original = await buildSampleContract();
  const filled = await exportPdf({
    bytes: original,
    pages: await pagesOf(original),
    items: [{ id: 't', type: 'text', page: 0, x: 120, y: 300, fontSize: 11, text: 'Avery Stone' }],
    formValues: {},
    baselineRatio: 0.9,
  });
  const [originalSha, filledSha] = await Promise.all([sha256Hex(original), sha256Hex(filled)]);
  const out = await appendRecord(filled, {
    name: NAME,
    pages: 0,
    marks: [{ role: 'signature', page: 1, signer: 'Avery Stone', placedAt: SIGNED }],
    originalSha,
    filledSha,
    filledBytes: filled.length,
    preparedAt: SIGNED + 60_000,
  });
  return { original, filled, out, originalSha, filledSha };
}

afterEach(() => vi.restoreAllMocks());

describe('verify a copy', () => {
  it('confirms an unchanged copy from its record data', async () => {
    const { out, originalSha, filledSha, filled } = await signedCopy();
    const v = await verifyCopy(out);
    expect(v.status).toBe('unchanged');
    if (v.status !== 'unchanged') return;
    expect(v.sha).toBe(filledSha);
    expect(v.record).toMatchObject({ name: NAME, originalSha, filledSha, length: filled.length, signers: ['Avery Stone'], legacy: false });
    expect(v.record.signed).toBe(new Date(SIGNED).toISOString());
  });

  it('reports a copy changed by an update after the record', async () => {
    const { out } = await signedCopy();
    const doc = await PDFDocument.load(out, { forIncrementalUpdate: true, updateMetadata: false });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.getPage(0).drawText('$1,000,000', { x: 300, y: 500, size: 12, font });
    const edited = await doc.commit();
    expect(await verifyCopy(edited)).toMatchObject({ status: 'changed', why: 'after' });
  });

  it('reports a copy whose signed bytes were altered', async () => {
    const { out } = await signedCopy();
    const flipped = out.slice();
    flipped[11] ^= 0x01; // inside the binary comment under the header: still a readable PDF
    expect(await verifyCopy(flipped)).toMatchObject({ status: 'changed', why: 'bytes' });
  });

  it('reports a copy saved again by another program', async () => {
    const { out } = await signedCopy();
    const resaved = await (await PDFDocument.load(out)).save();
    expect(await verifyCopy(resaved)).toMatchObject({ status: 'changed', why: 'bytes' });
  });

  it('reports a record whose own update also changes the document', async () => {
    const { filled, filledSha } = await signedCopy();
    const doc = await PDFDocument.load(filled, { forIncrementalUpdate: true, updateMetadata: false });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.getPage(0).drawText('$1,000,000', { x: 300, y: 500, size: 12, font });
    doc.addPage();
    doc.catalog.set(
      PDFName.of(RECORD_KEY),
      doc.context.register(
        doc.context.obj({ V: 1, Name: PDFHexString.fromText('x.pdf'), RecordPages: 1, Original: PDFString.of('a'.repeat(64)), Filled: PDFString.of(filledSha), Length: filled.length }),
      ),
    );
    expect(await verifyCopy(await doc.commit())).toMatchObject({ status: 'changed', why: 'inside' });
  });

  it('says when a file has no signing record', async () => {
    const plain = await buildSampleContract();
    expect(await verifyCopy(plain)).toEqual({ status: 'none', sha: await sha256Hex(plain) });
  });

  it('reads records made before the data dictionary from the record page', async () => {
    // The record exactly as it was written before: the page, and no catalog entry.
    const set = PDFDict.prototype.set;
    vi.spyOn(PDFDict.prototype, 'set').mockImplementation(function (this: PDFDict, key, value) {
      if (key === PDFName.of(RECORD_KEY)) return;
      return set.call(this, key, value);
    });
    const { out, filledSha, originalSha, filled } = await signedCopy();
    vi.restoreAllMocks();
    expect(Buffer.from(out).includes(RECORD_KEY)).toBe(false);
    const v = await verifyCopy(out);
    expect(v).toMatchObject({ status: 'unchanged', record: { legacy: true, name: NAME, filledSha, originalSha, length: filled.length } });

    const doc = await PDFDocument.load(out, { forIncrementalUpdate: true, updateMetadata: false });
    doc.getPage(0).drawText('edited', { x: 300, y: 500, size: 12 });
    expect(await verifyCopy(await doc.commit())).toMatchObject({ status: 'changed', why: 'after' });
  });

  it('cannot check a password-protected copy, and says so', async () => {
    const { out } = await signedCopy();
    const doc = await PDFDocument.load(out);
    doc.encrypt({ userPassword: 'open sesame', ownerPassword: 'owner' });
    expect(await verifyCopy(await doc.save())).toEqual({ status: 'locked' });
  });

  it('does not throw on a file that is not a PDF', async () => {
    expect(await verifyCopy(new TextEncoder().encode('hello'))).toEqual({ status: 'unreadable' });
  });
});

describe('library matches', () => {
  const record = { name: 'x.pdf', originalSha: 'o'.repeat(64), filledSha: 'f'.repeat(64), length: 10, signers: [], legacy: false };

  it('names a copy made here and the saved original, strongest first', () => {
    const docs = [
      { id: 'a', name: 'Lease.pdf', sha: 'o'.repeat(64) },
      { id: 'b', name: 'Other.pdf', sha: '0'.repeat(64) },
    ];
    const issued = [{ filled: 'f'.repeat(64), original: 'o'.repeat(64), id: 'a', name: 'Lease.pdf', at: 5 }];
    expect(matchLibrary({ status: 'unchanged', record, sha: 'f'.repeat(64) }, 'w'.repeat(64), docs, issued)).toEqual([
      { kind: 'issued', name: 'Lease.pdf', at: 5, id: 'a' },
      { kind: 'original', name: 'Lease.pdf', id: 'a' },
    ]);
  });

  it('matches only on the bytes the record covers, not on what the record claims', () => {
    const issued = [{ filled: 'f'.repeat(64), original: 'o'.repeat(64), name: 'Lease.pdf', at: 5 }];
    expect(matchLibrary({ status: 'changed', record, sha: 'e'.repeat(64), why: 'bytes' }, 'w'.repeat(64), [], issued)).toEqual([]);
  });

  it('finds the same file for a copy without a record', () => {
    const docs = [{ id: 'a', name: 'Lease.pdf', sha: 'w'.repeat(64) }];
    expect(matchLibrary({ status: 'none', sha: 'w'.repeat(64) }, 'w'.repeat(64), docs, [])).toEqual([{ kind: 'file', name: 'Lease.pdf', id: 'a' }]);
  });

  it('names the document saved first when later copies hold the same file', () => {
    // Newest first, as the library lists them: a partner's signed return and a "Fill again" copy share the original.
    const docs = [
      { id: 's', name: 'Reseller · signed', sha: 'o'.repeat(64), createdAt: 30 },
      { id: 'r', name: 'Reseller', sha: 'o'.repeat(64), createdAt: 10 },
      { id: 'c', name: 'Reseller', sha: 'o'.repeat(64), createdAt: 20 },
    ];
    expect(matchLibrary({ status: 'none', sha: 'o'.repeat(64) }, 'o'.repeat(64), docs, [])).toEqual([{ kind: 'file', name: 'Reseller', id: 'r' }]);
    expect(matchLibrary({ status: 'unchanged', record, sha: 'f'.repeat(64) }, 'w'.repeat(64), docs, [])).toEqual([{ kind: 'original', name: 'Reseller', id: 'r' }]);
  });

  it('recognises a copy made here without a record by the whole file', () => {
    const issued = [{ filled: 'w'.repeat(64), original: 'o'.repeat(64), id: 'a', name: 'Lease.pdf', at: 5 }];
    expect(matchLibrary({ status: 'none', sha: 'w'.repeat(64) }, 'w'.repeat(64), [], issued)).toEqual([{ kind: 'issued', name: 'Lease.pdf', at: 5, id: 'a' }]);
  });
});

describe('copies made here', () => {
  it('notes a download made with the signing record off, so Verify can match it', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    try {
      const original = await buildSampleContract();
      const content = { items: [{ id: 't', type: 'text', page: 0, x: 120, y: 300, fontSize: 11, text: 'Avery Stone' }], formValues: {} } as Content;
      const out = await deliveredPdf('download', { id: 'doc1', bytes: original, pages: await pagesOf(original), content, name: 'Lease.pdf', sealed: false });
      expect((await verifyCopy(out)).status).toBe('none');
      expect(loadIssued()).toEqual([{ filled: await sha256Hex(out), original: await sha256Hex(original), id: 'doc1', name: 'Lease.pdf', at: expect.any(Number) }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
