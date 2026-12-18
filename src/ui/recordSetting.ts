/**
 * Whether downloads and prints get a signing record page. Off by default; remembered per browser.
 * Components showing the switch stay in step through a window event.
 */
import { useEffect, useState } from 'react';

const KEY = 'suitup.record';
const EVENT = 'suitup:record';

/** The choice made this visit, which holds even where storage is blocked. */
let chosen: boolean | null = null;

export function recordEnabled(): boolean {
  if (chosen !== null) return chosen;
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setRecordEnabled(on: boolean): void {
  chosen = on;
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Not remembered; still applies until the page reloads.
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: on }));
}

export function useRecordEnabled(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(recordEnabled);
  useEffect(() => {
    const sync = (e: Event) => setOn((e as CustomEvent<boolean>).detail);
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, []);
  return [on, setRecordEnabled];
}
