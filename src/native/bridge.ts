/**
 * Bridge to the Suit Up iPhone and Mac app (native/), which hosts this site in a
 * web view and draws its own controls around the page canvas.
 *
 * Web → app: postMessage({ type, ...payload }) on the "suitup" message handler.
 * App → web: methods on window.suitupNative. Each runs the action a mounted
 * component registered with useNativeActions, and resolves once it is done.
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

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function fileFromBase64(name: string, base64: string): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name, { type: 'application/pdf' });
}

/** Hands a finished PDF to the app, which shows the share sheet (iPhone) or a save panel (Mac). */
export function nativeShare(bytes: Uint8Array, name: string): void {
  post('share', { name, base64: toBase64(bytes) });
}

/** Hands a link to the app's share sheet (iPhone) or sharing menu (Mac). */
export function nativeShareLink(url: string, title: string): void {
  post('shareLink', { url, title });
}

export function nativePrint(bytes: Uint8Array): void {
  post('print', { base64: toBase64(bytes) });
}

/**
 * What an opening document is doing, e.g. "Reading scan… 2/3" while scanned pages are read. The app covers
 * the page with its own screens, so it shows this text in its busy view. null clears it (open done or failed).
 */
export function nativeProgress(text: string | null): void {
  post('progress', { text });
}
