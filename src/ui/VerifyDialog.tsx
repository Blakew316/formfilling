/**
 * Result of Verify a copy (src/engine/verify.ts): what the file's own signing record says, then what
 * in this library matches it. The wording stays within what each check proves: the record vouches only
 * for itself, while a match with a copy made here does not depend on anything inside the file.
 */
import { useEffect, useRef } from 'react';
import type { LibraryMatch, Verdict } from '../engine/verify';
import { Icon, type IconName } from './Icons';
import { displayName } from './Landing';
import { useBackdrop } from './useBackdrop';
import { useDialogFocus } from './useDialogFocus';

interface Props {
  /** The picked file's name. */
  file: string;
  verdict: Verdict;
  matches: LibraryMatch[];
  onClose: () => void;
}

const WHY = {
  bytes: 'The signed part no longer matches the record.',
  after: 'Edited after the record was added.',
  inside: 'The record’s own update changes the document.',
} as const;

function when(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function matchLine(m: LibraryMatch): string {
  const name = `“${displayName(m.name)}”`;
  switch (m.kind) {
    case 'issued':
      return `Filled document matches a copy made here from ${name} · ${when(new Date(m.at).toISOString())}`;
    case 'original':
      return `Original matches ${name} in the library`;
    case 'filled':
      return `Filled document matches ${name} in the library`;
    case 'file':
      return `Same file as ${name} in the library`;
  }
}

function summary(v: Verdict): { tone: 'ok' | 'bad' | 'none'; icon: IconName; title: string; detail?: string } {
  switch (v.status) {
    case 'unchanged': {
      const r = v.record;
      const date = r.signed ? `Signed ${when(r.signed)}` : r.prepared ? `Prepared ${when(r.prepared)}` : undefined;
      return { tone: 'ok', icon: 'seal', title: 'Unchanged since signing', detail: [r.name && displayName(r.name), date].filter(Boolean).join(' · ') };
    }
    case 'changed':
      return { tone: 'bad', icon: 'alert', title: 'Changed after signing', detail: [v.record.name && displayName(v.record.name), WHY[v.why]].filter(Boolean).join(' · ') };
    case 'none':
      return { tone: 'none', icon: 'seal', title: 'No signing record' };
    case 'locked':
      return { tone: 'none', icon: 'lock', title: 'Can’t check', detail: 'Password-protected copies can’t be checked.' };
    case 'unreadable':
      return { tone: 'none', icon: 'alert', title: 'Can’t read this file', detail: 'Not a PDF, or damaged.' };
  }
}

export function VerifyDialog({ file, verdict, matches, onClose }: Props) {
  const done = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box);
  const backdrop = useBackdrop(onClose);
  useEffect(() => {
    done.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const s = summary(verdict);
  const checked = verdict.status !== 'locked' && verdict.status !== 'unreadable';
  const hasRecord = verdict.status === 'unchanged' || verdict.status === 'changed';
  return (
    <div className="scrim scrim-sheet scrim-page" {...backdrop}>
      <div ref={box} tabIndex={-1} className="dialog dialog-narrow" role="dialog" aria-modal="true" aria-labelledby="verify-title">
        <header className="dialog-head">
          <h2 id="verify-title">
            <Icon name="seal" size={18} /> Verify
          </h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <p className="dialog-sub" title={file}>
          {file}
        </p>
        <div className={`verify-result is-${s.tone}`} role="status">
          <Icon name={s.icon} size={22} />
          <div>
            <strong>{s.title}</strong>
            {s.detail && <span>{s.detail}</span>}
          </div>
        </div>
        {checked && (
          <ul className="verify-lines">
            {matches.length ? matches.map((m) => <li key={m.kind}>{matchLine(m)}</li>) : <li>No match in this library</li>}
          </ul>
        )}
        {hasRecord && (
          <p className="verify-note">
            This checks the file against the record inside it. A forged copy with a new record would pass too. Only a match with a copy made here rules that out.
          </p>
        )}
        <footer className="dialog-foot dialog-foot-end">
          <button ref={done} type="button" className="button button-ink" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
