/**
 * Asks for the password of a protected PDF. The password stays in memory for this visit only;
 * it is never saved with the document.
 */
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icons';
import { displayName } from './Landing';
import { useBackdrop } from './useBackdrop';
import { useDialogFocus } from './useDialogFocus';

interface Props {
  name: string;
  /** The previous attempt was wrong. */
  retry: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}

export function PasswordDialog({ name, retry, onSubmit, onCancel }: Props) {
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLFormElement>(null);
  useDialogFocus(box);
  const backdrop = useBackdrop(onCancel);

  useEffect(() => {
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="scrim" {...backdrop}>
      <form
        ref={box}
        tabIndex={-1}
        className="dialog dialog-narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pw-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (value) onSubmit(value);
        }}
      >
        <header className="dialog-head">
          <h2 id="pw-title">
            <Icon name="lock" size={18} /> Password
          </h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onCancel}>
            <Icon name="close" />
          </button>
        </header>
        <p className="dialog-sub" title={name}>
          {displayName(name)}
        </p>
        <input
          ref={input}
          className={`input${retry ? ' is-wrong' : ''}`}
          type="password"
          autoComplete="off"
          aria-label="Password"
          aria-invalid={retry || undefined}
          aria-describedby={retry ? 'pw-error' : undefined}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {retry && (
          <p id="pw-error" className="dialog-error" role="alert">
            Wrong password
          </p>
        )}
        <footer className="dialog-foot dialog-foot-end">
          <button type="button" className="button button-quiet" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="button button-ink" disabled={!value}>
            Open
          </button>
        </footer>
      </form>
    </div>
  );
}
