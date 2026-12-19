/**
 * Signing record: an optional page added after the last page of a downloaded or printed
 * document. It lists the document, who signed, when each signature and initials was placed,
 * and SHA-256 fingerprints of the original file and of the filled document.
 *
 * The page is written as an incremental update, so the delivered file begins with the exact
 * bytes of the filled document and the record is appended after them. Hashing the first N bytes
 * of the delivered file (N is printed on the page) reproduces the "filled document" fingerprint.
 *
 * The same numbers are written as data in that update: a /SuitUpRecord dictionary hung off the
 * document catalog (RECORD_KEY), so checking a copy (src/engine/verify.ts) never depends on
 * reading the page's text back.
 *
 * recordRows is pure; appendRecord draws it with pdf-lib.
 */
import { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, StandardFonts, rgb, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';

/** Catalog key of the record's data dictionary. */
export const RECORD_KEY = 'SuitUpRecord';

export interface RecordMark {
  role: 'signature' | 'initials';
  /** 1-based page number. */
  page: number;
  signer?: string;
  /** ms since epoch; absent for marks placed before times were recorded. */
  placedAt?: number;
}

export interface RecordInput {
  name: string;
  /** Pages of the document itself, before the record. appendRecord counts them from the file. */
  pages: number;
  marks: RecordMark[];
  originalSha: string;
  filledSha: string;
  /** Length in bytes of the filled document the fingerprint covers. */
  filledBytes: number;
  /** The delivered file is re-encrypted after the record is added, so the byte range does not apply to it. */
  encrypted?: boolean;
  preparedAt: number;
}

export interface RecordRows {
  facts: [string, string][];
  marks: [string, string, string, string][];
  hashes: { label: string; note: string; value: string }[];
  foot: string;
}

const NOT_RECORDED = 'Not recorded';

export function formatStamp(ms: number): string {
  return new Date(ms).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  });
}

/** Signer names in the order they first appear, without repeats. */
export function signersOf(marks: RecordMark[]): string[] {
  const out: string[] = [];
  for (const m of marks) {
    const name = m.signer?.trim();
    if (name && !out.some((n) => n.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

export function recordRows(input: RecordInput): RecordRows {
  const signers = signersOf(input.marks);
  const marks = [...input.marks].sort((a, b) => a.page - b.page || (a.placedAt ?? 0) - (b.placedAt ?? 0));
  return {
    facts: [
      ['Document', input.name],
      ['Pages', `${input.pages}, followed by this record`],
      ['Prepared', formatStamp(input.preparedAt)],
      ['Signers', signers.length ? signers.join(', ') : input.marks.length ? NOT_RECORDED : 'None'],
    ],
    marks: marks.map((m) => [
      m.role === 'signature' ? 'Signature' : 'Initials',
      String(m.page),
      m.signer?.trim() || NOT_RECORDED,
      m.placedAt ? formatStamp(m.placedAt) : NOT_RECORDED,
    ]),
    hashes: [
      { label: 'Original file', note: 'The PDF as it was opened, before anything was filled in.', value: input.originalSha },
      {
        label: 'Filled document',
        note: input.encrypted
          ? `The filled document before this page was added and before the file was password-protected (${input.filledBytes.toLocaleString('en-US')} bytes).`
          : `Bytes 1–${input.filledBytes.toLocaleString('en-US')} of this file: everything before this page.`,
        value: input.filledSha,
      },
    ],
    foot: 'Times come from the clock of the device that placed each mark. Made with Suit Up.',
  };
}

const INK = rgb(0.06, 0.07, 0.09);
const MUTED = rgb(0.36, 0.4, 0.46);
const RULE = rgb(0.78, 0.81, 0.85);

/** Replaces characters the standard fonts cannot encode, so an unusual name never fails the download. */
function encodable(font: PDFFont, text: string): string {
  return [...text]
    .map((ch) => {
      try {
        font.encodeText(ch);
        return ch;
      } catch {
        return '?';
      }
    })
    .join('');
}

function truncate(font: PDFFont, size: number, text: string, width: number): string {
  let t = encodable(font, text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function wrap(font: PDFFont, size: number, text: string, width: number): string[] {
  const words = encodable(font, text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.map((l) => (font.widthOfTextAtSize(l, size) > width ? truncate(font, size, l, width) : l));
}

/** Latest time a signature or initials was placed, when any time was recorded. */
export function signedAt(marks: RecordMark[]): number | undefined {
  const times = marks.flatMap((m) => (m.placedAt ? [m.placedAt] : []));
  return times.length ? Math.max(...times) : undefined;
}

/**
 * The record as data. Fingerprints are hex strings, times ISO 8601 in UTC, text in PDF text strings.
 * `/Length` is N: the delivered file's first N bytes are the filled document.
 */
function recordData(doc: PDFDocument, input: RecordInput, pages: number, recordPages: number) {
  const signed = signedAt(input.marks);
  // context.obj turns plain strings into names, so every text value is wrapped as a string object.
  return doc.context.obj({
    V: 1,
    Name: PDFHexString.fromText(input.name),
    Pages: pages,
    RecordPages: recordPages,
    Original: PDFString.of(input.originalSha),
    Filled: PDFString.of(input.filledSha),
    Length: PDFNumber.of(input.filledBytes),
    Prepared: PDFString.of(new Date(input.preparedAt).toISOString()),
    ...(signed && { Signed: PDFString.of(new Date(signed).toISOString()) }),
    Signers: signersOf(input.marks).map((n) => PDFHexString.fromText(n)),
    ...(input.encrypted && { Encrypted: true }),
  });
}

/**
 * Returns the document with the signing record appended after its last page, as an incremental
 * update of `bytes`. `bytes` must be an unencrypted PDF (encrypt afterwards if needed).
 */
export async function appendRecord(bytes: Uint8Array, input: RecordInput): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { forIncrementalUpdate: true, updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const before = doc.getPageCount();
  const rows = recordRows({ ...input, pages: before });

  // Same paper as the document when it is portrait; US Letter otherwise.
  const first = before ? doc.getPage(0).getSize() : { width: 612, height: 792 };
  const [W, H] = first.height >= first.width && first.width >= 400 && first.width <= 700 ? [first.width, first.height] : [612, 792];
  const M = 54;
  const right = W - M;
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;

  const text = (s: string, x: number, size: number, font = regular, color = INK) => page.drawText(s, { x, y, size, font, color });
  const rule = () => page.drawLine({ start: { x: M, y }, end: { x: right, y }, thickness: 0.6, color: RULE });
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = H - M;
    text('Signing record (continued)', M, 11, bold, MUTED);
    y -= 26;
  };
  const room = (needed: number) => {
    if (y - needed < M + 30) newPage();
  };

  text('SIGNING RECORD', M, 18, bold);
  y -= 12;
  rule();
  y -= 22;

  const labelW = 78;
  for (const [label, value] of rows.facts) {
    const lines = wrap(regular, 10.5, value, right - M - labelW);
    room(lines.length * 14);
    text(label, M, 9, bold, MUTED);
    for (const line of lines) {
      text(line, M + labelW, 10.5);
      y -= 14;
    }
    y -= 4;
  }

  y -= 12;
  room(60);
  text('SIGNATURES AND INITIALS', M, 9, bold, MUTED);
  y -= 16;
  const cols = [M, M + 70, M + 110, M + 270];
  const head = ['Mark', 'Page', 'Signer', 'Placed'];
  const drawHead = () => {
    head.forEach((h, i) => text(h, cols[i], 8.5, bold, MUTED));
    y -= 6;
    rule();
    y -= 14;
  };
  drawHead();
  if (!rows.marks.length) {
    text('None placed.', M, 10);
    y -= 16;
  }
  for (const row of rows.marks) {
    if (y < M + 60) {
      newPage();
      drawHead();
    }
    row.forEach((cell, i) => {
      const width = (cols[i + 1] ?? right) - cols[i] - 8;
      text(truncate(regular, 10, cell, width), cols[i], 10, regular, cell === NOT_RECORDED ? MUTED : INK);
    });
    y -= 16;
  }

  y -= 16;
  room(140);
  text('SHA-256 FINGERPRINTS', M, 9, bold, MUTED);
  y -= 6;
  rule();
  y -= 16;
  for (const h of rows.hashes) {
    room(56);
    text(h.label, M, 10.5, bold);
    y -= 13;
    for (const line of wrap(regular, 8.5, h.note, right - M)) {
      text(line, M, 8.5, regular, MUTED);
      y -= 11;
    }
    y -= 2;
    text(h.value, M, 9, mono);
    y -= 22;
  }

  const pages = doc.getPages().slice(before);
  doc.catalog.set(PDFName.of(RECORD_KEY), doc.context.register(recordData(doc, input, before, pages.length)));
  pages.forEach((p, i) => {
    const footLines = wrap(regular, 8, rows.foot, right - M - 60);
    footLines.forEach((line, k) => p.drawText(line, { x: M, y: M - 18 - k * 10, size: 8, font: regular, color: MUTED }));
    const n = `${i + 1} / ${pages.length}`;
    p.drawText(n, { x: right - regular.widthOfTextAtSize(n, 8), y: M - 18, size: 8, font: regular, color: MUTED });
  });

  return doc.commit();
}
