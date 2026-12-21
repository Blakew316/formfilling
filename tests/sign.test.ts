/**
 * "Send for signature" on the app side: the AES-GCM seal, the link, which blanks go to the partner,
 * checking the partner's entries, laying them onto the owner's copy, and the whole trip from the
 * owner's export to a signed library copy, through the relay running in memory.
 */
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { handleSign, memoryStore } from '../netlify/lib/signServer';
import { planAutofill } from '../src/engine/autofill';
import { detectFields } from '../src/engine/detect';
import { exportPdf } from '../src/engine/exportPdf';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import { appendRecord, recordRows } from '../src/engine/record';
import type { Field, FormWidget, ImageItem, Item, SignatureBlock, TextItem } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { buildSampleContract } from '../src/sample/sampleContract';
import { applyEntries } from '../src/sign/apply';
import { blankLabel, sendCandidates } from '../src/sign/blanks';
import { aadFor, fromBase64Url, newKey, open, seal, SEAL_OVERHEAD, toBase64Url } from '../src/sign/crypto';
import { checkSends, createSend, openLink, sealEntries, sendEntries, signedName, type SendRecord } from '../src/sign/flow';
import { submitEntries } from '../src/sign/api';
import { apiBase, buildLink, isSignRoute, linkBase, parseLink, SITE } from '../src/sign/link';
import { decodePackage, encodePackage, type Entry, type SendBlank } from '../src/sign/package';
import { EntriesError, LIMITS, pngSize, validateEntries } from '../src/sign/validate';
import { crc32 } from '../src/state/backup';
import type { Content } from '../src/state/editor';
import { inkForField, textsForField } from '../src/ui/fill';
import { outputName } from '../src/ui/output';

// Placement measures text with the browser canvas; here it measures with the export font's own metrics.
vi.mock('../src/ui/textMetrics', async () => {
  const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib');
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const textWidth = (text: string, size: number) => [...text].reduce((w, ch) => w + font.widthOfTextAtSize(ch, size), 0);
  return {
    DOC_FONT: 'Helvetica',
    DOC_LINE_HEIGHT: 1.2,
    MIN_FIT_SIZE: 8,
    baselineRatio: () => 0.9,
    textWidth,
    fitFontSize: (text: string, maxWidth: number, preferred: number) => {
      const natural = textWidth(text, preferred);
      return natural <= maxWidth ? preferred : Math.max(8, Math.floor(((preferred * maxWidth) / natural) * 10) / 10);
    },
    overflows: (text: string, width: number) => textWidth(text, 8) > width + 2,
  };
});

const owner: Profile = { ...EMPTY_PROFILE, fullName: 'Avery Stone', company: 'Lakeside Trading LLC', title: 'Managing Member', street: '12 Harbor Road', city: 'Austin', state: 'TX', zip: '78701' };

/** A real PNG of the given size (RGBA, all ink), as a data URL. */
function png(width: number, height: number): string {
  const chunk = (type: string, data: Uint8Array) => {
    const body = new Uint8Array(4 + data.length);
    body.set([...type].map((c) => c.charCodeAt(0)));
    body.set(data, 4);
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(body, 4);
    view.setUint32(8 + data.length, crc32(body));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const rows = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set([18, 51, 143, 255], y * (1 + width * 4) + 1 + x * 4);
  const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array(0))];
  const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) (all.set(p, at), (at += p.length));
  return `data:image/png;base64,${Buffer.from(all).toString('base64')}`;
}

const field = (over: Partial<Field> = {}): Field => ({
  id: 'f1',
  page: 0,
  rect: { x: 100, y: 200, w: 160, h: 14 },
  baseline: 212,
  fontSize: 11,
  kind: 'fullName',
  label: 'Name',
  confidence: 'auto',
  source: 'underscore',
  ...over,
});

const blankOf = (f: Field, extra: Partial<SendBlank> = {}): SendBlank => ({ id: f.id, page: f.page, rect: f.rect, kind: f.kind, label: f.label, field: f, ...extra });

async function read(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  return extractDocument(pdfjs as never, doc as never, bytes);
}

describe('seal', () => {
  it('round-trips with the link key and refuses another key, another direction, another link or a changed byte', async () => {
    const key = newKey();
    const text = new TextEncoder().encode('Reseller Agreement');
    const sealed = await seal(key, text, aadFor('package', 'abc'));
    expect(sealed.length).toBe(text.length + SEAL_OVERHEAD);
    expect(new TextDecoder().decode(await open(key, sealed, aadFor('package', 'abc')))).toBe('Reseller Agreement');
    await expect(open(newKey(), sealed, aadFor('package', 'abc'))).rejects.toThrow();
    await expect(open(key, sealed, aadFor('entries', 'abc'))).rejects.toThrow();
    await expect(open(key, sealed, aadFor('package', 'abd'))).rejects.toThrow();
    const changed = sealed.slice();
    changed[20] ^= 1;
    await expect(open(key, changed, aadFor('package', 'abc'))).rejects.toThrow();
  });

  it('writes 256-bit keys as 43 base64url characters and reads them back', () => {
    const key = newKey();
    const text = toBase64Url(key);
    expect(text).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fromBase64Url(text)).toEqual(key);
    expect(toBase64Url(new Uint8Array([251, 255, 191]))).toBe('-_-_');
  });

  it('packs the document and its blanks and unpacks them', () => {
    const pdf = Uint8Array.from([37, 80, 68, 70, 45, 1, 2, 3]);
    const meta = { v: 1 as const, name: 'Agreement.pdf', sender: { name: 'Avery Stone', company: 'Lakeside' }, blanks: [blankOf(field())], sentAt: 5 };
    const back = decodePackage(encodePackage(meta, pdf));
    expect(back.meta).toEqual(meta);
    expect(back.pdf).toEqual(pdf);
    expect(() => decodePackage(pdf)).toThrow();
  });
});

describe('link', () => {
  const id = 'AbCdEfGhIjKlMnOpQrStUv';
  const key = toBase64Url(newKey());

  it('puts the key in the fragment and reads it back', () => {
    const link = buildLink(SITE, id, key);
    expect(link).toBe(`${SITE}/#/sign/${id}?k=${key}`);
    const url = new URL(link);
    expect(url.pathname).toBe('/');
    expect(url.search).toBe('');
    expect(isSignRoute(url.hash)).toBe(true);
    expect(parseLink(url.hash)).toEqual({ id, key });
  });

  it('reads the key after a second # or its encoded form, and refuses broken links', () => {
    expect(parseLink(`#/sign/${id}#k=${key}`)).toEqual({ id, key });
    expect(parseLink(`#/sign/${id}%23k=${key}`)).toEqual({ id, key });
    expect(parseLink(`#/sign/${id}`)).toBeNull();
    expect(parseLink(`#/sign/${id.slice(1)}?k=${key}`)).toBeNull();
    expect(parseLink(`#/sign/${id}?k=${key.slice(1)}`)).toBeNull();
    expect(isSignRoute('')).toBe(false);
  });

  it('reads links copied with trailing punctuation, encoded by a mail or chat app, or broken across lines', () => {
    const want = { id, key };
    // Pasted with the end of the sentence, or the brackets a mail app puts round a link.
    for (const tail of ['.', ',', ')', ').', '>', '"', "'", ']', '!', ';', ':', '%3E', '%22', '%29', '%20', '%20Thanks'])
      expect(parseLink(`#/sign/${id}?k=${key}${tail}`), tail).toEqual(want);
    // The ? and = percent-encoded inside the fragment, or the whole fragment encoded.
    expect(parseLink(`#/sign/${id}%3Fk%3D${key}`)).toEqual(want);
    expect(parseLink(`#/sign/${id}?k%3D${key}`)).toEqual(want);
    expect(parseLink(`#%2Fsign%2F${id}%3Fk%3D${key}`)).toEqual(want);
    expect(isSignRoute(`#%2Fsign%2F${id}%3Fk%3D${key}`)).toBe(true);
    // A plain-text mail wrapped the link: the break arrives as an encoded space or line feed.
    expect(parseLink(`#/sign/${id}?k=${key.slice(0, 20)}%20${key.slice(20)}`)).toEqual(want);
    expect(parseLink(`#/sign/${id.slice(0, 9)}%0A${id.slice(9)}?k=${key}`)).toEqual(want);
    expect(parseLink(`#/sign/${id}/?k=${key}`)).toEqual(want);
    // Never guesses: an extra key character, a short key, or text run into the key are refused.
    expect(parseLink(`#/sign/${id}?k=${key}A`)).toBeNull();
    expect(parseLink(`#/sign/${id}?k=${key.slice(0, 42)}%20`)).toBeNull();
    expect(parseLink(`#/sign/${id}?k=${key}%E0%A4%A`)).toEqual(want);
    expect(parseLink(`#/sign/${id}x?k=${key}`)).toBeNull();
  });

  it('calls the site from the native app and local servers, and its own origin on the site', () => {
    const at = (href: string) => {
      const u = new URL(href);
      return { origin: u.origin, hostname: u.hostname, port: u.port, protocol: u.protocol };
    };
    expect(apiBase(at('https://formfill-hxd0.netlify.app/'), '')).toBe('');
    expect(apiBase(at('http://127.0.0.1:41739/'), '')).toBe(SITE);
    expect(apiBase(at('http://localhost:5173/'), '')).toBe(SITE);
    expect(apiBase(at('http://localhost:8888/'), '')).toBe('');
    expect(apiBase(at('https://deploy-preview-4--formfill-hxd0.netlify.app/'), '')).toBe('');
    expect(apiBase(at('http://localhost:5173/'), 'http://localhost:9999/')).toBe('http://localhost:9999');
    expect(linkBase(at('http://127.0.0.1:41739/'), '')).toBe(SITE);
    expect(linkBase(at('http://localhost:8888/'), '')).toBe('http://localhost:8888');
  });
});

describe('partner blanks', () => {
  it('picks the other party’s empty blanks and leaves out what the owner filled', async () => {
    const ex = await read(await buildSampleContract());
    const { fields, blocks } = detectFields(ex.texts);
    const plan = planAutofill({ fields, blocks, profile: owner, today: new Date(2026, 11, 19), filled: new Set(), hasSignature: false, hasInitials: false });
    const items = plan.flatMap((a) => (a.type === 'text' ? textsForField(a.field, a.text) : []));
    const { blanks, preset } = sendCandidates({ fields, blocks, widgets: [] }, { items, formValues: {} }, owner);
    expect(blanks.some((b) => items.some((it) => it.fieldId === b.id))).toBe(false);
    const picked = blanks.filter((b) => preset.includes(b.id));
    expect(picked.map((b) => b.kind).sort()).toEqual(['date', 'signature']);
    expect(picked.every((b) => b.page === 1 && b.rect.x < 300)).toBe(true);
    expect(picked.every((b) => b.field.blockId === undefined)).toBe(true);
  });

  it('leaves out blanks under a redaction, offers ones with an empty text box and never picks a skipped one', () => {
    const blocks: SignatureBlock[] = [{ id: 'b1', page: 0, facts: { name: 'Dana Whitfield' } }];
    const fields = [field({ id: 'a', kind: 'signature', blockId: 'b1' }), field({ id: 'b', blockId: 'b1', rect: { x: 50, y: 260, w: 160, h: 14 } }), field({ id: 'c', blockId: 'b1', rect: { x: 50, y: 320, w: 160, h: 14 } })];
    const items: Item[] = [
      { id: 'r', type: 'box', page: 0, x: 40, y: 250, w: 200, h: 30, style: 'redact' } as Item,
      { id: 't', type: 'text', page: 0, x: 50, y: 320, text: ' ', fontSize: 11, fieldId: 'c' } as Item,
    ];
    const { blanks, preset } = sendCandidates({ fields, blocks, widgets: [] }, { items, formValues: {}, skipped: ['a'] }, owner);
    expect(blanks.map((b) => b.id)).toEqual(['a', 'c']);
    expect(preset).toEqual(['c']);
    // The partner's value still lands on the blank that held only an empty box, and not under the redaction.
    const sent = sendCandidates({ fields, blocks, widgets: [] }, { items: [items[1]], formValues: {} }, owner).blanks;
    const applied = applyEntries({ items, formValues: {} }, sent, [
      { blank: 'b', type: 'text', text: 'Hidden' },
      { blank: 'c', type: 'text', text: 'Shown' },
    ]);
    expect(applied.applied).toBe(1);
    expect(applied.skipped).toBe(1);
    expect(applied.content.items.some((it) => it.type === 'text' && it.text === 'Shown')).toBe(true);
    expect(applied.content.items.some((it) => it.type === 'text' && it.text === 'Hidden')).toBe(false);
  });

  it('does not ask the partner to fill a blank that already holds writing or ink', () => {
    const blocks: SignatureBlock[] = [{ id: 'b1', page: 0, facts: { signed: true } }];
    const fields = [
      field({ id: 'a', kind: 'signature', blockId: 'b1', filled: true }),
      field({ id: 'b', blockId: 'b1', rect: { x: 100, y: 260, w: 160, h: 14 } }),
      field({ id: 'c', kind: 'date', blockId: 'b1', rect: { x: 100, y: 320, w: 160, h: 14 }, filled: true }),
    ];
    const { blanks, preset } = sendCandidates({ fields, blocks, widgets: [] }, { items: [], formValues: {} }, owner);
    expect(blanks.map((b) => b.id)).toEqual(['b']);
    expect(preset).toEqual(['b']);
  });

  it('falls back to blocks nobody could place, then to nothing', () => {
    const blocks: SignatureBlock[] = [
      { id: 'b1', page: 0, facts: {} },
      { id: 'b2', page: 0, facts: {} },
    ];
    const fields = [field({ id: 'a', kind: 'signature', blockId: 'b1' }), field({ id: 'b', kind: 'signature', blockId: 'b2', rect: { x: 320, y: 200, w: 160, h: 14 } }), field({ id: 'c' })];
    expect(sendCandidates({ fields, blocks, widgets: [] }, { items: [], formValues: {} }, owner).preset).toEqual(['a', 'b']);
    const loose = sendCandidates({ fields: [field({ id: 'c' })], blocks: [], widgets: [] }, { items: [], formValues: {} }, owner);
    expect(loose.blanks.map((b) => b.id)).toEqual(['c']);
    expect(loose.preset).toEqual([]);
  });

  it('offers the PDF’s own empty text boxes and checkboxes once per field name', () => {
    const w = (over: Partial<FormWidget>): FormWidget => ({ id: 'w1', page: 0, rect: { x: 50, y: 50, w: 120, h: 16 }, name: 'Partner', type: 'text', kind: 'company', label: 'Partner', value: '', ...over });
    const widgets = [w({}), w({ id: 'w2' }), w({ id: 'w3', name: 'Agree', type: 'checkbox', kind: 'unknown', label: 'Agree' }), w({ id: 'w4', name: 'Filled', value: 'x' }), w({ id: 'w5', name: 'Locked', readOnly: true }), w({ id: 'w6', name: 'Typed' })];
    const { blanks } = sendCandidates({ fields: [], blocks: [], widgets }, { items: [], formValues: { Typed: 'done' } }, owner);
    expect(blanks.map((b) => [b.id, b.widget, b.widgetType, b.kind])).toEqual([
      ['w:w1', 'Partner', 'text', 'company'],
      ['w:w3', 'Agree', 'checkbox', 'check'],
    ]);
  });

  it('offers each box of a Yes/No pair, and ticks the one the partner picked', () => {
    const box = (id: string, exportValue: string, x: number): FormWidget => ({ id, page: 0, rect: { x, y: 50, w: 12, h: 12 }, name: 'Married', type: 'checkbox', kind: 'unknown', label: '', value: 'Off', exportValue });
    // A box repeated with the same on-value is the same answer, so it is offered once.
    const widgets = [box('w1', 'Yes', 50), box('w2', 'No', 150), box('w3', 'No', 250)];
    const { blanks } = sendCandidates({ fields: [], blocks: [], widgets }, { items: [], formValues: {} }, owner);
    expect(blanks.map((b) => [b.id, blankLabel(b), b.exportValue])).toEqual([
      ['w:w1', 'Married: Yes', 'Yes'],
      ['w:w2', 'Married: No', 'No'],
    ]);
    expect(applyEntries({ items: [], formValues: {} }, blanks, [{ blank: 'w:w2', type: 'check' }]).content.formValues).toEqual({ Married: 'No' });
    expect(applyEntries({ items: [], formValues: {} }, blanks, [{ blank: 'w:w1', type: 'check' }]).content.formValues).toEqual({ Married: 'Yes' });
    // Answered on the owner's copy already: neither box is offered.
    expect(sendCandidates({ fields: [], blocks: [], widgets }, { items: [], formValues: { Married: 'No' } }, owner).blanks).toEqual([]);
  });

  it('names every blank it offers, also a form box with no caption of its own', () => {
    const widgets: FormWidget[] = [{ id: 'w1', page: 0, rect: { x: 50, y: 50, w: 120, h: 16 }, name: 'topmostSubform[0].Page1[0].TaxId[0]', type: 'text', kind: 'unknown', label: '', value: '' }];
    const loose = field({ id: 'f', kind: 'unknown', label: '', rect: { x: 50, y: 300, w: 160, h: 14 } });
    const { blanks } = sendCandidates({ fields: [loose], blocks: [], widgets }, { items: [], formValues: {} }, owner);
    expect(blanks.map(blankLabel)).toEqual(['Tax Id', 'Blank']);
  });
});

describe('entry checks', () => {
  const name = field({ id: 'name' });
  const sig = field({ id: 'sig', kind: 'signature', label: 'By', rect: { x: 100, y: 300, w: 160, h: 14 }, baseline: 312 });
  const box = field({ id: 'box', kind: 'check', label: '', rect: { x: 60, y: 400, w: 10, h: 10 }, source: 'box' });
  const blanks = [blankOf(name), blankOf(sig), blankOf(box)];
  const opts = { sentAt: 1000, now: 5000 };
  const payload = (entries: unknown[], extra: object = {}) => ({ v: 1, signer: 'Dana Whitfield', submittedAt: 4000, entries, ...extra });

  it('keeps good entries and reads the ink’s shape from the PNG', () => {
    const v = validateEntries(
      payload([
        { blank: 'name', type: 'text', text: '  Dana\nWhitfield ', color: 'blue' },
        { blank: 'sig', type: 'image', role: 'signature', png: png(40, 10), aspect: 99, at: 3000 },
        { blank: 'box', type: 'check' },
      ]),
      blanks,
      opts,
    );
    expect(v.dropped).toEqual([]);
    expect(v.signer).toBe('Dana Whitfield');
    expect(v.submittedAt).toBe(4000);
    expect(v.entries[0]).toEqual({ blank: 'name', type: 'text', text: 'Dana Whitfield', color: 'blue' });
    expect(v.entries[1]).toMatchObject({ type: 'image', aspect: 4, at: 3000 });
    expect(v.entries[2]).toEqual({ blank: 'box', type: 'check' });
  });

  it('drops values for blanks that were not sent, second values and the wrong kind of value', () => {
    const v = validateEntries(
      payload([
        { blank: 'owner-company', type: 'text', text: 'Mine now' },
        { blank: 'name', type: 'text', text: 'Dana' },
        { blank: 'name', type: 'text', text: 'Again' },
        { blank: 'sig', type: 'text', text: 'typed instead of signed' },
        { blank: 'box', type: 'text', text: 'x' },
        { blank: 'name', type: 'image', role: 'signature', png: png(4, 4), aspect: 1, at: 2000 },
        'nonsense',
      ]),
      blanks,
      opts,
    );
    expect(v.entries.map((e) => e.blank)).toEqual(['name']);
    expect(v.dropped).toHaveLength(6);
  });

  it('drops text that is empty or too long, and ink that is not a sane PNG', () => {
    const big = `data:image/png;base64,${Buffer.alloc(LIMITS.image + 10, 1).toString('base64')}`;
    const fake = `data:image/png;base64,${Buffer.from('GIF89a not a png at all, long enough to look').toString('base64')}`;
    const cases: Entry[][] = [
      [{ blank: 'name', type: 'text', text: '   ' }],
      [{ blank: 'name', type: 'text', text: 'x'.repeat(LIMITS.text + 1) }],
      [{ blank: 'sig', type: 'image', role: 'signature', png: big, aspect: 3, at: 2000 }],
      [{ blank: 'sig', type: 'image', role: 'signature', png: fake, aspect: 3, at: 2000 }],
      [{ blank: 'sig', type: 'image', role: 'signature', png: png(4001, 2), aspect: 3, at: 2000 }],
      [{ blank: 'sig', type: 'image', role: 'initials', png: png(10, 5), aspect: 2, at: 2000 }],
      [{ blank: 'sig', type: 'image', role: 'signature', png: 'data:image/svg+xml;base64,PHN2Zz4=', aspect: 3, at: 2000 }],
    ];
    for (const entries of cases) expect(validateEntries(payload(entries), blanks, opts).entries).toEqual([]);
  });

  it('keeps reported times between sending and now, and trims the signer’s name', () => {
    const v = validateEntries(
      payload([{ blank: 'sig', type: 'image', role: 'signature', png: png(20, 10), aspect: 2, at: 99999 }], { submittedAt: 10, signer: `  ${'n'.repeat(300)}\u0007` }),
      blanks,
      opts,
    );
    expect(v.submittedAt).toBe(5000);
    expect((v.entries[0] as { at: number }).at).toBe(5000);
    expect(v.signer).toHaveLength(LIMITS.signer);
  });

  it('strips direction overrides, so a name or amount cannot read differently on screen than in the PDF', () => {
    // U+202E flips what follows: "Dana \u202Enodnol" shows as "Dana london", "$\u202E0001" as "$1000".
    const v = validateEntries(
      payload([{ blank: 'name', type: 'text', text: 'Pay $\u202E0001\u202C now \u2066x\u2069' }], { signer: 'Dana \u202Enodnol\u202C' }),
      blanks,
      opts,
    );
    expect(v.signer).toBe('Dana nodnol');
    expect((v.entries[0] as { text: string }).text).toBe('Pay $0001 now x');
  });

  it('refuses something that is not a set of entries', () => {
    expect(() => validateEntries(null, blanks, opts)).toThrow(EntriesError);
    expect(() => validateEntries({ v: 2, entries: [] }, blanks, opts)).toThrow(EntriesError);
    expect(() => validateEntries({ v: 1, entries: {} }, blanks, opts)).toThrow(EntriesError);
    expect(() => validateEntries(payload(Array.from({ length: 100 }, () => ({ blank: 'name', type: 'check' }))), blanks, opts)).toThrow(EntriesError);
  });

  it('reads the size from a PNG header', () => {
    const bytes = Buffer.from(png(123, 45).split(',')[1], 'base64');
    expect(pngSize(new Uint8Array(bytes))).toEqual({ width: 123, height: 45 });
  });
});

describe('applying entries', () => {
  const name = field({ id: 'name' });
  const sig = field({ id: 'sig', kind: 'signature', label: 'By', rect: { x: 100, y: 300, w: 160, h: 14 }, baseline: 312 });
  const box = field({ id: 'box', kind: 'check', label: '', rect: { x: 60, y: 400, w: 10, h: 10 }, source: 'box' });
  const mine: TextItem = { id: 'mine', type: 'text', page: 0, x: 10, y: 10, fontSize: 11, text: 'Lakeside Trading LLC', fieldId: 'company' };
  const ink = png(40, 10);
  const entries: Entry[] = [
    { blank: 'name', type: 'text', text: 'Dana Whitfield' },
    { blank: 'sig', type: 'image', role: 'signature', png: ink, aspect: 4, at: 3000 },
    { blank: 'box', type: 'check', color: 'blue' },
  ];

  it('lays each value into its blank as the editor would, after the owner’s own items', () => {
    const content: Content = { items: [mine], formValues: { Agree: 'true' } };
    const out = applyEntries(content, [blankOf(name), blankOf(sig), blankOf(box)], entries, { signer: 'Dana Whitfield' });
    expect(out.applied).toBe(3);
    expect(out.content.items[0]).toBe(mine);
    expect(out.content.formValues).toEqual({ Agree: 'true' });
    const [text, image, check] = out.content.items.slice(1) as [TextItem, ImageItem, Item];
    const expected = textsForField(name, 'Dana Whitfield')[0];
    expect({ ...text, id: '' }).toEqual({ ...expected, id: '' });
    const placed = inkForField(sig, { src: ink, aspect: 4 }, 'signature');
    expect(image).toMatchObject({ type: 'image', role: 'signature', src: ink, x: placed.x, y: placed.y, w: placed.w, h: placed.h, placedAt: 3000, signer: 'Dana Whitfield', fieldId: 'sig' });
    expect(check).toMatchObject({ type: 'check', fieldId: 'box', color: '#12338f' });
    // The input is left as it was.
    expect(content.items).toEqual([mine]);
  });

  it('keeps the blanks the owner chose to skip, so the signed copy does not list them again', () => {
    const out = applyEntries({ items: [mine], formValues: {}, skipped: ['other-1', 'other-2'] }, [blankOf(name)], [entries[0]]);
    expect(out.applied).toBe(1);
    expect(out.content.skipped).toEqual(['other-1', 'other-2']);
  });

  it('leaves a blank the owner has filled since as the owner filled it', () => {
    const owners: TextItem = { ...mine, id: 'o2', fieldId: 'name', text: 'Owner wrote this' };
    const out = applyEntries({ items: [owners], formValues: {} }, [blankOf(name)], [entries[0]]);
    expect(out).toMatchObject({ applied: 0, skipped: 1 });
    expect(out.content.items).toEqual([owners]);
  });

  it('fills the PDF’s own fields through form values, and draws them as items for the partner’s preview', () => {
    const textField = field({ id: 'w:1', kind: 'company', source: 'cell' });
    const checkField = field({ id: 'w:2', kind: 'check', source: 'box' });
    const blanks = [blankOf(textField, { widget: 'Partner', widgetType: 'text', comb: true, maxLength: 4 }), blankOf(checkField, { widget: 'Agree', widgetType: 'checkbox' })];
    const values: Entry[] = [
      { blank: 'w:1', type: 'text', text: 'AB-12' },
      { blank: 'w:2', type: 'check' },
    ];
    const out = applyEntries({ items: [], formValues: {} }, blanks, values);
    expect(out.content.formValues).toEqual({ Partner: 'AB12', Agree: 'true' });
    expect(out.content.items).toEqual([]);
    const preview = applyEntries({ items: [], formValues: {} }, blanks, values, { preview: true });
    expect(preview.content.items.map((it) => it.type)).toEqual(['text', 'check']);
    // The partner's preview shows what the field will hold, not more.
    expect((preview.content.items[0] as TextItem).text).toBe('AB12');
    const capped = [blankOf(field({ id: 'w:3', kind: 'zip', source: 'cell' }), { widget: 'Zip', widgetType: 'text', maxLength: 5 })];
    const typed: Entry[] = [{ blank: 'w:3', type: 'text', text: '787011234' }];
    expect(applyEntries({ items: [], formValues: {} }, capped, typed).content.formValues).toEqual({ Zip: '78701' });
    expect((applyEntries({ items: [], formValues: {} }, capped, typed, { preview: true }).content.items[0] as TextItem).text).toBe('78701');
  });

  it('writes a capped form field’s short form, as Auto-fill and Batch do, and never cuts a value off', () => {
    const blanks = [
      blankOf(field({ id: 'w:4', kind: 'state', source: 'cell' }), { widget: 'State', widgetType: 'text', maxLength: 2 }),
      blankOf(field({ id: 'w:5', kind: 'company', source: 'cell', rect: { x: 100, y: 240, w: 160, h: 14 } }), { widget: 'Org', widgetType: 'text', maxLength: 10 }),
    ];
    const typed: Entry[] = [
      { blank: 'w:4', type: 'text', text: 'Texas' },
      { blank: 'w:5', type: 'text', text: 'Northwind Payments LLC' },
    ];
    // "Texas" was cut to "Te". A name has no short form: kept whole, and the saved copy prints it whole.
    expect(applyEntries({ items: [], formValues: {} }, blanks, typed).content.formValues).toEqual({ State: 'TX', Org: 'Northwind Payments LLC' });
    // The partner's preview shows the same.
    const preview = applyEntries({ items: [], formValues: {} }, blanks, typed, { preview: true }).content.items as TextItem[];
    expect(preview.map((it) => it.text)).toEqual(['TX', 'Northwind Payments LLC']);
  });
});

describe('send and sent dialogs', () => {
  // These tests have no DOM, so this checks both use the shared hook (src/ui/useDialogFocus.ts) on their dialog box.
  it.each(['src/sign/SendDialog.tsx', 'src/sign/SentDialog.tsx', 'src/ui/Batch.tsx'])('%s keeps Tab inside it, as the other dialogs do', (file) => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    expect(source).toMatch(/useDialogFocus\((\w+)\)/);
    const ref = /useDialogFocus\((\w+)\)/.exec(source)![1];
    const dialog = /<(?:div|section)[^>]*role="dialog"[^>]*>/.exec(source)![0];
    expect(dialog).toContain(`ref={${ref}}`);
    expect(dialog).toContain('tabIndex={-1}');
  });
});

describe('send for signature, end to end', () => {
  it('goes from the owner’s export to a signed copy in the library, and clears the relay', async () => {
    const store = memoryStore();
    const clock = { now: Date.UTC(2026, 11, 19, 15) };
    const api = { base: SITE, fetch: ((input: RequestInfo | URL, init?: RequestInit) => handleSign(new Request(input, init), { store, now: clock.now })) as typeof fetch };

    // Owner: fill their side, pick the partner's blanks, export as the normal download would, and send.
    const original = await buildSampleContract();
    const ex = await read(original);
    const { fields, blocks } = detectFields(ex.texts);
    const plan = planAutofill({ fields, blocks, profile: owner, today: new Date(2026, 11, 19), filled: new Set(), hasSignature: false, hasInitials: false });
    const content: Content = { items: plan.flatMap((a) => (a.type === 'text' ? textsForField(a.field, a.text) : [])), formValues: {} };
    const { blanks, preset } = sendCandidates({ fields, blocks, widgets: ex.widgets }, content, owner);
    const chosen = blanks.filter((b) => preset.includes(b.id));
    const flattened = await exportPdf({ bytes: original, pages: ex.pages, items: content.items, formValues: {}, baselineRatio: 0.9 });
    const { record, link } = await createSend(
      api,
      { docId: 'doc1', name: 'Services Agreement.pdf', bytes: original, content, pages: 2, pdf: flattened, blanks: chosen, sender: { name: owner.fullName, company: owner.company }, now: clock.now },
      SITE,
    );
    expect(link.startsWith(`${SITE}/#/sign/${record.id}?k=`)).toBe(true);
    // The relay holds nothing readable: not the PDF, not the names.
    const stored = Buffer.concat(await Promise.all(store.keys().map(async (k) => Buffer.from((await store.getBytes(k)) ?? new Uint8Array()))));
    expect(stored.includes(Buffer.from('%PDF'))).toBe(false);
    expect(stored.includes(Buffer.from('Avery Stone'))).toBe(false);

    // Partner: open the link, sign their blanks, submit.
    const { id, key } = parseLink(new URL(link).hash)!;
    clock.now += 60_000;
    const opened = await openLink(api, id, key);
    expect(opened.meta.name).toBe('Services Agreement.pdf');
    expect(opened.meta.sender).toEqual({ name: 'Avery Stone', company: 'Lakeside Trading LLC' });
    expect(opened.pdf).toEqual(flattened);
    const sig = opened.meta.blanks.find((b) => b.kind === 'signature')!;
    const date = opened.meta.blanks.find((b) => b.kind === 'date')!;
    const ink = png(60, 20);
    await sendEntries(api, id, key, {
      v: 1,
      signer: 'Dana Whitfield',
      submittedAt: clock.now,
      entries: [
        { blank: sig.id, type: 'image', role: 'signature', png: ink, aspect: 3, at: clock.now },
        { blank: date.id, type: 'text', text: '12/19/2026' },
        { blank: 'not-sent', type: 'text', text: 'sneaky' },
      ],
    });
    await expect(sendEntries(api, id, key, { v: 1, signer: 'x', submittedAt: clock.now, entries: [] })).rejects.toMatchObject({ status: 409 });

    // Owner: the next check finds it signed and saves a new document from the copy that was sent.
    clock.now += 60_000;
    const saved: { name: string; record: SendRecord; content: Content }[] = [];
    const puts: SendRecord[] = [];
    const changed = await checkSends([record], {
      api,
      now: clock.now,
      saveDoc: async (name, rec, c) => (saved.push({ name, record: rec, content: c }), 'signed-doc'),
      put: async (r) => void puts.push(r),
    });
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ state: 'signed', signedDocId: 'signed-doc', signer: 'Dana Whitfield', dropped: 1 });
    expect(puts).toEqual(changed);
    expect(saved[0].name).toBe('Services Agreement · signed.pdf');
    expect(saved[0].record.bytes).toBe(original);
    const signed = saved[0].content;
    expect(signed.items.slice(0, content.items.length)).toEqual(content.items);
    const added = signed.items.slice(content.items.length);
    expect(added.map((it) => [it.type, it.fieldId])).toEqual([
      ['image', sig.id],
      ['text', date.id],
    ]);
    expect(store.keys().filter((k) => !k.startsWith('r/'))).toEqual([]);

    // The owner can still export it, with the signing record naming the partner.
    const filled = await exportPdf({ bytes: original, pages: ex.pages, items: signed.items, formValues: signed.formValues, baselineRatio: 0.9 });
    const marks = signed.items.flatMap((it) => (it.type === 'image' ? [{ role: it.role, page: it.page + 1, signer: it.signer, placedAt: it.placedAt }] : []));
    const recordInput = { name: 'Services Agreement · signed.pdf', pages: 2, marks, originalSha: 'a'.repeat(64), filledSha: 'b'.repeat(64), filledBytes: filled.length, preparedAt: clock.now };
    expect(recordRows(recordInput).marks[0]).toContain('Dana Whitfield');
    const withRecord = await appendRecord(filled, recordInput);
    expect((await read(withRecord)).pages).toHaveLength(3);
    const reread = await read(filled);
    const words = reread.texts[1].items.map((t) => t.str).join(' ');
    expect(words).toContain('12/19/2026');

    // A later check leaves a finished send alone.
    expect(await checkSends(changed, { api, now: clock.now, saveDoc: async () => 'x', put: async () => undefined })).toEqual([]);
  });

  it('marks a send expired when the relay no longer has it, and keeps it waiting while offline', async () => {
    const store = memoryStore();
    const clock = { now: 1_000_000 };
    const live = { base: SITE, fetch: ((input: RequestInfo | URL, init?: RequestInit) => handleSign(new Request(input, init), { store, now: clock.now })) as typeof fetch };
    const offline = { base: SITE, fetch: (async () => Promise.reject(new TypeError('offline'))) as typeof fetch };
    const input = { docId: 'd', name: 'A.pdf', bytes: new Uint8Array(4), content: { items: [], formValues: {} }, pages: 1, pdf: new Uint8Array(10), blanks: [], sender: { name: '', company: '' }, now: clock.now };
    const { record } = await createSend(live, input, SITE);
    const deps = (api: typeof live) => ({ api, now: clock.now, saveDoc: async () => 'x', put: async () => undefined });
    expect(await checkSends([record], deps(offline))).toEqual([]);
    expect(await checkSends([record], deps(live))).toEqual([]);
    clock.now = record.expiresAt;
    expect(await checkSends([record], deps(live))).toEqual([{ ...record, state: 'expired' }]);
  });

  it('marks a send failed, and clears the relay, when the entries do not open', async () => {
    const store = memoryStore();
    const clock = { now: 1_000_000 };
    const api = { base: SITE, fetch: ((input: RequestInfo | URL, init?: RequestInit) => handleSign(new Request(input, init), { store, now: clock.now })) as typeof fetch };
    const input = { docId: 'd', name: 'A.pdf', bytes: new Uint8Array(4), content: { items: [], formValues: {} }, pages: 1, pdf: new Uint8Array(10), blanks: [], sender: { name: '', company: '' }, now: clock.now };
    const { record } = await createSend(api, input, SITE);
    // Sealed with some other key: the relay cannot tell, the owner's app can.
    await sendEntries(api, record.id, toBase64Url(newKey()), { v: 1, signer: '', submittedAt: clock.now, entries: [] });
    const [failed] = await checkSends([record], { api, now: clock.now, saveDoc: async () => 'x', put: async () => undefined });
    expect(failed.state).toBe('failed');
    expect(store.keys().filter((k) => !k.startsWith('r/'))).toEqual([]);
  });

  it('ends as sent when the answer to a submit that went through is lost and the partner tries again', async () => {
    const store = memoryStore();
    const clock = { now: 1_000_000 };
    let loseNextCommit = true;
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await handleSign(new Request(input, init), { store, now: clock.now });
      // The relay stored the submission; the connection dropped before the answer arrived.
      if (loseNextCommit && init?.method === 'POST' && String(input).endsWith('/entries')) {
        loseNextCommit = false;
        throw new TypeError('network connection was lost');
      }
      return res;
    }) as typeof fetch;
    const api = { base: SITE, fetch: fetchFn };
    const input = { docId: 'd', name: 'A.pdf', bytes: new Uint8Array(4), content: { items: [], formValues: {} }, pages: 1, pdf: new Uint8Array(10), blanks: [], sender: { name: '', company: '' }, now: clock.now };
    const { record } = await createSend(api, input, SITE);
    const payload = { v: 1 as const, signer: 'Dana', submittedAt: clock.now, entries: [] };
    const sealed = await sealEntries(record.id, record.key, payload);
    await expect(submitEntries(api, record.id, sealed)).rejects.toMatchObject({ status: 0 });
    // Trying again with the same sealed bytes: the parts are refused as already signed, the commit is recognised.
    await expect(submitEntries(api, record.id, sealed)).resolves.toBeUndefined();
    // A different submission is still refused.
    await expect(submitEntries(api, record.id, await sealEntries(record.id, record.key, payload))).rejects.toMatchObject({ status: 409 });
    const [signed] = await checkSends([record], { api, now: clock.now, saveDoc: async () => 'doc', put: async () => undefined });
    expect(signed).toMatchObject({ state: 'signed', signer: 'Dana' });
  });

  it('names the signed copy after the original', () => {
    expect(signedName('Reseller Agreement.pdf')).toBe('Reseller Agreement · signed.pdf');
    expect(signedName('Scan')).toBe('Scan · signed');
    // The owner's download of the returned copy carries "signed" once.
    const ink: Item = { id: 'i', type: 'image', page: 0, x: 0, y: 0, w: 10, h: 5, src: 'data:image/png;base64,' } as Item;
    expect(outputName(signedName('Reseller'), { items: [ink], formValues: {} })).toBe('Reseller · signed.pdf');
    expect(outputName(signedName('Reseller'), { items: [], formValues: {} })).toBe('Reseller · signed.pdf');
    expect(outputName('Reseller', { items: [ink], formValues: {} })).toBe('Reseller – signed.pdf');
  });
});
