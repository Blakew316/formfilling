/**
 * Links for "Send for signature" and where the signing API lives.
 *
 * A link is `<site>/#/sign/<id>?k=<key>`. The app has no router: main.tsx looks at the fragment
 * once, before anything else loads, and starts the partner page for a sign link. Everything after
 * `#` stays in the browser and is never sent to a server, so the decryption key in it never
 * reaches the API. A second `#` would be invalid in a URL and some apps percent-encode it, so the
 * key follows `?` inside the fragment; links written with `#k=` or `%23k=` are read too.
 */

export const SITE = 'https://formfill-hxd0.netlify.app';

/** The Suit Up app's own local web server (native/SuitUp/Canvas/LocalServer.swift). */
export const NATIVE_ORIGIN = 'http://127.0.0.1:41739';

/** 128-bit ids and owner tokens, base64url without padding. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
/** 256-bit AES keys, base64url without padding. */
export const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const ROUTE = '#/sign/';

export function isSignRoute(hash: string): boolean {
  return hash.startsWith(ROUTE);
}

export function buildLink(base: string, id: string, key: string): string {
  return `${base.replace(/\/+$/, '')}/${ROUTE}${id}?k=${key}`;
}

/** The id and key in a sign link's fragment, or null when either is missing or malformed. */
export function parseLink(hash: string): { id: string; key: string } | null {
  const m = /^#\/sign\/([A-Za-z0-9_-]{22})(?:\?|#|&|\/|%23)k=([A-Za-z0-9_-]{43})(?:[&#?/].*)?$/.exec(hash.trim());
  return m ? { id: m[1], key: m[2] } : null;
}

interface Where {
  origin: string;
  hostname: string;
  port: string;
  protocol: string;
}

/**
 * Prefix for API requests: '' for same-origin, otherwise the public site. Inside the native app and
 * on a local dev server the functions are not served by the page's own origin. `netlify dev`
 * (port 8888) serves them itself. VITE_SIGN_API overrides all of this.
 */
export function apiBase(where: Where = location, override = import.meta.env?.VITE_SIGN_API as string | undefined): string {
  if (override) return override.replace(/\/+$/, '');
  if (where.origin === SITE) return '';
  const local = where.hostname === 'localhost' || where.hostname === '127.0.0.1';
  if (local && where.port === '8888') return '';
  if (local || where.protocol !== 'https:') return SITE;
  // Deploy previews and other hosts of this site run the same functions.
  return '';
}

/** Where a new link points: the API's site, so the partner's page and the stored package always match. */
export function linkBase(where: Where = location, override?: string): string {
  return apiBase(where, override) || where.origin;
}
