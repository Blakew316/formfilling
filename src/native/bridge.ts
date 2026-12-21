/**
 * Bridge to the Suit Up iPhone and Mac app (native/), which hosts this site in a
 * web view and draws its own controls around the page canvas.
 *
 * Web → app: postMessage({ type, ...payload }) on the "suitup" message handler.
 * App → web: methods on window.suitupNative. Each runs the action a mounted
 * component registered with useNativeActions, and resolves once it is done.
 *
 * PDF bytes never travel inside these messages. They go through the app's local server
 * (native/SuitUp/Canvas/LocalServer.swift) under a single-use token: postBytes uploads,
 * fetchBlob downloads.
 *
 * In a normal browser the handler does not exist, isNative() is false and every
 * function here returns without doing anything.
 */
import { useEffect, useRef } from 'react';

interface MessageHandler {
  postMessage(message: unknown): void;
}

type Action = (...args: string[]) => unknown;

declare global {
  interface Window {
    webkit?: { messageHandlers?: { suitup?: MessageHandler } };
    suitupNative?: Record<string, (...args: string[]) => Promise<null>>;
  }
}

/** Every method the app may call. Arguments are always strings; objects arrive as JSON. */
export const NATIVE_METHODS = [
  'openPdf',
  'openSaved',
  'deleteDoc',
  'shareDoc',
  'printDoc',
  'back',
  'autofill',
  // The app's Sign: signatures, initials and the dates on their lines in one pass
  'sign',
  'tool',
  'exportPdf',
  'print',
  'undo',
  'redo',
  'next',
  'zoom',
  'setProfile',
  'setInk',
  'clearDetails',
  'setTheme',
  'insets',
  'password',
  // Siri and Shortcuts (src/native/shortcuts.ts)
  'fillTemplate',
  // Library screens the app has no native form of: Batch from a CSV, Verify a copy, Sent
  'openBatch',
  'verifyFile',
  'showSent',
  // PDF bytes: the token for an upload asked for with postBytes
  'blobToken',
  // Apple's text recognition: the words of a scanned page sent with readWithApp
  'ocrDone',
  // Send for signature (src/sign/SendDialog.tsx)
  'send',
  // iCloud sync (src/state/sync.ts)
  'syncApply',
  'syncPdf',
  'syncNeed',
  'syncStop',
] as const;

export type NativeMethod = (typeof NATIVE_METHODS)[number];

const actions = new Map<string, Action>();

function handler(): MessageHandler | undefined {
  return typeof window === 'undefined' ? undefined : window.webkit?.messageHandlers?.suitup;
}

export function isNative(): boolean {
  return !!handler();
}

/** Sends one message to the app. Never throws. */
export function post(type: string, payload: object = {}): void {
  try {
    handler()?.postMessage({ type, ...payload });
  } catch {
    // The app went away mid-call; nothing to do.
  }
}

/** Marks the page as hosted (native.css keys off the class) and exposes window.suitupNative. Call once, before rendering. */
export function initNative(): void {
  if (!isNative()) return;
  document.documentElement.classList.add('is-native');
  // Space the app's floating controls take at the top and bottom, so the first and last page can scroll clear of them.
  actions.set('insets', (top, bottom) => {
    const style = document.documentElement.style;
    style.setProperty('--native-top', `${Number(top) || 0}px`);
    style.setProperty('--native-bottom', `${Number(bottom) || 0}px`);
  });
  const api: Record<string, (...args: string[]) => Promise<null>> = {};
  for (const name of NATIVE_METHODS) api[name] = (...args) => run(name, args);
  window.suitupNative = api;
}

/** Runs a registered action. Unregistered names (no document open, for example) are ignored. */
export async function run(name: NativeMethod, args: string[] = []): Promise<null> {
  await actions.get(name)?.(...args);
  return null;
}

/**
 * Registers actions for as long as the calling component is mounted.
 * The latest closures are always used, so callers need not memoise them.
 */
export function useNativeActions(map: Partial<Record<NativeMethod, Action>>): void {
  const latest = useRef(map);
  latest.current = map;
  useEffect(() => {
    if (!isNative()) return;
    const mine = (Object.keys(latest.current) as NativeMethod[]).map((name) => {
      const fn: Action = (...args) => latest.current[name]?.(...args);
      actions.set(name, fn);
      return [name, fn] as const;
    });
    return () => {
      for (const [name, fn] of mine) if (actions.get(name) === fn) actions.delete(name);
    };
  }, []);
}

/** Posts `payload` under `type` whenever its content changes. */
export function useNativePost(type: string, payload: object): void {
  const json = JSON.stringify(payload);
  useEffect(() => {
    if (isNative()) post(type, JSON.parse(json) as object);
  }, [type, json]);
}

// PDF bytes. The app keeps them under a random single-use token for 60 s and serves them at /blob/<token>
// on its own origin, so a 40 MB scan crosses once as binary instead of as a base64 string copied several times.

const TOKEN = /^[0-9a-f]{32}$/;
/** The app's upload cap (LocalServer). */
export const MAX_BLOB = 200 * 1024 * 1024;
/** How long to wait for the app to hand out an upload token. */
const TOKEN_WAIT = 30_000;

interface Upload {
  bytes: Uint8Array;
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const uploads = new Map<string, Upload>();

function requestId(): string {
  const raw = new Uint8Array(8);
  globalThis.crypto.getRandomValues(raw);
  return [...raw].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Sends `payload` under `type` with PDF bytes. The message goes over the bridge without them, marked with
 * an upload id; the app answers with a token (blobToken), and the bytes follow as the body of a POST to
 * /blob/<token>. The app then handles the message with the bytes attached. Resolves once the app has
 * them; rejects when it refuses, never answers, or the upload fails. Does nothing in a normal browser.
 */
export function postBytes(type: string, payload: object, bytes: Uint8Array): Promise<void> {
  if (!isNative()) return Promise.resolve();
  if (bytes.byteLength > MAX_BLOB) return Promise.reject(new Error('File is over 200 MB.'));
  const id = requestId();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      uploads.delete(id);
      reject(new Error('The app did not answer.'));
    }, TOKEN_WAIT);
    uploads.set(id, { bytes, resolve, reject, timer });
    post(type, { ...payload, upload: id });
  });
}

/** blobToken(id, token): the app's answer to postBytes. An empty token means it refused. */
async function sendUpload(id: string, token: string): Promise<void> {
  const upload = uploads.get(id);
  if (!upload) return;
  uploads.delete(id);
  clearTimeout(upload.timer);
  if (!TOKEN.test(token)) return upload.reject(new Error('The app refused the file.'));
  try {
    const response = await fetch(`/blob/${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: upload.bytes as BodyInit,
    });
    if (!response.ok) throw new Error(`Upload failed (${response.status}).`);
    upload.resolve();
  } catch (error) {
    upload.reject(error instanceof Error ? error : new Error('Upload failed.'));
  }
}

// Not awaited, so the app's call returns at once instead of waiting for its own server.
actions.set('blobToken', (id, token) => void sendUpload(id, token));

/** Bytes the app put under `token` (passed as the last argument of openPdf and syncPdf). Single use. */
export async function fetchBlob(token: string): Promise<Uint8Array> {
  if (!TOKEN.test(token)) throw new Error('Bad file token.');
  const response = await fetch(`/blob/${token}`);
  if (!response.ok) throw new Error(`File not available (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Hands a finished PDF to the app, which shows the share sheet (iPhone) or a save panel (Mac). */
export function nativeShare(bytes: Uint8Array, name: string): void {
  postBytes('share', { name }, bytes).catch(() => post('toast', { text: 'Share failed.' }));
}

/** Hands a link to the app's share sheet (iPhone) or sharing menu (Mac). */
export function nativeShareLink(url: string, title: string): void {
  post('shareLink', { url, title });
}

export function nativePrint(bytes: Uint8Array): void {
  postBytes('print', {}, bytes).catch(() => post('toast', { text: 'Print failed.' }));
}

/**
 * What an opening document is doing, e.g. "Reading scan… 2/3" while scanned pages are read. The app covers
 * the page with its own screens, so it shows this text in its busy view. null clears it (open done or failed).
 */
export function nativeProgress(text: string | null): void {
  post('progress', { text });
}

/** This build of the app reads scans with Apple's text recognition (native/SuitUp/Platform/TextReader.swift). */
export function appReadsText(): boolean {
  return isNative() && !!(window as { suitupCaps?: string[] }).suitupCaps?.includes('vision');
}

const reads = new Map<string, { resolve: (json: string) => void; timer: ReturnType<typeof setTimeout> }>();
let readSeq = 0;

/**
 * The words of a grayscale PGM picture, read by the app with Apple's text recognition, as JSON (OcrWord[] in
 * src/engine/ocrLayout.ts). Rejects when the app refuses the picture or does not answer within a minute.
 */
export async function readWithApp(pgm: Uint8Array, mode: 'page' | 'line'): Promise<string> {
  const id = `r${++readSeq}`;
  const answer = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reads.delete(id);
      reject(new Error('The app did not read the page.'));
    }, 60_000);
    reads.set(id, { resolve, timer });
  });
  try {
    await postBytes('ocr', { id, mode }, pgm);
  } catch (error) {
    clearTimeout(reads.get(id)?.timer);
    reads.delete(id);
    throw error;
  }
  return answer;
}

actions.set('ocrDone', (id, json) => {
  const read = reads.get(id);
  if (!read) return;
  reads.delete(id);
  clearTimeout(read.timer);
  read.resolve(json);
});
