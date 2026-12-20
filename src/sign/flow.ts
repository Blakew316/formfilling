/**
 * The three moves of "Send for signature", free of storage and UI so they can be tested end to end:
 *
 *   createSend   owner: seal the package with a new key, upload it, and return the link and the
 *                record the owner's app keeps (key, owner token, the exact bytes and content sent).
 *   openLink /   partner: download and open the package; seal and submit the entries.
 *   sendEntries
 *   checkSends   owner: ask about every waiting send; for a signed one, fetch and open the entries,
 *                check them, lay them onto the copy that was sent and save that as a new document,
 *                then delete the relay's copy.
 */
import type { Content } from '../state/editor';
import { hasPlaces, withPlaces } from '../state/places';
import { createLink, fetchEntries, fetchPackage, linkStatus, revokeLink, submitEntries, SignApiError, type Api } from './api';
import { applyEntries } from './apply';
import { aadFor, fromBase64Url, newKey, open, seal, SEAL_OVERHEAD, toBase64Url } from './crypto';
import { buildLink } from './link';
import { decodeEntries, decodePackage, encodeEntries, encodePackage, type EntriesPayload, type PackageMeta, type SendBlank, type Sender } from './package';
import { validateEntries } from './validate';

export type SendState = 'waiting' | 'signed' | 'expired' | 'failed';

/** What the owner's app keeps per send (src/sign/sendStore.ts). */
export interface SendRecord {
  id: string;
  /** Owner token for status, fetch and revoke. */
  owner: string;
  /** The link's AES key, base64url. */
  key: string;
  docId: string;
  name: string;
  sentAt: number;
  expiresAt: number;
  blanks: SendBlank[];
  /** The original file and the content as sent: the signed copy is built from exactly these. */
  bytes: Uint8Array;
  content: Content;
  pages: number;
  locked?: boolean;
  thumb?: string;
  state: SendState;
  signedDocId?: string;
  signedAt?: number;
  signer?: string;
  /** Entries refused by validation, plus entries for blanks already filled. */
  dropped?: number;
  error?: string;
}

export function linkOf(record: Pick<SendRecord, 'id' | 'key'>, base: string): string {
  return buildLink(base, record.id, record.key);
}

/**
 * A signed copy's content as it is stored: `content` is what was sent with the partner's entries laid on
 * (applyEntries). Sent with its blanks' places, it keeps them and the entries add theirs (src/state/places.ts).
 * One sent before places were kept stays without, so it opens as such a document does.
 */
export function signedCopy(record: Pick<SendRecord, 'content' | 'blanks'>, content: Content): Content {
  if (!hasPlaces(record.content)) return content;
  return withPlaces(
    content,
    record.blanks.map((b) => b.field),
    record.content,
  );
}

/** "Agreement.pdf" → "Agreement · signed.pdf". */
export function signedName(name: string): string {
  const pdf = /\.pdf$/i.test(name);
  return `${name.replace(/\.pdf$/i, '')} · signed${pdf ? '.pdf' : ''}`;
}

export interface SendInput {
  docId: string;
  name: string;
  /** The library's original file and the owner's content now, kept for the signed copy. */
  bytes: Uint8Array;
  content: Content;
  pages: number;
  locked?: boolean;
  thumb?: string;
  /** The document as the normal export draws it, which is what the partner sees. */
  pdf: Uint8Array;
  blanks: SendBlank[];
  sender: Sender;
  now: number;
}

export async function createSend(api: Api, input: SendInput, base: string): Promise<{ record: SendRecord; link: string }> {
  const key = newKey();
  const meta: PackageMeta = { v: 1, name: input.name, sender: input.sender, blanks: input.blanks, sentAt: input.now };
  const plain = encodePackage(meta, input.pdf);
  const created = await createLink(api, plain.length + SEAL_OVERHEAD, (id) => seal(key, plain, aadFor('package', id)));
  const record: SendRecord = {
    id: created.id,
    owner: created.owner,
    key: toBase64Url(key),
    docId: input.docId,
    name: input.name,
    sentAt: input.now,
    expiresAt: created.expires,
    blanks: input.blanks,
    bytes: input.bytes,
    content: input.content,
    pages: input.pages,
    locked: input.locked || undefined,
    thumb: input.thumb,
    state: 'waiting',
  };
  return { record, link: linkOf(record, base) };
}

export interface OpenedLink {
  meta: PackageMeta;
  pdf: Uint8Array;
  expires: number;
}

export async function openLink(api: Api, id: string, key: string): Promise<OpenedLink> {
  const { data, expires } = await fetchPackage(api, id);
  const { meta, pdf } = decodePackage(await open(fromBase64Url(key), data, aadFor('package', id)));
  return { meta, pdf, expires };
}

/** Largest sealed entries the relay takes. */
export const MAX_ENTRIES = 5 * 1024 * 1024;

/**
 * The partner's entries, sealed for the link. The page keeps the result and sends the same bytes again on
 * a retry, so the relay can recognise a submission whose answer was lost (netlify/lib/signServer.ts).
 */
export async function sealEntries(id: string, key: string, payload: EntriesPayload): Promise<Uint8Array> {
  const sealed = await seal(fromBase64Url(key), encodeEntries(payload), aadFor('entries', id));
  if (sealed.length > MAX_ENTRIES) throw new Error('Signatures are too large to send.');
  return sealed;
}

export async function sendEntries(api: Api, id: string, key: string, payload: EntriesPayload): Promise<void> {
  await submitEntries(api, id, await sealEntries(id, key, payload));
}

export interface CheckDeps {
  api: Api;
  now: number;
  /** Saves the signed copy as a new library document and returns its id. */
  saveDoc: (name: string, record: SendRecord, content: Content) => Promise<string>;
  /** Stores a changed record. */
  put: (record: SendRecord) => Promise<void>;
}

/** Turns a signed link into a library document. Returns the updated record. */
async function receive(record: SendRecord, parts: number, deps: CheckDeps): Promise<SendRecord> {
  let payload: unknown;
  try {
    const sealed = await fetchEntries(deps.api, record.id, record.owner, parts);
    payload = decodeEntries(await open(fromBase64Url(record.key), sealed, aadFor('entries', record.id)));
  } catch (error) {
    // Offline or a relay error: try again on the next check (a vanished link is handled by the caller).
    if (error instanceof SignApiError) throw error;
    // Entries that do not open never will; the relay's copy is cleared and the owner told.
    await revokeLink(deps.api, record.id, record.owner).catch(() => undefined);
    return { ...record, state: 'failed', error: 'Couldn’t read the signed entries.' };
  }
  let valid;
  try {
    valid = validateEntries(payload, record.blanks, { sentAt: record.sentAt, now: deps.now });
  } catch {
    await revokeLink(deps.api, record.id, record.owner).catch(() => undefined);
    return { ...record, state: 'failed', error: 'The signed entries were not valid.' };
  }
  const applied = applyEntries(record.content, record.blanks, valid.entries, { signer: valid.signer });
  const docId = await deps.saveDoc(signedName(record.name), record, applied.content);
  await revokeLink(deps.api, record.id, record.owner).catch(() => undefined);
  return { ...record, state: 'signed', signedDocId: docId, signedAt: valid.submittedAt, signer: valid.signer || undefined, dropped: valid.dropped.length + applied.skipped };
}

/**
 * Checks each waiting send once. Offline or a relay error leaves a send waiting for the next check;
 * a link the relay no longer has (revoked elsewhere, purged) or past its date becomes expired.
 */
export async function checkSends(records: SendRecord[], deps: CheckDeps): Promise<SendRecord[]> {
  const changed: SendRecord[] = [];
  for (const record of records) {
    if (record.state !== 'waiting') continue;
    let next: SendRecord | null = null;
    try {
      const status = await linkStatus(deps.api, record.id, record.owner);
      if (status.state === 'signed') next = await receive(record, status.entries.parts, deps);
      else if (status.expires !== record.expiresAt) next = { ...record, expiresAt: status.expires };
    } catch (error) {
      if (error instanceof SignApiError && (error.status === 404 || error.status === 410)) next = { ...record, state: 'expired' };
      else if (deps.now >= record.expiresAt) next = { ...record, state: 'expired' };
    }
    if (next) {
      await deps.put(next);
      changed.push(next);
    }
  }
  return changed;
}
