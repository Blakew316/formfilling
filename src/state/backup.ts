/**
 * Backup and restore of the whole library, so work saved in one browser can move to another.
 *
 * A backup is an ordinary .zip: the original PDFs under documents/, and suitup-backup.json
 * with each document's details and what was placed on it, plus the signer profiles with
 * their signatures. Any unzip tool can get the PDFs back out.
 *
 * Restoring merges instead of replacing (planDocMerge, and mergeProfiles in profiles.ts):
 * the same document is never added twice, and the copy changed most recently wins.
 *
 * Everything here works on plain bytes and objects; the IndexedDB side is in library.ts.
 */
import type { Content } from './editor';
import type { SavedDoc } from './library';
import { normalizeStore, type ProfileStore } from './profiles';

// ZIP (stored entries, read side also inflates). Enough of the format for files this app writes and common tools re-zip.

let crcTable: Uint32Array | null = null;
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const utf8 = new TextEncoder();

function dosTime(d: Date): [number, number] {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return [time, date];
}

/** Writes an uncompressed zip. PDFs are already compressed, so storing costs little and keeps this fast. */
export function writeZip(entries: ZipEntry[], when = new Date()): Blob {
  const [time, date] = dosTime(when);
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = utf8.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;
    if (offset + size > 0xfffffff0) throw new Error('Library is too large for one backup file.');
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // names are UTF-8
    local.setUint16(8, 0, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(local.buffer, name as BlobPart, entry.data as BlobPart);

    const head = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x02014b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 20, true);
    head.setUint16(8, 0x0800, true);
    head.setUint16(10, 0, true);
    head.setUint16(12, time, true);
    head.setUint16(14, date, true);
    head.setUint32(16, crc, true);
    head.setUint32(20, size, true);
    head.setUint32(24, size, true);
    head.setUint16(28, name.length, true);
    head.setUint32(42, offset, true);
    const record = new Uint8Array(46 + name.length);
    record.set(new Uint8Array(head.buffer), 0);
    record.set(name, 46);
    central.push(record);
    offset += 30 + name.length + size;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...(central as BlobPart[]), end.buffer], { type: 'application/zip' });
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads every file in a zip. Throws when the bytes are not a zip this app can read. */
export async function readZip(bytes: Uint8Array): Promise<ZipEntry[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('Not a backup file.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new Error('Backup file is damaged.');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) throw new Error('Backup file is damaged.');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + size > bytes.length) throw new Error('Backup file is damaged.');
    const raw = bytes.subarray(start, start + size);
    let data: Uint8Array;
    if (method === 0) data = raw;
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error('Backup file uses an unsupported compression.');
    if (crc32(data) !== crc) throw new Error('Backup file is damaged.');
    out.push({ name, data });
  }
  return out;
}

// Backup contents

export const MANIFEST = 'suitup-backup.json';
const FORMAT = 'suitup-backup';

export interface BackupDoc extends Omit<SavedDoc, 'bytes'> {
  file: string;
}

export interface Backup {
  exportedAt: number;
  docs: SavedDoc[];
  profiles: ProfileStore | null;
}

/** File name inside the zip: the document's own name, made safe for every file system, plus a short id so names never collide. */
function entryName(doc: { id: string; name: string }): string {
  const stem = doc.name.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 80) || 'document';
  return `documents/${stem} ${doc.id.slice(0, 8)}.pdf`;
}

/** Documents holding the very same bytes (one PDF shared by a batch, see allDocs) point at one file in the zip. */
export function buildBackup(docs: SavedDoc[], profiles: ProfileStore, when = new Date()): Blob {
  const files = new Map<Uint8Array, string>();
  const manifestDocs: BackupDoc[] = docs.map(({ bytes, ...meta }) => {
    const file = files.get(bytes) ?? entryName(meta);
    files.set(bytes, file);
    return { ...meta, file };
  });
  const manifest = { format: FORMAT, version: 1, exportedAt: when.getTime(), docs: manifestDocs, profiles };
  const entries: ZipEntry[] = [{ name: MANIFEST, data: utf8.encode(JSON.stringify(manifest)) }, ...[...files].map(([data, name]) => ({ name, data }))];
  return writeZip(entries, when);
}

/** "%PDF" within the first kilobyte: anything else is not a document this app can open. */
function looksLikePdf(data: Uint8Array): boolean {
  const end = Math.min(data.length - 4, 1024);
  for (let i = 0; i <= end; i++) if (data[i] === 0x25 && data[i + 1] === 0x50 && data[i + 2] === 0x44 && data[i + 3] === 0x46) return true;
  return false;
}

function isContent(c: unknown): c is Content {
  const v = c as Content | null;
  return !!v && Array.isArray(v.items) && !!v.formValues && typeof v.formValues === 'object';
}

/**
 * The backup's files as this app wrote them. A Mac that unzipped a backup and compressed the folder again
 * puts one folder around everything and adds __MACOSX/ and .DS_Store files; those are taken off.
 */
function backupEntries(all: ZipEntry[]): ZipEntry[] {
  const entries = all.filter((e) => !e.name.startsWith('__MACOSX/') && !/(^|\/)\.DS_Store$/.test(e.name));
  if (entries.some((e) => e.name === MANIFEST)) return entries;
  const top = entries[0]?.name.split('/')[0];
  const prefix = `${top}/`;
  if (!top || !entries.every((e) => e.name.startsWith(prefix))) return entries;
  return entries.map((e) => ({ name: e.name.slice(prefix.length), data: e.data }));
}

/** Reads a backup file. Documents whose PDF is missing or not a PDF are left out rather than failing the whole restore. */
export async function parseBackup(bytes: Uint8Array): Promise<Backup> {
  const entries = backupEntries(await readZip(bytes));
  const manifestEntry = entries.find((e) => e.name === MANIFEST);
  if (!manifestEntry) throw new Error('Not a Suit Up backup.');
  let manifest: { format?: string; version?: number; exportedAt?: number; docs?: BackupDoc[]; profiles?: unknown };
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data));
  } catch {
    throw new Error('Backup file is damaged.');
  }
  if (manifest.format !== FORMAT) throw new Error('Not a Suit Up backup.');
  if ((manifest.version ?? 0) > 1) throw new Error('This backup is from a newer version of Suit Up.');
  const files = new Map(entries.map((e) => [e.name, e.data]));
  /** One copy per file in the zip, however many documents use it. */
  const copies = new Map<string, Uint8Array>();
  const docs: SavedDoc[] = [];
  for (const d of manifest.docs ?? []) {
    const data = files.get(d.file);
    if (!data || typeof d.id !== 'string' || typeof d.name !== 'string') continue;
    if (!looksLikePdf(data)) continue;
    const { file: _file, left, widgetsLeft, widgets, sealed, sealCheck, ...meta } = d;
    docs.push({
      ...meta,
      // The library tile shows it as "12 left": only a count is kept.
      ...(Number.isInteger(left) && left! >= 0 && { left }),
      ...(Number.isInteger(widgetsLeft) && widgetsLeft! >= 0 && { widgetsLeft }),
      ...(Number.isInteger(widgets) && widgets! >= 0 && { widgets }),
      // Whether the PDF arrived signed: only true or false, and how that was decided only as a number.
      ...(typeof sealed === 'boolean' && { sealed }),
      ...(Number.isInteger(sealCheck) && { sealCheck }),
      pages: Number(meta.pages) || 0,
      createdAt: Number(meta.createdAt) || 0,
      updatedAt: Number(meta.updatedAt) || 0,
      filled: Number(meta.filled) || 0,
      signed: !!meta.signed,
      content: isContent(meta.content) ? meta.content : { items: [], formValues: {} },
      // Its own copy: a view into the zip would make the browser store the whole backup with every document.
      bytes: copies.get(d.file) ?? copies.set(d.file, data.slice()).get(d.file)!,
    });
  }
  return { exportedAt: Number(manifest.exportedAt) || 0, docs, profiles: normalizeStore(manifest.profiles) };
}

// Merge rules

export interface DocKey {
  id: string;
  name: string;
  updatedAt: number;
  /** SHA-256 of the original PDF; filled in where it is needed for comparison. */
  sha?: string;
  /** What was placed on it, serialised; filled in where it is needed for comparison. */
  contentKey?: string;
}

export type DocDecision = 'add' | 'replace' | 'skip';

/**
 * Decides, for each document in a backup, whether restoring adds it, replaces the copy here, or skips it:
 * - same id here: replace when the backup's copy was changed more recently, otherwise skip;
 * - otherwise skip when a document here has the same name, the same original file and the same fill-ins
 *   (the same document opened separately in both browsers), else add.
 * A document listed twice in the backup counts once, newest first.
 */
export function planDocMerge(local: DocKey[], incoming: DocKey[]): Map<string, DocDecision> {
  const byId = new Map(local.map((d) => [d.id, d]));
  const decisions = new Map<string, DocDecision>();
  const newestFirst = [...incoming].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const doc of newestFirst) {
    if (decisions.has(doc.id)) continue;
    const here = byId.get(doc.id);
    if (here) {
      decisions.set(doc.id, doc.updatedAt > here.updatedAt ? 'replace' : 'skip');
      continue;
    }
    const twin = local.some((d) => d.name === doc.name && !!d.sha && d.sha === doc.sha && d.contentKey !== undefined && d.contentKey === doc.contentKey);
    decisions.set(doc.id, twin ? 'skip' : 'add');
  }
  return decisions;
}

/** "suitup-backup-2026-12-18.zip" in the person's local date. */
export function backupFileName(when = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `suitup-backup-${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())}.zip`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}
