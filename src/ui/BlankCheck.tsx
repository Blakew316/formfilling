/**
 * The check before Download, Print and Share: a compact sheet listing the person's own blanks that are
 * still empty (src/engine/blanks.ts). A row goes to its blank; × skips it, so it is no longer listed.
 * Fill closes the sheet (in the library it opens the document); the other button goes ahead anyway.
 */
import { useEffect, useRef } from 'react';
import type { OpenBlank } from '../engine/blanks';
import { Icon } from './Icons';
import { useDialogFocus } from './useDialogFocus';

interface Props {
  blanks: OpenBlank[];
  mode: 'download' | 'print';
  /** Goes to a blank (closes the sheet). */
  onGo: (blank: OpenBlank) => void;
  /** Leaves a blank empty on purpose; absent where skipping is not offered. */
  onSkip?: (blank: OpenBlank) => void;
  onFill: () => void;
  onProceed: () => void;
  /** Close, Escape and a tap outside; Fill when absent. */
  onClose?: () => void;
}

export function BlankCheck({ blanks, mode, onGo, onSkip, onFill, onProceed, onClose }: Props) {
  const fill = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useDialogFocus(box);
  const skip = (b: OpenBlank, i: number) => {
    onSkip?.(b);
    // The row goes with the button that had focus: focus the × that takes its place, or Fill after the last one.
    requestAnimationFrame(() => {
      const rest = list.current?.querySelectorAll<HTMLElement>('.blanks-skip');
      (rest?.length ? rest[Math.min(i, rest.length - 1)] : fill.current)?.focus();
    });
  };
  const dismiss = useRef(onClose ?? onFill);
  dismiss.current = onClose ?? onFill;
  useEffect(() => {
    fill.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && dismiss.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const verb = mode === 'print' ? 'Print' : 'Export';
  return (
    <div className="scrim scrim-sheet" onPointerDown={(e) => e.target === e.currentTarget && dismiss.current()}>
      <div ref={box} tabIndex={-1} className="dialog dialog-narrow blanks" role="dialog" aria-modal="true" aria-labelledby="blanks-title">
        <header className="dialog-head">
          <h2 id="blanks-title">{blanks.length ? `${blanks.length} left` : 'None left'}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={() => dismiss.current()}>
            <Icon name="close" />
          </button>
        </header>
        {blanks.length > 0 && (
          <ul ref={list} className="blanks-list">
            {blanks.map((b, i) => (
              <li key={b.id}>
                <button type="button" className="blanks-row" onClick={() => onGo(b)}>
                  <span className="blanks-label">{b.label}</span>
                  <span className="blanks-page"> · p{b.page + 1}</span>
                </button>
                {onSkip && (
                  <button type="button" className="icon-button blanks-skip" aria-label={`Skip ${b.label}, page ${b.page + 1}`} title="Skip" onClick={() => skip(b, i)}>
                    <Icon name="close" size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <footer className="dialog-foot dialog-foot-end">
          <button type="button" className="button button-quiet" onClick={onProceed}>
            {blanks.length ? `${verb} anyway` : verb}
          </button>
          <button ref={fill} type="button" className="button button-ink" onClick={onFill}>
            Fill
          </button>
        </footer>
      </div>
    </div>
  );
}
