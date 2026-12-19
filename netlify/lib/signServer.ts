/**
 * The signing relay behind "Send for signature". It stores sealed bytes and hands them back; it never
 * sees a key, a document or an entry in the clear (src/sign/crypto.ts seals everything in the browser).
 *
 *   POST   /api/sign                     create a link: { size } → { id, owner, expires, part }
 *   PUT    /api/sign/:id/package/:n      owner uploads part n of the sealed package
 *   POST   /api/sign/:id/package         owner seals the upload: { sha256 } of the whole package
 *   GET    /api/sign/:id                 partner: { size, parts, expires } while the link is open
 *   GET    /api/sign/:id/package/:n      partner downloads part n
 *   PUT    /api/sign/:id/entries/:n      partner uploads part n of the sealed entries
 *   POST   /api/sign/:id/entries         partner submits: { size, parts, sha256 }; once per link (the same
 *                                         submission sent again, after a lost answer, is answered as done)
 *   GET    /api/sign/:id/status          owner: { state: waiting | signed, expires, entries? }
 *   GET    /api/sign/:id/entries/:n      owner downloads part n of the entries
 *   DELETE /api/sign/:id                 owner revokes the link or clears it after applying
 *
 * Owner calls carry `Authorization: Bearer <owner token>`; only the token's SHA-256 is stored.
 * Netlify Functions take at most 6 MB per request or response, so data moves in parts of 3 MiB.
 * Links last 14 days, checked on every read; whatever has expired is deleted when touched and by the
 * daily purge. A submit deletes the package. Fetching the entries shortens their life to a day; the
 * owner's app deletes them as soon as they are applied. Payloads are never logged.
 *
 * The handler takes its store, clock and caller address as arguments, so tests run it in memory.
 */

export const PART = 3 * 1024 * 1024;
export const MAX_PACKAGE = 25 * 1024 * 1024;
export const MAX_ENTRIES = 5 * 1024 * 1024;
export const TTL = 14 * 24 * 60 * 60 * 1000;
/** How long fetched entries wait for the owner's app to confirm it applied them. */
export const FETCHED_TTL = 24 * 60 * 60 * 1000;
/** New links per caller address per hour. */
export const CREATES_PER_HOUR = 30;
export const ALLOWED_ORIGINS = ['https://formfill-hxd0.netlify.app', 'http://127.0.0.1:41739'];

const MAX_PACKAGE_PARTS = Math.ceil(MAX_PACKAGE / PART);
const MAX_ENTRY_PARTS = Math.ceil(MAX_ENTRIES / PART);
/** Bodies of the small JSON requests. */
const MAX_JSON = 1024;
const HOUR = 60 * 60 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

/** The few store operations the relay needs; netlify/functions/sign.ts adapts Netlify Blobs to it. */
export interface SignStore {
  getBytes(key: string): Promise<Uint8Array | null>;
  getJSON<T>(key: string): Promise<T | null>;
  setBytes(key: string, data: Uint8Array): Promise<void>;
  /** Returns false when `onlyIfNew` is set and the key already exists. */
  setJSON(key: string, value: unknown, opts?: { onlyIfNew?: boolean }): Promise<boolean>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

export interface Env {
  store: SignStore;
  now: number;
  /** Caller address, for the creation limit. */
  ip?: string;
}

interface Meta {
  v: 1;
  /** SHA-256 (hex) of the owner token. */
  owner: string;
  created: number;
  expires: number;
  size: number;
  parts: number;
  sealed: boolean;
  submitted?: number;
  /** `sha256` names the submitted bytes, so the same submission sent again is answered as done. */
  entries?: { size: number; parts: number; sha256?: string };
  fetched?: number;
}

const keys = {
  meta: (id: string) => `m/${id}`,
  pkg: (id: string, n: number) => `p/${id}/${n}`,
  entries: (id: string, n: number) => `e/${id}/${n}`,
  lock: (id: string) => `l/${id}`,
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Equal-length comparison that takes the same time wherever the strings differ. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function originOf(req: Request): string | null {
  return req.headers.get('origin');
}

/** Cross-origin callers on the list, and the page's own origin (deploy previews, `netlify dev`). */
function allowedOrigin(req: Request): boolean {
  const origin = originOf(req);
  if (!origin) return true;
  return ALLOWED_ORIGINS.includes(origin) || origin === new URL(req.url).origin;
}

function headers(req: Request, extra: Record<string, string> = {}): Headers {
  const h = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Vary: 'Origin', ...extra });
  const origin = originOf(req);
  if (origin && ALLOWED_ORIGINS.includes(origin)) h.set('Access-Control-Allow-Origin', origin);
  return h;
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(req, { 'Content-Type': 'application/json' }) });
}

function empty(req: Request, status = 204): Response {
  return new Response(null, { status, headers: headers(req) });
}

/** Reads a body of at most `cap` bytes; anything larger is refused before or while it arrives. */
async function readBody(req: Request, cap: number): Promise<Uint8Array> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > cap) throw new HttpError(413, 'too_large');
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      throw new HttpError(413, 'too_large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

async function readJSON(req: Request): Promise<Record<string, unknown>> {
  const body = await readBody(req, MAX_JSON);
  try {
    const value = JSON.parse(new TextDecoder().decode(body)) as unknown;
    if (typeof value === 'object' && value && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Falls through to the error below.
  }
  throw new HttpError(400, 'bad_json');
}

const isSize = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= max;
const isHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

/** Removes everything stored for a link. */
export async function purgeId(store: SignStore, id: string): Promise<void> {
  const jobs: Promise<void>[] = [store.delete(keys.meta(id)), store.delete(keys.lock(id))];
  for (let n = 0; n < MAX_PACKAGE_PARTS; n++) jobs.push(store.delete(keys.pkg(id, n)));
  for (let n = 0; n < MAX_ENTRY_PARTS; n++) jobs.push(store.delete(keys.entries(id, n)));
  await Promise.all(jobs);
}

type Loaded = { meta: Meta } | { gone: 'missing' | 'expired' };

/** The link's record, with expiry enforced: an expired link is deleted on the spot. */
async function load(env: Env, id: string): Promise<Loaded> {
  const meta = await env.store.getJSON<Meta>(keys.meta(id));
  if (!meta) return { gone: 'missing' };
  if (env.now >= meta.expires) {
    await purgeId(env.store, id);
    return { gone: 'expired' };
  }
  return { meta };
}

function must(loaded: Loaded): Meta {
  if ('gone' in loaded) throw loaded.gone === 'expired' ? new HttpError(410, 'expired') : new HttpError(404, 'not_found');
  return loaded.meta;
}

async function owner(req: Request, meta: Meta): Promise<void> {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') ?? '');
  if (!m) throw new HttpError(401, 'owner_token_required');
  if (!TOKEN.test(m[1]) || !sameText(await sha256Hex(new TextEncoder().encode(m[1])), meta.owner)) throw new HttpError(403, 'wrong_owner_token');
}

/** Bytes expected in part `n` of `parts` for a total of `size`. */
const partLength = (size: number, parts: number, n: number) => (n < parts - 1 ? PART : size - PART * (parts - 1));

/** Reads parts 0..parts-1 under `key`, checking each length and the hash of the whole. */
async function verifyParts(store: SignStore, key: (n: number) => string, size: number, parts: number, sha256: string): Promise<void> {
  const all = new Uint8Array(size);
  for (let n = 0; n < parts; n++) {
    const part = await store.getBytes(key(n));
    if (!part || part.length !== partLength(size, parts, n)) throw new HttpError(400, 'incomplete');
    all.set(part, n * PART);
  }
  if ((await sha256Hex(all)) !== sha256) throw new HttpError(400, 'mismatch');
}

async function rateLimited(env: Env): Promise<boolean> {
  if (!env.ip) return false;
  const bucket = Math.floor(env.now / HOUR);
  const key = `r/${(await sha256Hex(new TextEncoder().encode(env.ip))).slice(0, 32)}/${bucket}`;
  const seen = (await env.store.getJSON<{ n: number }>(key))?.n ?? 0;
  if (seen >= CREATES_PER_HOUR) return true;
  await env.store.setJSON(key, { n: seen + 1 });
  return false;
}

async function create(req: Request, env: Env): Promise<Response> {
  const body = await readJSON(req);
  if (!isSize(body.size, MAX_PACKAGE)) throw new HttpError(body.size && Number(body.size) > MAX_PACKAGE ? 413 : 400, 'bad_size');
  if (await rateLimited(env)) throw new HttpError(429, 'slow_down');
  const id = randomToken();
  const token = randomToken();
  const meta: Meta = {
    v: 1,
    owner: await sha256Hex(new TextEncoder().encode(token)),
    created: env.now,
    expires: env.now + TTL,
    size: body.size,
    parts: Math.ceil(body.size / PART),
    sealed: false,
  };
  await env.store.setJSON(keys.meta(id), meta);
  return json(req, 201, { id, owner: token, expires: meta.expires, part: PART });
}

async function route(req: Request, env: Env, path: string[]): Promise<Response> {
  const method = req.method;
  if (path.length === 0) {
    if (method === 'POST') return create(req, env);
    throw new HttpError(405, 'method');
  }
  const [id, what, index, ...rest] = path;
  if (!TOKEN.test(id) || rest.length) throw new HttpError(404, 'not_found');
  const n = index === undefined ? -1 : /^\d{1,2}$/.test(index) ? Number(index) : NaN;
  if (Number.isNaN(n)) throw new HttpError(404, 'not_found');

  // GET /:id: the partner's view of the link.
  if (!what) {
    if (method === 'DELETE') {
      const meta = must(await load(env, id));
      await owner(req, meta);
      await purgeId(env.store, id);
      return empty(req);
    }
    if (method !== 'GET') throw new HttpError(405, 'method');
    const meta = must(await load(env, id));
    if (!meta.sealed) throw new HttpError(404, 'not_found');
    if (meta.submitted) throw new HttpError(410, 'signed');
    return json(req, 200, { size: meta.size, parts: meta.parts, expires: meta.expires });
  }

  if (what === 'status' && n < 0) {
    if (method !== 'GET') throw new HttpError(405, 'method');
    const meta = must(await load(env, id));
    await owner(req, meta);
    return json(req, 200, { state: meta.submitted ? 'signed' : 'waiting', expires: meta.expires, ...(meta.entries && { entries: { size: meta.entries.size, parts: meta.entries.parts } }) });
  }

  if (what === 'package') {
    const meta = must(await load(env, id));
    if (n >= 0 && method === 'PUT') {
      await owner(req, meta);
      if (meta.sealed) throw new HttpError(409, 'sealed');
      if (n >= meta.parts) throw new HttpError(400, 'bad_part');
      const body = await readBody(req, PART);
      if (body.length !== partLength(meta.size, meta.parts, n)) throw new HttpError(400, 'bad_part_length');
      await env.store.setBytes(keys.pkg(id, n), body);
      return empty(req);
    }
    if (n < 0 && method === 'POST') {
      await owner(req, meta);
      const body = await readJSON(req);
      if (!isHash(body.sha256)) throw new HttpError(400, 'bad_hash');
      if (meta.sealed) return empty(req);
      await verifyParts(env.store, (k) => keys.pkg(id, k), meta.size, meta.parts, body.sha256);
      await env.store.setJSON(keys.meta(id), { ...meta, sealed: true } satisfies Meta);
      return empty(req);
    }
    if (n >= 0 && method === 'GET') {
      if (!meta.sealed) throw new HttpError(404, 'not_found');
      if (meta.submitted) throw new HttpError(410, 'signed');
      if (n >= meta.parts) throw new HttpError(404, 'not_found');
      const part = await env.store.getBytes(keys.pkg(id, n));
      if (!part) throw new HttpError(404, 'not_found');
      return new Response(part as BodyInit, { status: 200, headers: headers(req, { 'Content-Type': 'application/octet-stream' }) });
    }
    throw new HttpError(405, 'method');
  }

  if (what === 'entries') {
    const meta = must(await load(env, id));
    if (n >= 0 && method === 'PUT') {
      if (!meta.sealed) throw new HttpError(404, 'not_found');
      if (meta.submitted) throw new HttpError(409, 'signed');
      if (n >= MAX_ENTRY_PARTS) throw new HttpError(400, 'bad_part');
      const body = await readBody(req, PART);
      if (!body.length) throw new HttpError(400, 'bad_part_length');
      await env.store.setBytes(keys.entries(id, n), body);
      return empty(req);
    }
    if (n < 0 && method === 'POST') {
      if (!meta.sealed) throw new HttpError(404, 'not_found');
      const body = await readJSON(req);
      // The same submission again (a retry after its answer was lost) is done; anything else is a second one.
      const same = (e?: { size?: number; sha256?: string } | null) => !!e?.sha256 && e.sha256 === body.sha256 && e.size === body.size;
      if (meta.submitted) {
        if (same(meta.entries)) return empty(req);
        throw new HttpError(409, 'signed');
      }
      if (!isSize(body.size, MAX_ENTRIES)) throw new HttpError(body.size && Number(body.size) > MAX_ENTRIES ? 413 : 400, 'bad_size');
      const parts = Math.ceil(body.size / PART);
      if (body.parts !== parts || !isHash(body.sha256)) throw new HttpError(400, 'bad_parts');
      await verifyParts(env.store, (k) => keys.entries(id, k), body.size, parts, body.sha256);
      // One submission per link, even when two arrive together: only the first creates the lock.
      const entries = { size: body.size, parts, sha256: body.sha256 };
      if (!(await env.store.setJSON(keys.lock(id), { at: env.now, ...entries }, { onlyIfNew: true }))) {
        if (same(await env.store.getJSON<typeof entries>(keys.lock(id)))) return empty(req);
        throw new HttpError(409, 'signed');
      }
      await env.store.setJSON(keys.meta(id), { ...meta, submitted: env.now, entries } satisfies Meta);
      await Promise.all(Array.from({ length: meta.parts }, (_, k) => env.store.delete(keys.pkg(id, k))));
      for (let k = parts; k < MAX_ENTRY_PARTS; k++) await env.store.delete(keys.entries(id, k));
      return empty(req);
    }
    if (n >= 0 && method === 'GET') {
      await owner(req, meta);
      if (!meta.submitted || !meta.entries) throw new HttpError(409, 'not_signed');
      if (n >= meta.entries.parts) throw new HttpError(404, 'not_found');
      const part = await env.store.getBytes(keys.entries(id, n));
      if (!part) throw new HttpError(404, 'not_found');
      if (!meta.fetched) await env.store.setJSON(keys.meta(id), { ...meta, fetched: env.now, expires: Math.min(meta.expires, env.now + FETCHED_TTL) } satisfies Meta);
      return new Response(part as BodyInit, { status: 200, headers: headers(req, { 'Content-Type': 'application/octet-stream' }) });
    }
    throw new HttpError(405, 'method');
  }

  throw new HttpError(404, 'not_found');
}

export async function handleSign(req: Request, env: Env): Promise<Response> {
  if (!allowedOrigin(req)) return new Response(null, { status: 403, headers: { Vary: 'Origin' } });
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: headers(req, {
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600',
      }),
    });
  }
  const url = new URL(req.url);
  const rest = url.pathname.replace(/\/+$/, '');
  if (rest !== '/api/sign' && !rest.startsWith('/api/sign/')) return json(req, 404, { error: 'not_found' });
  const path = rest.slice('/api/sign'.length).split('/').filter(Boolean);
  try {
    return await route(req, env, path);
  } catch (error) {
    if (error instanceof HttpError) return json(req, error.status, { error: error.code });
    // Only the kind of failure is reported; bodies and keys never reach a log.
    console.error('sign relay failed:', (error as Error)?.name ?? 'Error');
    return json(req, 500, { error: 'server' });
  }
}

/** Daily clean-up: expired links, parts left without a link, and old creation counters. */
export async function purgeExpired(store: SignStore, now: number): Promise<{ links: number; strays: number }> {
  let links = 0;
  let strays = 0;
  const live = new Set<string>();
  for (const key of await store.list('m/')) {
    const id = key.slice(2);
    const meta = await store.getJSON<Meta>(key);
    if (!meta || now >= meta.expires) {
      await purgeId(store, id);
      links++;
    } else live.add(id);
  }
  for (const prefix of ['p/', 'e/', 'l/']) {
    for (const key of await store.list(prefix)) {
      const id = key.split('/')[1];
      if (live.has(id)) continue;
      // A link created after the list above was read is not a stray: its upload must survive.
      if (await store.getJSON<Meta>(keys.meta(id))) {
        live.add(id);
        continue;
      }
      await store.delete(key);
      strays++;
    }
  }
  const bucket = Math.floor(now / HOUR);
  for (const key of await store.list('r/')) {
    if (Number(key.split('/')[2]) < bucket - 1) await store.delete(key);
  }
  return { links, strays };
}

/** A store held in memory: for tests and the local harness. */
export function memoryStore(): SignStore & { keys(): string[] } {
  const data = new Map<string, Uint8Array | string>();
  return {
    keys: () => [...data.keys()].sort(),
    async getBytes(key) {
      const v = data.get(key);
      return v instanceof Uint8Array ? v.slice() : null;
    },
    async getJSON<T>(key: string) {
      const v = data.get(key);
      return typeof v === 'string' ? (JSON.parse(v) as T) : null;
    },
    async setBytes(key, value) {
      data.set(key, value.slice());
    },
    async setJSON(key, value, opts) {
      if (opts?.onlyIfNew && data.has(key)) return false;
      data.set(key, JSON.stringify(value));
      return true;
    },
    async delete(key) {
      data.delete(key);
    },
    async list(prefix) {
      return [...data.keys()].filter((k) => k.startsWith(prefix));
    },
  };
}
