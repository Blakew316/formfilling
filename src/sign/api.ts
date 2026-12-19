/**
 * Talks to the signing relay (netlify/lib/signServer.ts). Everything sent is already sealed; this
 * file only moves bytes in parts small enough for a Netlify Function and reports failures as
 * SignApiError with the HTTP status, so callers can tell "gone" from "offline".
 */
import { sha256Hex } from '../engine/hash';
import { apiBase } from './link';

export class SignApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = 'SignApiError';
  }
}

type Fetch = typeof fetch;

export interface Api {
  base: string;
  fetch: Fetch;
}

export function defaultApi(): Api {
  return { base: apiBase(), fetch: (...args) => fetch(...args) };
}

async function call(api: Api, method: string, path: string, opts: { token?: string; body?: Uint8Array | object } = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: BodyInit | undefined;
  if (opts.body instanceof Uint8Array) {
    body = opts.body as BodyInit;
    headers['Content-Type'] = 'application/octet-stream';
  } else if (opts.body) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await api.fetch(`${api.base}/api/sign${path}`, { method, headers, body, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    throw new SignApiError(0, 'offline');
  }
  if (!res.ok) {
    const code = await res
      .json()
      .then((j: { error?: string }) => j.error ?? 'error')
      .catch(() => 'error');
    throw new SignApiError(res.status, code);
  }
  return res;
}

function join(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

async function getParts(api: Api, path: (n: number) => string, parts: number, token?: string): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for (let n = 0; n < parts; n++) chunks.push(new Uint8Array(await (await call(api, 'GET', path(n), { token })).arrayBuffer()));
  return join(chunks);
}

export interface CreatedLink {
  id: string;
  owner: string;
  expires: number;
}

/**
 * Creates a link for a package of `size` sealed bytes, then uploads what `seal(id)` returns (the
 * additional data names the link, so sealing waits for its id). Deletes the link if the upload fails.
 */
export async function createLink(api: Api, size: number, seal: (id: string) => Promise<Uint8Array>): Promise<CreatedLink> {
  const res = await call(api, 'POST', '', { body: { size } });
  const link = (await res.json()) as CreatedLink & { part: number };
  try {
    const data = await seal(link.id);
    if (data.length !== size) throw new Error('Sealed size changed');
    for (let n = 0; n * link.part < data.length; n++) {
      await call(api, 'PUT', `/${link.id}/package/${n}`, { token: link.owner, body: data.subarray(n * link.part, (n + 1) * link.part) });
    }
    await call(api, 'POST', `/${link.id}/package`, { token: link.owner, body: { sha256: await sha256Hex(data) } });
  } catch (error) {
    await revokeLink(api, link.id, link.owner).catch(() => undefined);
    throw error;
  }
  return { id: link.id, owner: link.owner, expires: link.expires };
}

/** The partner's download. */
export async function fetchPackage(api: Api, id: string): Promise<{ data: Uint8Array; expires: number }> {
  const info = (await (await call(api, 'GET', `/${id}`)).json()) as { parts: number; expires: number };
  return { data: await getParts(api, (n) => `/${id}/package/${n}`, info.parts), expires: info.expires };
}

/**
 * The partner's one submission. `part` matches the relay's 3 MiB. When the link is already signed the
 * parts are refused; the commit still goes, and the relay answers it as done only when these are the very
 * bytes it took (a retry after a lost answer), otherwise as already signed.
 */
export async function submitEntries(api: Api, id: string, data: Uint8Array, part = 3 * 1024 * 1024): Promise<void> {
  const parts = Math.ceil(data.length / part);
  try {
    for (let n = 0; n < parts; n++) await call(api, 'PUT', `/${id}/entries/${n}`, { body: data.subarray(n * part, (n + 1) * part) });
  } catch (error) {
    if (!(error instanceof SignApiError && error.status === 409)) throw error;
  }
  await call(api, 'POST', `/${id}/entries`, { body: { size: data.length, parts, sha256: await sha256Hex(data) } });
}

export type LinkStatus = { state: 'waiting'; expires: number } | { state: 'signed'; expires: number; entries: { size: number; parts: number } };

export async function linkStatus(api: Api, id: string, owner: string): Promise<LinkStatus> {
  return (await (await call(api, 'GET', `/${id}/status`, { token: owner })).json()) as LinkStatus;
}

export async function fetchEntries(api: Api, id: string, owner: string, parts: number): Promise<Uint8Array> {
  return getParts(api, (n) => `/${id}/entries/${n}`, parts, owner);
}

/** Deletes everything the relay holds for the link. Already gone counts as done. */
export async function revokeLink(api: Api, id: string, owner: string): Promise<void> {
  try {
    await call(api, 'DELETE', `/${id}`, { token: owner });
  } catch (error) {
    if (error instanceof SignApiError && (error.status === 404 || error.status === 410)) return;
    throw error;
  }
}
