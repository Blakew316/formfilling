/**
 * Keyboard focus for a modal dialog: it moves into the dialog when it opens, Tab and Shift+Tab go
 * round inside it instead of reaching the page behind, and it goes back to what opened the dialog
 * when it closes (when that is still on screen and nothing else has taken focus meanwhile).
 */
import { useEffect, useState, type RefObject } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Open dialogs, newest last: only the one on top keeps focus. */
const open: HTMLElement[] = [];

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
}

/**
 * `dialog` is the element with role="dialog"; give it tabIndex={-1} so it can hold focus itself when
 * nothing inside has taken it on opening. A dialog that focuses its own first control keeps doing so.
 */
export function useDialogFocus(dialog: RefObject<HTMLElement | null>): void {
  // Read while rendering, before the dialog or its controls take focus.
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement));

  useEffect(() => {
    const root = dialog.current;
    if (!root) return;
    open.push(root);
    // After the dialog's own effects, which may already have focused a control inside.
    const first = requestAnimationFrame(() => {
      if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || open[open.length - 1] !== root) return;
      const items = focusables(root);
      const at = items.indexOf(document.activeElement as HTMLElement);
      const inside = root.contains(document.activeElement);
      if (!items.length) {
        e.preventDefault();
        root.focus({ preventScroll: true });
      } else if (e.shiftKey && (at <= 0 || !inside)) {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (!e.shiftKey && (at === items.length - 1 || !inside)) {
        e.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      cancelAnimationFrame(first);
      document.removeEventListener('keydown', onKey, true);
      open.splice(open.indexOf(root), 1);
      const now = document.activeElement;
      const lost = !now || now === document.body || !now.isConnected || root.contains(now);
      if (lost && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [dialog, opener]);
}
