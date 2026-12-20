/**
 * The check before Download, Print, Share and Send: a compact sheet listing the person's own blanks that
 * are still empty (src/engine/blanks.ts), and answers too long for their blank (src/ui/fit.ts), which
 * would print over the words after it. A row goes to its blank, or opens its answer for shortening; ×
 * skips an empty blank, so it is no longer listed. Fill closes the sheet (in the library it opens the
 * document); Shorten, when only long answers are listed, opens the first; the other button goes ahead anyway.
 */
import { useEffect, useRef } from 'react';
import type { OpenBlank } from '../engine/blanks';
import { Icon } from './Icons';
import { useBackdrop } from './useBackdrop';
import { useDialogFocus } from './useDialogFocus';

interface Props {
  blanks: OpenBlank[];
  /** Blanks whose answers are too long for them. */
  long?: OpenBlank[];
  mode: 'download' | 'print' | 'send';
  /** Goes to a blank, or to a long answer to shorten it (closes the sheet). */
  onGo: (blank: OpenBlank) => void;
  /** Leaves a blank empty on purpose; absent where skipping is not offered. */
  onSkip?: (blank: OpenBlank) => void;
  onFill: () => void;
  onProceed: () => void;
  /** Close, Escape and a tap outside; Fill when absent. */
  onClose?: () => void;
}

export function BlankCheck({ blanks, long = [], mode, onGo, onSkip, onFill, onProceed, onClose }: Props) {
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
  const backdrop = useBackdrop(() => dismiss.current());
  useEffect(() => {
    fill.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && dismiss.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const verb = mode === 'print' ? 'Print' : mode === 'send' ? 'Send' : 'Export';
  const title = [blanks.length && `${blanks.length} left`, long.length && `${long.length} too long`].filter(Boolean).join(' · ') || 'None left';
  const any = blanks.length + long.length > 0;
  return (
    <div className="scrim scrim-sheet" {...backdrop}>
      <div ref={box} tabIndex={-1} className="dialog dialog-narrow blanks" role="dialog" aria-modal="true" aria-labelledby="blanks-title">
        <header className="dialog-head">
          <h2 id="blanks-title">{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={() => dismiss.current()}>
            <Icon name="close" />
          </button>
        </header>
        {/* Listed first: these would print badly, the empty blanks only stay empty. */}
        {long.length > 0 && (
          <>
            <p className="blanks-long">{long.length === 1 ? '1 answer too long for its blank' : `${long.length} answers too long for their blanks`}</p>
            <ul className={`blanks-list blanks-list-long${blanks.length ? ' is-capped' : ''}`}>
              {long.map((b) => (
                <li key={b.id}>
                  <button type="button" className="blanks-row" onClick={() => onGo(b)}>
                    <span className="blanks-label">{b.label}</span>
                    <span className="blanks-page"> · p{b.page + 1}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {blanks.length > 0 && long.length > 0 && <p className="blanks-left">{blanks.length === 1 ? '1 blank left' : `${blanks.length} blanks left`}</p>}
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
            {any ? `${verb} anyway` : verb}
          </button>
          <button ref={fill} type="button" className="button button-ink" onClick={blanks.length || !long.length ? onFill : () => onGo(long[0])}>
            {blanks.length || !long.length ? 'Fill' : 'Shorten'}
          </button>
        </footer>
      </div>
    </div>
  );
}
