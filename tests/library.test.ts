/**
 * Rules behind the document library features: profile migration and switching, backup merge
 * rules, the backup file itself, "Fill again", the signing record page and password-protected files.
 */
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument } from '@cantoo/pdf-lib';
import { exportPdf } from '../src/engine/exportPdf';
import { sha256Hex } from '../src/engine/hash';
import { EMPTY_PROFILE, type Profile } from '../src/engine/profile';
import { appendRecord, recordRows, signersOf } from '../src/engine/record';
import { carryOver, copyName } from '../src/engine/reuse';
import type { Field, FormWidget, Item, SignatureBlock } from '../src/engine/types';
import { extractDocument } from '../src/pdf/extract';
import { buildSampleContract } from '../src/sample/sampleContract';
import { buildBackup, crc32, parseBackup, planDocMerge, readZip, writeZip, type DocKey } from '../src/state/backup';
import { isSigned, type SavedDoc } from '../src/state/library';
import { tileStatus } from '../src/ui/Landing';
import {
  activeSaved,
  addProfile,
  mergeProfiles,
  migrateProfiles,
  normalizeStore,
  patchActive,
  profileLabel,
  removeProfile,
  setActive,
  type ProfileStore,
  type SignerProfile,
} from '../src/state/profiles';

const ink = (tag: string) => ({ src: `data:image/png;base64,${tag}`, aspect: 3 });
const avery: Profile = { ...EMPTY_PROFILE, fullName: 'Avery Stone', company: 'Lakeside Trading LLC', email: 'avery@example.com', phone: '512-555-0100' };

function entry(id: string, profile: Partial<Profile>, updatedAt = 1, extra: Partial<SignerProfile> = {}): SignerProfile {
  return { id, profile: { ...EMPTY_PROFILE, ...profile }, signature: null, initials: null, updatedAt, ...extra };
}

describe('profile migration', () => {
  it('turns the single saved profile into the first of many, keeping details and ink', () => {
    const v1 = { profile: { fullName: 'Avery Stone', dateFormat: 'iso' }, signature: ink('sig'), initials: ink('ini') };
    const store = migrateProfiles(null, v1, null, () => 'p1', 50);
    expect(store.activeId).toBe('p1');
    expect(store.profiles).toHaveLength(1);
    expect(store.profiles[0]).toMatchObject({ id: 'p1', updatedAt: 50, signature: ink('sig'), initials: ink('ini') });
    expect(store.profiles[0].profile).toEqual({ ...EMPTY_PROFILE, fullName: 'Avery Stone', dateFormat: 'iso' });
  });

  it('falls back to the legacy key, then to one empty profile', () => {
    expect(migrateProfiles(null, null, { profile: { company: 'Old Co' } }, () => 'p1').profiles[0].profile.company).toBe('Old Co');
    const empty = migrateProfiles(null, null, null, () => 'p1');
    expect(empty.profiles).toEqual([expect.objectContaining({ id: 'p1', signature: null, initials: null })]);
  });

  it('prefers an existing store and ignores the older keys', () => {
    const stored = { activeId: 'b', profiles: [entry('a', { fullName: 'A' }), entry('b', { fullName: 'B' })] };
    const store = migrateProfiles(stored, { profile: { fullName: 'Old' } }, null);
    expect(store.activeId).toBe('b');
    expect(store.profiles.map((p) => p.profile.fullName)).toEqual(['A', 'B']);
  });

  it('repairs damaged stores: repeated ids, bad ink, unknown active id, bad date style', () => {
    const store = normalizeStore({
      activeId: 'missing',
      profiles: [entry('a', { fullName: 'A' }), entry('a', { fullName: 'Dup' }), { id: 'c', profile: { dateFormat: 'weird' }, signature: { src: 'javascript:x', aspect: 2 } }],
    })!;
    expect(store.profiles.map((p) => p.id)).toEqual(['a', 'c']);
    expect(store.activeId).toBe('a');
    expect(store.profiles[1].signature).toBeNull();
    expect(store.profiles[1].profile.dateFormat).toBe('long');
    expect(normalizeStore({ nope: true })).toBeNull();
  });
});

describe('profile switching', () => {
  const base: ProfileStore = { activeId: 'a', profiles: [entry('a', { fullName: 'Avery Stone', company: 'Lakeside' }, 1, { signature: ink('a') })] };

  it('gives the editor the active profile, with ink that names its signer', () => {
    const saved = activeSaved(base);
    expect(saved.profile.fullName).toBe('Avery Stone');
    expect(saved.signature).toEqual({ ...ink('a'), signer: 'Avery Stone' });
    expect(saved.initials).toBeNull();
  });

  it('edits only the active profile and never stores the signer tag', () => {
    const two = addProfile(base, () => 'b', 5);
    expect(two.activeId).toBe('b');
    const edited = patchActive(two, { profile: { ...EMPTY_PROFILE, fullName: 'Pat Rivera' }, signature: { ...ink('b'), signer: 'X' } }, 9);
    expect(edited.profiles[0]).toEqual(base.profiles[0]);
    expect(edited.profiles[1]).toMatchObject({ updatedAt: 9, signature: ink('b') });
    expect(edited.profiles[1].signature).not.toHaveProperty('signer');
    expect(activeSaved(setActive(edited, 'a')).profile.fullName).toBe('Avery Stone');
    expect(setActive(edited, 'nope')).toBe(edited);
  });

  it('remembers the pen colour of each profile, through a reload and from the older single profile', () => {
    const blue = patchActive(base, { inkColor: 'blue' }, 7);
    expect(activeSaved(blue).inkColor).toBe('blue');
    expect(activeSaved(patchActive(blue, { inkColor: undefined })).inkColor).toBeUndefined();
    // A signature repainted after the colour changed keeps the colour.
    expect(activeSaved(patchActive(blue, { signature: ink('blue') })).inkColor).toBe('blue');
    const two = addProfile(blue, () => 'b');
    expect(activeSaved(two).inkColor).toBeUndefined();
    expect(activeSaved(setActive(two, 'a')).inkColor).toBe('blue');
    expect(normalizeStore(JSON.parse(JSON.stringify(blue)))).toEqual(blue);
    expect(normalizeStore({ activeId: 'a', profiles: [{ id: 'a', inkColor: 'red' }] })!.profiles[0]).not.toHaveProperty('inkColor');
    expect(activeSaved(migrateProfiles(null, { profile: { fullName: 'A' }, inkColor: 'blue' }, null)).inkColor).toBe('blue');
  });

  it('labels profiles by name and company, and always keeps one', () => {
    expect(profileLabel(base.profiles[0])).toBe('Avery Stone · Lakeside');
    expect(profileLabel(entry('x', {}))).toBe('New profile');
    const removed = removeProfile(base, 'a', () => 'fresh');
    expect(removed.profiles.map((p) => p.id)).toEqual(['fresh']);
    const two = addProfile(base, () => 'b');
    expect(removeProfile(two, 'b')).toEqual({ activeId: 'a', profiles: base.profiles });
  });
});

describe('profile merge on restore', () => {
  it('keeps the newer copy of the same profile and skips the older one', () => {
    const local: ProfileStore = { activeId: 'a', profiles: [entry('a', { fullName: 'Avery' }, 10)] };
    const newer = mergeProfiles(local, { activeId: 'a', profiles: [entry('a', { fullName: 'Avery Stone' }, 20)] });
    expect(newer.updated).toBe(1);
    expect(newer.store.profiles[0].profile.fullName).toBe('Avery Stone');
    const older = mergeProfiles(local, { activeId: 'a', profiles: [entry('a', { fullName: 'Old' }, 5)] });
    expect(older.updated).toBe(0);
    expect(older.store.profiles[0].profile.fullName).toBe('Avery');
  });

  it('brings back a pen colour changed after the details, as restoring the newer copy should', () => {
    const local: ProfileStore = { activeId: 'a', profiles: [entry('a', { fullName: 'Avery' }, 10)] };
    const merged = mergeProfiles(local, { activeId: 'a', profiles: [entry('a', { fullName: 'Avery' }, 20, { inkColor: 'blue' })] });
    expect(merged.updated).toBe(1);
    expect(merged.store.profiles[0].inkColor).toBe('blue');
  });

  it('does not duplicate an identical profile saved under another id, and adds different ones', () => {
    const local: ProfileStore = { activeId: 'a', profiles: [entry('a', { fullName: 'Avery' }, 1, { signature: ink('s') })] };
    const merged = mergeProfiles(local, {
      activeId: 'x',
      profiles: [entry('x', { fullName: 'Avery' }, 99, { signature: ink('s') }), entry('y', { fullName: 'Pat' }, 1), entry('z', {}, 1)],
    });
    expect(merged.added).toBe(1);
    expect(merged.store.profiles.map((p) => p.id)).toEqual(['a', 'y']);
    expect(merged.store.activeId).toBe('a');
  });

  it('replaces a fresh browser’s empty profile and takes the backup’s active one', () => {
    const fresh: ProfileStore = { activeId: 'e', profiles: [entry('e', {})] };
    const merged = mergeProfiles(fresh, { activeId: 'y', profiles: [entry('x', { fullName: 'Avery' }), entry('y', { fullName: 'Pat' })] });
    expect(merged.store.profiles.map((p) => p.id)).toEqual(['x', 'y']);
    expect(merged.store.activeId).toBe('y');
    expect(mergeProfiles(fresh, { activeId: 'e2', profiles: [entry('e2', {})] }).store).toEqual(fresh);
  });
});

describe('document merge on restore', () => {
  const key = (id: string, updatedAt: number, more: Partial<DocKey> = {}): DocKey => ({ id, name: `${id}.pdf`, updatedAt, ...more });

  it('replaces only with a more recent copy of the same document', () => {
    const plan = planDocMerge([key('a', 10), key('b', 10)], [key('a', 20), key('b', 5), key('c', 1)]);
    expect(Object.fromEntries(plan)).toEqual({ a: 'replace', b: 'skip', c: 'add' });
  });

  it('skips the same file with the same fill-ins saved under another id, but adds a differently filled one', () => {
    const local = [key('a', 1, { name: 'Deal.pdf', sha: 'h1', contentKey: '{}' })];
    const twin = key('x', 9, { name: 'Deal.pdf', sha: 'h1', contentKey: '{}' });
    const other = key('y', 9, { name: 'Deal.pdf', sha: 'h1', contentKey: '{"items":[1]}' });
    const renamed = key('z', 9, { name: 'Deal (2).pdf', sha: 'h1', contentKey: '{}' });
    expect(Object.fromEntries(planDocMerge(local, [twin, other, renamed]))).toEqual({ x: 'skip', y: 'add', z: 'add' });
  });

  it('restoring the same backup twice adds nothing the second time', () => {
    const incoming = [key('a', 3), key('b', 4)];
    const first = planDocMerge([], incoming);
    expect([...first.values()]).toEqual(['add', 'add']);
    expect([...planDocMerge(incoming, incoming).values()]).toEqual(['skip', 'skip']);
  });

  it('counts a document listed twice in a backup once, newest first', () => {
    const plan = planDocMerge([key('a', 5)], [key('a', 4), key('a', 8)]);
    expect(plan.size).toBe(1);
    expect(plan.get('a')).toBe('replace');
  });
});

describe('backup file', () => {
  it('round-trips files through a zip, including non-ASCII names', async () => {
    const files = [
      { name: 'suitup-backup.json', data: new TextEncoder().encode('{"a":1}') },
      { name: 'documents/Accord résumé 山田.pdf', data: new Uint8Array([37, 80, 68, 70, 1, 2, 3]) },
    ];
    const blob = writeZip(files);
    const back = await readZip(new Uint8Array(await blob.arrayBuffer()));
    expect(back.map((f) => f.name)).toEqual(files.map((f) => f.name));
    expect([...back[1].data]).toEqual([...files[1].data]);
  });

  it('reads deflated entries, as a re-zipped backup has, and rejects damage', async () => {
    const data = new TextEncoder().encode('hello hello hello hello');
    const deflated = deflateRawSync(data);
    const stored = new Uint8Array(await writeZip([{ name: 'a.txt', data }]).arrayBuffer());
    // Swap the stored payload for a deflated one and fix the sizes and method in both headers.
    const name = 'a.txt';
    const local = new Uint8Array(30 + name.length + deflated.length);
    local.set(stored.subarray(0, 30 + name.length));
    local.set(deflated, 30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, deflated.length, true);
    const central = stored.slice(30 + name.length + data.length);
    const cv = new DataView(central.buffer);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, deflated.length, true);
    cv.setUint32(46 + name.length + 16, local.length, true); // end record: central directory offset
    const zip = new Uint8Array(local.length + central.length);
    zip.set(local);
    zip.set(central, local.length);
    const [entry] = await readZip(zip);
    expect(new TextDecoder().decode(entry.data)).toBe('hello hello hello hello');
    expect(crc32(entry.data)).toBe(cv.getUint32(16, true));

    const damaged = stored.slice();
    damaged[30 + name.length] ^= 0xff;
    await expect(readZip(damaged)).rejects.toThrow('damaged');
    await expect(readZip(new Uint8Array(100))).rejects.toThrow('Not a backup');
  });

  it('carries documents, fill-ins and profiles across, and skips entries that are not PDFs', async () => {
    const pdf = await buildSampleContract();
    const doc: SavedDoc = {
      id: 'doc-1',
      name: 'Reseller/Agreement: v2.pdf',
      pages: 2,
      createdAt: 1,
      updatedAt: 2,
      filled: 1,
      signed: true,
      thumb: 'data:image/jpeg;base64,xx',
      locked: true,
      bytes: pdf,
      content: { items: [{ id: 's', type: 'image', page: 1, x: 1, y: 2, w: 30, h: 10, src: ink('s').src, role: 'signature', placedAt: 123, signer: 'Avery Stone' }], formValues: { a: 'b' } },
    };
    const junk: SavedDoc = { ...doc, id: 'doc-2', name: 'Not a pdf.pdf', bytes: new TextEncoder().encode('hello') };
    const profiles: ProfileStore = { activeId: 'p', profiles: [entry('p', { fullName: 'Avery Stone' }, 1, { signature: ink('s') })] };
    const blob = buildBackup([doc, junk], profiles, new Date(2026, 11, 18));
    const back = await parseBackup(new Uint8Array(await blob.arrayBuffer()));
    expect(back.exportedAt).toBe(new Date(2026, 11, 18).getTime());
    expect(back.docs).toHaveLength(1);
    const { bytes, ...meta } = back.docs[0];
    const { bytes: original, ...expected } = doc;
    expect(meta).toEqual(expected);
    expect(bytes.byteOffset).toBe(0);
    expect(bytes.buffer.byteLength).toBe(original.length);
    expect(await sha256Hex(bytes)).toBe(await sha256Hex(original));
    expect(back.profiles).toEqual(profiles);
    const names = (await readZip(new Uint8Array(await blob.arrayBuffer()))).map((e) => e.name);
    expect(names[1]).toBe('documents/Reseller_Agreement_ v2 doc-1.pdf');
  });

  it('keeps the count of blanks left, and drops one that is not a count', async () => {
    const pdf = await buildSampleContract();
    const doc = (id: string, left: unknown) => ({ id, name: `${id}.pdf`, pages: 1, createdAt: 1, updatedAt: 2, filled: 1, signed: false, left, bytes: pdf, content: { items: [], formValues: {} } }) as unknown as SavedDoc;
    const store: ProfileStore = { activeId: 'p', profiles: [entry('p', {})] };
    const blob = buildBackup([doc('a', 12), doc('b', 0), doc('c', 'lots'), doc('d', -3), doc('e', undefined)], store);
    const back = await parseBackup(new Uint8Array(await blob.arrayBuffer()));
    expect(back.docs.map((d) => d.left)).toEqual([12, 0, undefined, undefined, undefined]);
    expect(back.docs.filter((d) => 'left' in d).map((d) => d.id)).toEqual(['a', 'b']);
  });

  it('keeps whether the PDF arrived signed, and drops anything but true or false', async () => {
    const pdf = await buildSampleContract();
    const doc = (id: string, sealed: unknown) => ({ id, name: `${id}.pdf`, pages: 1, createdAt: 1, updatedAt: 2, filled: 0, signed: false, sealed, bytes: pdf, content: { items: [], formValues: {} } }) as unknown as SavedDoc;
    const store: ProfileStore = { activeId: 'p', profiles: [entry('p', {})] };
    const blob = buildBackup([doc('a', true), doc('b', false), doc('c', 'yes'), doc('d', undefined)], store);
    const back = await parseBackup(new Uint8Array(await blob.arrayBuffer()));
    expect(back.docs.map((d) => d.sealed)).toEqual([true, false, undefined, undefined]);
    expect(back.docs.filter((d) => 'sealed' in d).map((d) => d.id)).toEqual(['a', 'b']);
  });

  it('reads a backup a Mac unzipped and zipped again: one folder around it, __MACOSX and .DS_Store', async () => {
    const doc: SavedDoc = {
      id: 'doc-1',
      name: 'Lease.pdf',
      pages: 1,
      createdAt: 1,
      updatedAt: 2,
      filled: 1,
      signed: false,
      bytes: await buildSampleContract(),
      content: { items: [], formValues: { a: 'b' } },
    };
    const profiles: ProfileStore = { activeId: 'p', profiles: [entry('p', { fullName: 'Avery Stone' })] };
    const zip = new Uint8Array(await buildBackup([doc], profiles, new Date(2026, 11, 18)).arrayBuffer());
    const original = await parseBackup(zip);
    const entries = await readZip(zip);
    const folder = 'suitup-backup-2026-12-18';
    const apple = new Uint8Array([0, 5, 22, 7, 0, 2, 0, 0]);
    const rezipped = writeZip([
      { name: `${folder}/`, data: new Uint8Array() },
      ...entries.map((e) => ({ name: `${folder}/${e.name}`, data: e.data })),
      { name: `${folder}/.DS_Store`, data: new Uint8Array([0, 0, 0, 1, 66, 117, 100, 49]) },
      { name: `${folder}/documents/.DS_Store`, data: new Uint8Array([0, 0, 0, 1]) },
      { name: '__MACOSX/', data: new Uint8Array() },
      ...entries.map((e) => ({ name: `__MACOSX/${folder}/${e.name.replace(/[^/]+$/, (base) => `._${base}`)}`, data: apple })),
    ]);
    const back = await parseBackup(new Uint8Array(await rezipped.arrayBuffer()));
    expect(back).toEqual(original);
    expect(back.docs).toHaveLength(1);
    // Two folders, or a manifest buried deeper, is not a backup this app wrote.
    const two = writeZip([...entries.map((e) => ({ name: `a/${e.name}`, data: e.data })), { name: 'b/notes.txt', data: new Uint8Array([1]) }]);
    await expect(parseBackup(new Uint8Array(await two.arrayBuffer()))).rejects.toThrow('Not a Suit Up backup');
  });

  it('refuses files that are not Suit Up backups', async () => {
    const other = writeZip([{ name: 'readme.txt', data: new Uint8Array([1]) }]);
    await expect(parseBackup(new Uint8Array(await other.arrayBuffer()))).rejects.toThrow('Not a Suit Up backup');
    const newer = writeZip([{ name: 'suitup-backup.json', data: new TextEncoder().encode('{"format":"suitup-backup","version":2}') }]);
    await expect(parseBackup(new Uint8Array(await newer.arrayBuffer()))).rejects.toThrow('newer version');
  });
});

describe('library tile status', () => {
  const tile = (filled: number, signed: boolean, left?: number) => tileStatus({ filled, signed, left });

  it('counts the blanks still empty, signed or not, until there are none', () => {
    // Reseller with a signature and 46 blanks still empty: not "Signed".
    expect(tile(5, true, 46)).toEqual({ kind: 'filled', label: '46 left' });
    expect(tile(3, false, 12)).toEqual({ kind: 'filled', label: '12 left' });
    expect(tile(0, false, 34)).toEqual({ kind: 'new', label: '34 left' });
    expect(isSigned({ signed: true, left: 46 })).toBe(false);
  });

  it('says Signed only once nothing is left and a signature is placed', () => {
    expect(tile(40, true, 0)).toEqual({ kind: 'signed', label: 'Signed' });
    expect(isSigned({ signed: true, left: 0 })).toBe(true);
    expect(tile(40, false, 0)).toEqual({ kind: 'filled', label: 'Filled' });
    expect(isSigned({ signed: false, left: 0 })).toBe(false);
  });

  it('keeps the earlier wording for a document not counted yet', () => {
    expect(tile(0, false)).toEqual({ kind: 'new', label: 'Not started' });
    expect(tile(4, false)).toEqual({ kind: 'filled', label: 'In progress' });
    expect(tile(4, true)).toEqual({ kind: 'signed', label: 'Signed' });
  });

  it('says Signed for a PDF that arrived signed (a sealed DocuSign copy), counted or not, until blanks are left', () => {
    // A1 and G-1: finished, sealed, nothing placed and no blanks.
    expect(tileStatus({ filled: 0, signed: false, sealed: true, left: 0 })).toEqual({ kind: 'signed', label: 'Signed' });
    expect(tileStatus({ filled: 0, signed: false, sealed: true })).toEqual({ kind: 'signed', label: 'Signed' });
    expect(isSigned({ signed: false, sealed: true, left: 0 })).toBe(true);
    expect(isSigned({ signed: false, sealed: true })).toBe(true);
    // Sealed by one party, with the person's own blanks still empty: not signed yet.
    expect(tileStatus({ filled: 0, signed: false, sealed: true, left: 3 })).toEqual({ kind: 'new', label: '3 left' });
    expect(isSigned({ signed: false, sealed: true, left: 3 })).toBe(false);
    expect(isSigned({ signed: false, sealed: false, left: 0 })).toBe(false);
  });

  it('says Signed for a signed form whose other fields stay empty, but not for a signature alone on a blank one', () => {
    // A finished W-9: name, box, address, city and number in, signed; an individual leaves the form's other fields empty.
    expect(tileStatus({ filled: 7, signed: true, left: 0, widgets: 20, widgetsLeft: 15 })).toEqual({ kind: 'signed', label: 'Signed' });
    expect(isSigned({ signed: true, left: 0, widgets: 20, widgetsLeft: 15 })).toBe(true);
    // Only a signature, on a W-9 none of whose fields holds anything.
    expect(isSigned({ signed: true, left: 0, widgets: 20, widgetsLeft: 20 })).toBe(false);
    expect(tileStatus({ filled: 1, signed: true, left: 0, widgets: 20, widgetsLeft: 20 }).kind).toBe('filled');
    // Counted before the total was kept, or a PDF with no fields of its own: as before.
    expect(tileStatus({ filled: 3, signed: true, left: 0, widgetsLeft: 4 })).toEqual({ kind: 'signed', label: 'Signed' });
    expect(tileStatus({ filled: 3, signed: true, left: 0, widgets: 0, widgetsLeft: 0 })).toEqual({ kind: 'signed', label: 'Signed' });
  });

  it('says Filled once none of the person’s blanks is left, whatever fields of its own the PDF leaves empty', () => {
    // A credit application with three of its 25 fields filled: Filled, as before its fields were counted.
    expect(tileStatus({ filled: 3, signed: false, left: 0, widgets: 25, widgetsLeft: 22 })).toEqual({ kind: 'filled', label: 'Filled' });
    expect(tileStatus({ filled: 3, signed: false, left: 0, widgetsLeft: 0 })).toEqual({ kind: 'filled', label: 'Filled' });
    // A blank W-9: Reader-extended, not signed, nothing done.
    expect(tileStatus({ filled: 0, signed: false, sealed: false, left: 0, widgets: 12, widgetsLeft: 12 })).toEqual({ kind: 'new', label: 'Not started' });
  });

  it('does not call a PDF that arrived signed Signed while fields of its own are empty', () => {
    expect(tileStatus({ filled: 0, signed: false, sealed: true, left: 0, widgets: 3, widgetsLeft: 2 })).toEqual({ kind: 'new', label: 'Not started' });
    expect(isSigned({ signed: false, sealed: true, widgetsLeft: 2 })).toBe(false);
    expect(isSigned({ signed: false, sealed: true, widgets: 3, widgetsLeft: 0 })).toBe(true);
    // Signed here too, with some of its fields filled: the signature placed here decides.
    expect(isSigned({ signed: true, sealed: true, left: 0, widgets: 3, widgetsLeft: 2 })).toBe(true);
  });
});

describe('fill again', () => {
  const field = (id: string, kind: Field['kind'], extra: Partial<Field> = {}): Field => ({
    id,
    page: 0,
    rect: { x: 100, y: 100, w: 150, h: 12 },
    baseline: 112,
    fontSize: 11,
    kind,
    label: '',
    confidence: 'auto',
    source: 'underscore',
    ...extra,
  });
  const blocks: SignatureBlock[] = [
    { id: 'theirs', page: 0, facts: { name: 'Dana Whitfield' } },
    { id: 'mine', page: 0, facts: {} },
  ];
  const fields: Field[] = [
    field('company', 'company'),
    field('addr', 'address'),
    field('date', 'date'),
    field('sig', 'signature', { blockId: 'mine' }),
    field('myTitle', 'title', { blockId: 'mine' }),
    field('theirCompany', 'company', { blockId: 'theirs' }),
    field('phone', 'phone', { slots: [{ x: 60, w: 30 }, { x: 96, w: 60, open: true }], marks: '()' }),
    field('notes', 'unknown'),
  ];
  const text = (id: string, value: string, fieldId?: string, extra: Partial<Item> = {}): Item => ({ id, type: 'text', page: 0, x: 100, y: 100, fontSize: 11, text: value, fieldId, ...extra }) as Item;
  const content = {
    items: [
      text('1', 'Lakeside Trading LLC', 'company'),
      text('2', '12 Harbor Road, Austin, TX 78701', 'addr'),
      text('3', 'November 25, 2026', 'date'),
      { id: '4', type: 'image', page: 0, x: 1, y: 1, w: 30, h: 10, src: 'data:image/png;base64,a', role: 'signature', fieldId: 'sig' } as Item,
      text('5', 'Managing Member', 'myTitle'),
      text('6', 'Northwind Supply Co.', 'theirCompany'),
      text('7', '512', undefined, { x: 70, y: 100 }),
      text('8', '555-0100', 'phone'),
      text('9', 'Net 30 terms', 'notes'),
      text('10', 'Avery Stone'),
      text('11', 'Pat Rivera'),
      { id: '12', type: 'check', page: 0, x: 1, y: 1, size: 10 } as Item,
      text('13', '777', undefined, { x: 300, y: 400 }),
    ],
    formValues: { 'Full Name': 'Avery Stone', 'Merchant Company': 'Other Co', Notes: 'x', 'Signer Email': 'AVERY@example.com ' },
  };
  const widgets: FormWidget[] = [
    { id: 'w1', page: 0, rect: { x: 0, y: 0, w: 1, h: 1 }, name: 'Full Name', type: 'text', kind: 'fullName', label: '', value: '' },
    { id: 'w2', page: 0, rect: { x: 0, y: 0, w: 1, h: 1 }, name: 'Merchant Company', type: 'text', kind: 'company', label: '', value: '' },
    { id: 'w3', page: 0, rect: { x: 0, y: 0, w: 1, h: 1 }, name: 'Notes', type: 'text', kind: 'unknown', label: '', value: '' },
    { id: 'w4', page: 0, rect: { x: 0, y: 0, w: 1, h: 1 }, name: 'Signer Email', type: 'text', kind: 'email', label: '', value: '' },
  ];

  it('keeps only the signer’s own details', () => {
    const kept = carryOver(content, fields, blocks, widgets, avery);
    expect(kept.items.map((it) => it.id)).toEqual(['1', '2', '5', '7', '8', '10']);
    expect(kept.formValues).toEqual({ 'Full Name': 'Avery Stone', 'Signer Email': 'AVERY@example.com ' });
  });

  it('keeps nothing from a block that belongs to someone else, even with the signer’s name in it', () => {
    const kept = carryOver({ items: [text('a', 'Avery Stone', 'theirCompany')], formValues: {} }, fields, blocks, [], avery);
    expect(kept.items).toEqual([]);
  });

  it('names copies without clashing', () => {
    expect(copyName('Agreement.pdf', ['Agreement.pdf'])).toBe('Agreement (2).pdf');
    expect(copyName('Agreement (2).pdf', ['Agreement.pdf', 'agreement (2).PDF', 'Agreement (3).pdf'])).toBe('Agreement (4).pdf');
    expect(copyName('Notes', [])).toBe('Notes (2)');
  });
});

async function read(bytes: Uint8Array, password?: string) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), password }).promise;
  return { doc, ex: await extractDocument(pdfjs as never, doc as never, bytes) };
}

describe('signing record', () => {
  const marks = [
    { role: 'initials' as const, page: 2, signer: 'Avery Stone', placedAt: Date.UTC(2026, 11, 18, 15, 4, 5) },
    { role: 'signature' as const, page: 1 },
    { role: 'signature' as const, page: 2, signer: 'avery stone', placedAt: Date.UTC(2026, 11, 18, 15, 0, 0) },
  ];

  it('lists signers once and says when a time was not recorded', () => {
    expect(signersOf(marks)).toEqual(['Avery Stone']);
    const rows = recordRows({ name: 'Deal.pdf', pages: 2, marks, originalSha: 'a'.repeat(64), filledSha: 'b'.repeat(64), filledBytes: 12345, preparedAt: Date.UTC(2026, 11, 18) });
    expect(rows.facts.find(([k]) => k === 'Signers')![1]).toBe('Avery Stone');
    expect(rows.marks.map((m) => m.slice(0, 3))).toEqual([
      ['Signature', '1', 'Not recorded'],
      ['Signature', '2', 'avery stone'],
      ['Initials', '2', 'Avery Stone'],
    ]);
    expect(rows.marks[0][3]).toBe('Not recorded');
    expect(rows.marks[1][3]).toMatch(/Dec 18, 2026/);
    expect(rows.hashes[1].note).toContain('Bytes 1–12,345 of this file');
    expect(recordRows({ name: 'x', pages: 1, marks: [], originalSha: '', filledSha: '', filledBytes: 1, encrypted: true, preparedAt: 0 }).hashes[1].note).toContain('before the file was password-protected');
  });

  it('appends a page after the filled document without changing a byte of it', async () => {
    const filled = await buildSampleContract();
    const filledSha = await sha256Hex(filled);
    const out = await appendRecord(filled, { name: 'Sample Services Agreement.pdf', pages: 0, marks, originalSha: 'c'.repeat(64), filledSha, filledBytes: filled.length, preparedAt: Date.now() });
    expect(await sha256Hex(out.subarray(0, filled.length))).toBe(filledSha);
    const { doc, ex } = await read(out);
    expect(doc.numPages).toBe(3);
    const words = ex.texts[2].items.map((it) => it.str).join(' ');
    expect(words).toContain('SIGNING RECORD');
    expect(words).toContain('Sample Services Agreement.pdf');
    expect(words).toContain('2, followed by this record');
    expect(words).toContain(filledSha);
    expect(words).toContain('Not recorded');
  });

  it('continues onto more pages when there are many marks', async () => {
    const filled = await buildSampleContract();
    const many = Array.from({ length: 70 }, (_, i) => ({ role: 'initials' as const, page: 1 + (i % 2), signer: 'Avery Stone', placedAt: Date.now() }));
    const out = await appendRecord(filled, { name: 'x.pdf', pages: 0, marks: many, originalSha: 'c'.repeat(64), filledSha: 'd'.repeat(64), filledBytes: filled.length, preparedAt: Date.now() });
    const { doc, ex } = await read(out);
    expect(doc.numPages).toBeGreaterThanOrEqual(4);
    const all = ex.texts.slice(2).flatMap((t) => t.items.map((it) => it.str)).join(' ');
    expect(all).toContain('Signing record (continued)');
    expect(all).toContain('d'.repeat(64));
  });
});

describe('password-protected PDFs', () => {
  it('fills a protected file with its password and writes an unencrypted copy', async () => {
    const source = await PDFDocument.load(await buildSampleContract());
    source.encrypt({ userPassword: 'open sesame', ownerPassword: 'owner' });
    const locked = await source.save();
    await expect(pdfjs.getDocument({ data: locked.slice() }).promise).rejects.toMatchObject({ name: 'PasswordException' });
    const { ex } = await read(locked, 'open sesame');
    const items: Item[] = [{ id: 't', type: 'text', page: 0, x: 120, y: 300, fontSize: 11, text: 'Avery Stone' }];
    await expect(exportPdf({ bytes: locked, pages: ex.pages, items, formValues: {}, baselineRatio: 0.9 })).rejects.toThrow('Password-protected');
    const out = await exportPdf({ bytes: locked, pages: ex.pages, items, formValues: {}, baselineRatio: 0.9, password: 'open sesame' });
    const plain = await read(out);
    expect(plain.ex.texts[0].items.some((it) => it.str === 'Avery Stone')).toBe(true);
    // pdf-lib must be able to open its own output again: the signing record and re-protection both do.
    expect(Buffer.from(out).includes('/Encrypt')).toBe(false);
    const recorded = await appendRecord(out, { name: 'c.pdf', pages: ex.pages.length, marks: [], originalSha: 'a'.repeat(64), filledSha: 'b'.repeat(64), filledBytes: out.length, preparedAt: 0 });
    expect((await read(recorded)).ex.pages.length).toBe(ex.pages.length + 1);
  });

  it('saves a file that opens without a password but restricts editing', async () => {
    const source = await PDFDocument.load(await buildSampleContract());
    source.encrypt({ ownerPassword: 'owner', permissions: { modifying: false } });
    const restricted = await source.save();
    const { ex } = await read(restricted);
    const out = await exportPdf({ bytes: restricted, pages: ex.pages, items: [], formValues: {}, baselineRatio: 0.9, password: '' });
    expect((await (await read(out)).doc.getMetadata()).info).toMatchObject({ EncryptFilterName: null });
  });

  it.each(['RC4-40', 'RC4-128', 'AES-128', 'AES-256'] as const)('saves an owner-password-only %s file when no password is passed', async (algorithm) => {
    const source = await PDFDocument.load(await buildSampleContract());
    source.encrypt({ userPassword: '', ownerPassword: 'owner', algorithm, allowWeakCryptography: true, permissions: { modifying: false } });
    const restricted = await source.save();
    const { ex } = await read(restricted);
    const items: Item[] = [{ id: 't', type: 'text', page: 0, x: 120, y: 300, fontSize: 11, text: 'Avery Stone' }];
    const out = await exportPdf({ bytes: restricted, pages: ex.pages, items, formValues: {}, baselineRatio: 0.9 });
    const plain = await read(out);
    expect((await plain.doc.getMetadata()).info).toMatchObject({ EncryptFilterName: null });
    expect(plain.ex.texts[0].items.some((it) => it.str === 'Avery Stone')).toBe(true);
    await expect(PDFDocument.load(out)).resolves.toBeInstanceOf(PDFDocument);
  });
});
