/**
 * End-to-end encryption for "Send for signature": AES-256-GCM through WebCrypto.
 *
 * The owner's app makes a random key per link. The package and the partner's entries are both
 * sealed with it; the server only ever stores the output. Each seal is `iv (12 bytes) || ciphertext
 * and tag`. The additional data names the direction and the link id, so a package cannot be passed
 * off as entries (or as another link's data) even though one key covers both.
 */

export const KEY_BYTES = 32;
const IV_BYTES = 12;
/** Bytes a seal adds to its input: the iv and the 16-byte tag. */
export const SEAL_OVERHEAD = IV_BYTES + 16;

export type Direction = 'package' | 'entries';

export function aadFor(direction: Direction, id: string): string {
  return `suitup-sign/1/${direction}/${id}`;
}

export function newKey(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(KEY_BYTES));
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function importKey(raw: Uint8Array, use: KeyUsage): Promise<CryptoKey> {
  if (raw.length !== KEY_BYTES) throw new Error('Wrong key length');
  return crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, [use]);
}

export async function seal(raw: Uint8Array, plain: Uint8Array, aad: string): Promise<Uint8Array> {
  const key = await importKey(raw, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const additionalData = new TextEncoder().encode(aad);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, plain as BufferSource));
  const out = new Uint8Array(IV_BYTES + cipher.length);
  out.set(iv);
  out.set(cipher, IV_BYTES);
  return out;
}

/** Throws when the key is wrong or the data was changed. */
export async function open(raw: Uint8Array, sealed: Uint8Array, aad: string): Promise<Uint8Array> {
  if (sealed.length < SEAL_OVERHEAD) throw new Error('Too short');
  const key = await importKey(raw, 'decrypt');
  const additionalData = new TextEncoder().encode(aad);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.subarray(0, IV_BYTES) as BufferSource, additionalData }, key, sealed.subarray(IV_BYTES) as BufferSource);
  return new Uint8Array(plain);
}
