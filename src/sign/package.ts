/**
 * What travels for "Send for signature", before encryption (src/sign/crypto.ts).
 *
 * Owner → partner, the package: the document as the normal export draws it (the owner's fills
 * flattened into the pages), the blanks the partner may fill, the document name and who sent it.
 * Laid out as "SUSP", a version byte, the JSON length (4 bytes, big-endian), the JSON, then the PDF.
 *
 * Partner → owner, the entries: one value per filled blank, as JSON. No positions and no PDF: the
 * owner's app lays each value into its own copy of the blank (src/sign/apply.ts), so the partner
 * can neither move nor change anything the owner wrote.
 */
import type { Field, FieldKind, Rect } from '../engine/types';

/** A blank the partner may fill. `field` is what lays a value out; ids are the owner's. */
export interface SendBlank {
  id: string;
  page: number;
  rect: Rect;
  kind: FieldKind;
  label: string;
  field: Field;
  /** Set for one of the PDF's own form fields: the field name, filled through form values on the owner's side. */
  widget?: string;
  widgetType?: 'text' | 'checkbox';
  /** A check box's on-value: boxes sharing one name (Yes and No) each have their own, and ticking one sets it. */
  exportValue?: string;
  maxLength?: number;
  comb?: boolean;
}

export interface Sender {
  name: string;
  company: string;
}

export interface PackageMeta {
  v: 1;
  name: string;
  sender: Sender;
  blanks: SendBlank[];
  sentAt: number;
}

export type Entry =
  | { blank: string; type: 'text'; text: string; color?: 'blue' }
  | { blank: string; type: 'check'; color?: 'blue' }
  /** `png` is a data URL; `at` is when the ink was put on the page (ms since epoch). */
  | { blank: string; type: 'image'; role: 'signature' | 'initials'; png: string; aspect: number; at: number };

export interface EntriesPayload {
  v: 1;
  /** The partner's name as they typed it, for the signing record. */
  signer: string;
  submittedAt: number;
  entries: Entry[];
}

const MAGIC = [0x53, 0x55, 0x53, 0x50]; // "SUSP"
const HEAD = MAGIC.length + 1 + 4;

export function encodePackage(meta: PackageMeta, pdf: Uint8Array): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(meta));
  const out = new Uint8Array(HEAD + json.length + pdf.length);
  out.set(MAGIC);
  out[4] = 1;
  new DataView(out.buffer).setUint32(5, json.length);
  out.set(json, HEAD);
  out.set(pdf, HEAD + json.length);
  return out;
}

export function decodePackage(bytes: Uint8Array): { meta: PackageMeta; pdf: Uint8Array } {
  if (bytes.length < HEAD || MAGIC.some((b, i) => bytes[i] !== b) || bytes[4] !== 1) throw new Error('Not a signing package');
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(5);
  if (HEAD + length > bytes.length) throw new Error('Package cut short');
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(HEAD, HEAD + length))) as PackageMeta;
  if (meta?.v !== 1 || !Array.isArray(meta.blanks) || typeof meta.name !== 'string') throw new Error('Unknown package version');
  return { meta, pdf: bytes.slice(HEAD + length) };
}

export function encodeEntries(payload: EntriesPayload): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(payload));
}

/** Parsed but not trusted: run the result through validateEntries (src/sign/validate.ts). */
export function decodeEntries(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(bytes));
}
