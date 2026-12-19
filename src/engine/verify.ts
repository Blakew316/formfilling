/**
 * Checks a copy against its own signing record (src/engine/record.ts).
 *
 * The record says "the first N bytes of this file hash to F". Verifying re-hashes those bytes and
 * then makes sure nothing after them changes what the document shows:
 *  - after byte N there is exactly one incremental update (the record's), ending the file;
 *  - in that update, the only objects of the filled document that are written again are the
 *    catalog (which gains the record's key, nothing else) and page-tree nodes (which gain the
 *    record's pages at the end, nothing else). Every other object reads exactly as it did.
 *
 * The record's numbers come from its data dictionary, not from its page text. Records made before
 * the dictionary existed are read from the record page's own drawing commands instead, which this
 * app wrote, so no text recognition or layout guessing is involved.
 *
 * What this proves is limited, and the wording in the UI says so: the record vouches for itself.
 * Someone who edits the document can write a fresh record with fresh fingerprints, and that copy
 * passes. Comparing the re-hashed bytes with copies made on this device (src/state/issued.ts) is
 * the check that rules this out.
 */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFString, decodePDFRawStream, type PDFObject } from '@cantoo/pdf-lib';
import { sha256Hex } from './hash';
import { RECORD_KEY } from './record';

export interface RecordFacts {
  /** Document name as the record gives it. */
  name: string;
  /** When the last signature or initials was placed (ISO 8601), when the record says. */
  signed?: string;
  /** When the copy was made: ISO 8601 for current records, the printed text for older ones. */
  prepared?: string;
  originalSha: string;
  filledSha: string;
  /** N: the record covers the file's first N bytes. */
  length: number;
  signers: string[];
  /** Read from the page of a record made before the data dictionary existed. */
  legacy: boolean;
}

export type Verdict =
  /** `sha` is the re-computed fingerprint of the first N bytes; it equals the record's. */
  | { status: 'unchanged'; record: RecordFacts; sha: string }
  /**
   * `why`: 'bytes' when the first N bytes no longer hash to the record's fingerprint, 'after' when
   * something was appended after the record, 'inside' when the record's own update changes the document.
   */
  | { status: 'changed'; record: RecordFacts; sha?: string; why: 'bytes' | 'after' | 'inside' }
  /** `sha` is the whole file's fingerprint. */
  | { status: 'none'; sha: string }
  /** Password-protected: the record's byte range does not survive encryption, so it cannot be checked. */
  | { status: 'locked' }
  | { status: 'unreadable' };

const latin1 = new TextDecoder('latin1');
const HEX64 = /^[0-9a-f]{64}$/;
const TYPE = PDFName.of('Type');
const PAGES = PDFName.of('Pages');
const KIDS = PDFName.of('Kids');
const COUNT = PDFName.of('Count');
const RECORD = PDFName.of(RECORD_KEY);

function text(value: PDFObject | undefined): string | undefined {
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : undefined;
}

function serialize(obj: PDFObject): Uint8Array {
  const out = new Uint8Array(obj.sizeInBytes());
  obj.copyBytesInto(out, 0);
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function same(a: PDFObject | undefined, b: PDFObject | undefined): boolean {
  if (!a || !b) return a === b;
  return sameBytes(serialize(a), serialize(b));
}

/** The record's data dictionary, when the file has one. */
function readDictionary(doc: PDFDocument): RecordFacts | null {
  const dict = doc.catalog.lookupMaybe(RECORD, PDFDict);
  if (!dict) return null;
  const original = text(dict.get(PDFName.of('Original')));
  const filled = text(dict.get(PDFName.of('Filled')));
  const length = dict.lookupMaybe(PDFName.of('Length'), PDFNumber)?.asNumber();
  if (!original || !filled || !HEX64.test(original) || !HEX64.test(filled) || !length || !Number.isInteger(length)) return null;
  const signers = dict.lookupMaybe(PDFName.of('Signers'), PDFArray);
  return {
    name: text(dict.get(PDFName.of('Name'))) ?? '',
    signed: text(dict.get(PDFName.of('Signed'))),
    prepared: text(dict.get(PDFName.of('Prepared'))),
    originalSha: original,
    filledSha: filled,
    length,
    signers: signers ? signers.asArray().flatMap((s) => text(s) ?? []) : [],
    legacy: false,
  };
}

/** Text drawn on a page by pdf-lib's standard fonts: each `<hex> Tj` as one string, in order. */
function drawnStrings(doc: PDFDocument, index: number): string[] {
  const contents = doc.getPage(index).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
  const cp1252 = new TextDecoder('windows-1252');
  const out: string[] = [];
  for (const stream of streams) {
    if (!(stream instanceof PDFRawStream)) continue;
    let ops: string;
    try {
      ops = latin1.decode(decodePDFRawStream(stream).decode());
    } catch {
      continue;
    }
    for (const m of ops.matchAll(/<([0-9A-Fa-f\s]*)>\s*Tj/g)) {
      const hex = m[1].replace(/\s+/g, '');
      const bytes = new Uint8Array(hex.length >> 1);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      out.push(cp1252.decode(bytes));
    }
  }
  return out;
}

/**
 * A record made before the data dictionary: its page(s) are the last of the file. Reads the facts back
 * from what that page draws (labels and values are separate strings, fingerprints are whole strings).
 */
function readLegacy(doc: PDFDocument): RecordFacts | null {
  const count = doc.getPageCount();
  let strings: string[] = [];
  for (let i = count - 1; i >= Math.max(0, count - 8); i--) {
    let page: string[];
    try {
      page = drawnStrings(doc, i);
    } catch {
      return null;
    }
    strings = [...page, ...strings];
    if (page[0] === 'SIGNING RECORD') break;
  }
  if (strings[0] !== 'SIGNING RECORD') return null;
  const between = (from: string, to: string) => {
    const a = strings.indexOf(from);
    const b = strings.indexOf(to, a + 1);
    return a >= 0 && b > a ? strings.slice(a + 1, b).join(' ') : undefined;
  };
  const hashes = strings.filter((s) => HEX64.test(s));
  const words = strings.join(' ');
  const range = /Bytes 1[–-]([\d,]+) of this file/.exec(words);
  if (hashes.length < 2 || !range) return null;
  return {
    name: between('Document', 'Pages') ?? '',
    prepared: between('Prepared', 'Signers'),
    originalSha: hashes[0],
    filledSha: hashes[1],
    length: Number(range[1].replace(/,/g, '')),
    signers: [],
    legacy: true,
  };
}

/** Exactly one incremental update follows byte N and ends the file: one %%EOF, nothing after it but line ends. */
function oneUpdateAfter(bytes: Uint8Array, n: number): boolean {
  if (!latin1.decode(bytes.subarray(Math.max(0, n - 8), n)).includes('%%EOF')) return false;
  const tail = latin1.decode(bytes.subarray(n));
  const ends = tail.match(/%%EOF/g)?.length ?? 0;
  const last = /startxref\s+(\d+)\s+%%EOF[\r\n\t\f\0 ]*$/.exec(tail);
  return ends === 1 && !!last && Number(last[1]) >= n && Number(last[1]) < bytes.length;
}

/** A page-tree node that only gained kids at the end (new objects) and a larger count. */
function pagesAppended(old: PDFDict, now: PDFObject | undefined, before: PDFDocument): boolean {
  if (!(now instanceof PDFDict)) return false;
  const keys = (d: PDFDict) => d.keys().map((k) => k.toString()).filter((k) => k !== '/Kids' && k !== '/Count').sort();
  const oldKeys = keys(old);
  if (oldKeys.join() !== keys(now).join()) return false;
  if (!oldKeys.every((k) => same(old.get(PDFName.of(k.slice(1))), now.get(PDFName.of(k.slice(1)))))) return false;
  const oldKids = old.lookupMaybe(KIDS, PDFArray)?.asArray() ?? [];
  const newKids = now.lookupMaybe(KIDS, PDFArray)?.asArray() ?? [];
  if (newKids.length < oldKids.length || !oldKids.every((k, i) => same(k, newKids[i]))) return false;
  const added = newKids.slice(oldKids.length);
  if (!added.every((k) => k instanceof PDFRef && before.context.lookup(k) === undefined)) return false;
  const count = (d: PDFDict) => d.lookupMaybe(COUNT, PDFNumber)?.asNumber() ?? 0;
  return count(now) >= count(old);
}

/** The catalog only gained (or replaced) the record's key. */
function catalogAppended(old: PDFDict, now: PDFObject | undefined): boolean {
  if (!(now instanceof PDFDict)) return false;
  const keys = (d: PDFDict) => d.keys().filter((k) => k !== RECORD);
  const oldKeys = keys(old);
  const newKeys = keys(now);
  return oldKeys.length === newKeys.length && oldKeys.every((k) => newKeys.includes(k) && same(old.get(k), now.get(k)));
}

/**
 * Whether the update after the filled document leaves everything the filled document shows as it was:
 * same root, and every object of the filled document unchanged apart from the allowed additions.
 */
async function onlyRecordAdded(before: Uint8Array, after: PDFDocument, recordPages?: number): Promise<boolean> {
  let prefix: PDFDocument;
  try {
    prefix = await PDFDocument.load(before, { updateMetadata: false, ignoreEncryption: true });
  } catch {
    return false;
  }
  if (prefix.isEncrypted || after.isEncrypted) return false;
  const root = prefix.context.trailerInfo.Root;
  if (!(root instanceof PDFRef) || !same(root, after.context.trailerInfo.Root) || !same(prefix.context.trailerInfo.Info, after.context.trailerInfo.Info)) return false;
  // Kids arrays kept as objects of their own may grow too.
  const kidArrays = new Set<string>();
  for (const [, obj] of prefix.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(TYPE) === PAGES && obj.get(KIDS) instanceof PDFRef) kidArrays.add(obj.get(KIDS)!.toString());
  }
  for (const [ref, old] of prefix.context.enumerateIndirectObjects()) {
    const now = after.context.lookup(ref);
    if (same(old, now)) continue;
    if (ref.toString() === root.toString() && old instanceof PDFDict && catalogAppended(old, now)) continue;
    if (old instanceof PDFDict && old.get(TYPE) === PAGES && pagesAppended(old, now, prefix)) continue;
    if (kidArrays.has(ref.toString()) && old instanceof PDFArray && now instanceof PDFArray) {
      const kept = old.asArray().every((k, i) => same(k, now.get(i)));
      if (kept && now.asArray().slice(old.size()).every((k) => k instanceof PDFRef && prefix.context.lookup(k) === undefined)) continue;
    }
    return false;
  }
  const added = after.getPageCount() - prefix.getPageCount();
  return recordPages === undefined ? added >= 1 : added === recordPages;
}

/** Reads a PDF and reports whether it still matches its signing record. Never throws. */
export async function verifyCopy(bytes: Uint8Array): Promise<Verdict> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  } catch {
    return { status: 'unreadable' };
  }
  if (doc.isEncrypted) return { status: 'locked' };
  const record = readDictionary(doc) ?? readLegacy(doc);
  if (!record) return { status: 'none', sha: await sha256Hex(bytes) };
  if (record.length <= 0 || record.length >= bytes.length) return { status: 'changed', record, why: 'bytes' };
  const before = bytes.subarray(0, record.length);
  const sha = await sha256Hex(before);
  if (sha !== record.filledSha) return { status: 'changed', record, sha, why: 'bytes' };
  if (!oneUpdateAfter(bytes, record.length)) return { status: 'changed', record, sha, why: 'after' };
  const dict = doc.catalog.lookupMaybe(RECORD, PDFDict);
  const recordPages = dict?.lookupMaybe(PDFName.of('RecordPages'), PDFNumber)?.asNumber();
  if (!(await onlyRecordAdded(before, doc, record.legacy ? undefined : recordPages))) return { status: 'changed', record, sha, why: 'inside' };
  return { status: 'unchanged', record, sha };
}

/** A saved document or a copy made on this device whose fingerprint matches the checked file. */
export type LibraryMatch =
  /** The record's covered bytes are a filled document made here (the strong check). */
  | { kind: 'issued'; name: string; at: number; id?: string }
  /** A saved document is the record's original. */
  | { kind: 'original'; name: string; id: string }
  /** A saved document is the filled document the record covers. */
  | { kind: 'filled'; name: string; id: string }
  /** A saved document is this exact file. */
  | { kind: 'file'; name: string; id: string };

interface Known {
  id: string;
  name: string;
  sha?: string;
  createdAt?: number;
}

interface Issued {
  filled: string;
  original: string;
  id?: string;
  name: string;
  at: number;
}

/**
 * What in this library matches the checked file: `whole` is the fingerprint of the entire file,
 * `docs` the saved documents, `issued` the copies made here (src/state/issued.ts). One line each, strongest first.
 */
export function matchLibrary(verdict: Verdict, whole: string, docs: readonly Known[], issued: readonly Issued[]): LibraryMatch[] {
  const out: LibraryMatch[] = [];
  const covered = verdict.status === 'unchanged' || verdict.status === 'changed' ? verdict.sha : undefined;
  const record = verdict.status === 'unchanged' || verdict.status === 'changed' ? verdict.record : undefined;
  // Without a record the whole file is the filled document (src/ui/output.ts notes such copies by it).
  const made = issued.find((c) => c.filled === (covered ?? (verdict.status === 'none' ? whole : undefined)));
  if (made) out.push({ kind: 'issued', name: made.name, at: made.at, id: made.id });
  // Copies of one file share its fingerprint ("Fill again", a partner's signed return): name the one saved first.
  const first = (sha: string | undefined) =>
    sha ? docs.filter((d) => d.sha === sha).reduce<Known | undefined>((a, d) => (!a || (d.createdAt ?? Infinity) < (a.createdAt ?? Infinity) ? d : a), undefined) : undefined;
  const original = first(record?.originalSha);
  if (original) out.push({ kind: 'original', name: original.name, id: original.id });
  const filled = first(covered);
  if (filled) out.push({ kind: 'filled', name: filled.name, id: filled.id });
  const same = first(whole);
  if (same) out.push({ kind: 'file', name: same.name, id: same.id });
  return out;
}
