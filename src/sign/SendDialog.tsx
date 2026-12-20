/**
 * "Send for signature" in the editor. The owner checks which empty blanks are the partner's
 * (preset by the other-party rule, src/sign/blanks.ts), and gets a link to send them. The document
 * goes as the normal export draws it, sealed with a key that exists only in the link.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Profile } from '../engine/profile';
import { isNative, nativeShareLink } from '../native/bridge';
import type { Content } from '../state/editor';
import { listDocs } from '../state/library';
import { withPlaces } from '../state/places';
import type { OpenDocument } from '../ui/context';
import { Icon } from '../ui/Icons';
import { displayName } from '../ui/Landing';
import { finishedPdf } from '../ui/output';
import { useBackdrop } from '../ui/useBackdrop';
import { useDialogFocus } from '../ui/useDialogFocus';
import { defaultApi, revokeLink, SignApiError } from './api';
import { blankLabel, sendCandidates } from './blanks';
import { createSend } from './flow';
import { linkBase } from './link';
import { putSend } from './sendStore';
import { SENDS_CHANGED } from './useSends';
import './sign.css';

interface Props {
  doc: OpenDocument;
  content: Content;
  profile: Profile;
  onClose: () => void;
}

/** The relay's package limit, less room for the blank list and the seal. */
const MAX_PDF = 25 * 1024 * 1024 - 256 * 1024;

function failure(error: unknown): string {
  if (error instanceof SignApiError) {
    if (error.status === 0) return 'Offline. Try again.';
    if (error.status === 413) return 'Too large to send (25 MB limit).';
    if (error.status === 429) return 'Too many links this hour. Try later.';
    return 'Couldn’t create the link. Try again.';
  }
  return error instanceof Error && error.message ? error.message : 'Couldn’t create the link.';
}

export default function SendDialog({ doc, content, profile, onClose }: Props) {
  const { blanks, preset } = useMemo(() => sendCandidates(doc, content, profile), [doc, content, profile]);
  const [picked, setPicked] = useState(() => new Set(preset));
  const [name, setName] = useState(profile.fullName.trim());
  const [company, setCompany] = useState(profile.company.trim());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ link: string; expires: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const title = `Sign: ${displayName(doc.name)}`;
  const canShare = isNative() || typeof navigator.share === 'function';
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box);
  const backdrop = useBackdrop(() => !busy && onClose());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const pages = useMemo(() => {
    const out = new Map<number, typeof blanks>();
    for (const b of blanks) out.set(b.page, [...(out.get(b.page) ?? []), b]);
    return [...out];
  }, [blanks]);

  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const create = async () => {
    setBusy(true);
    setError(null);
    const api = defaultApi();
    try {
      const pdf = await finishedPdf(doc.bytes, doc.pages, content, { password: doc.password, widgets: doc.widgets, fields: doc.fields });
      if (pdf.length > MAX_PDF) throw new Error('Too large to send (25 MB limit).');
      const saved = (await listDocs()).find((d) => d.id === doc.id);
      const { record, link } = await createSend(
        api,
        {
          docId: doc.id,
          name: doc.name,
          bytes: doc.bytes,
          // Kept for the signed copy with the places of its blanks, so it opens as it was sent (src/state/places.ts).
          content: withPlaces(content, doc.fields),
          pages: doc.pages.length,
          locked: saved?.locked,
          thumb: saved?.thumb,
          pdf,
          blanks: blanks.filter((b) => picked.has(b.id)),
          sender: { name: name.trim(), company: company.trim() },
          now: Date.now(),
        },
        linkBase(),
      );
      try {
        await putSend(record);
      } catch {
        // Without the record the signature could never come back; the link is taken down again.
        await revokeLink(api, record.id, record.owner).catch(() => undefined);
        throw new Error('Couldn’t save the link in this browser.');
      }
      window.dispatchEvent(new Event(SENDS_CHANGED));
      setResult({ link, expires: record.expiresAt });
    } catch (cause) {
      setError(failure(cause));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Couldn’t copy. Select the link and copy it.');
    }
  };

  const share = () => {
    if (!result) return;
    if (isNative()) nativeShareLink(result.link, title);
    else navigator.share({ title, url: result.link }).catch(() => undefined);
  };

  return (
    <div className="scrim" {...backdrop}>
      <div ref={box} tabIndex={-1} className="dialog send" role="dialog" aria-modal="true" aria-label="Send for signature">
        <header className="dialog-head">
          <h2>
            <Icon name="send" size={20} />
            {result ? 'Link ready' : 'Send for signature'}
          </h2>
          <button className="icon-button" aria-label="Close" disabled={busy} onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <p className="dialog-sub" title={doc.name}>
          {displayName(doc.name)}
        </p>

        {result ? (
          <>
            <div className="send-link">
              <input className="input" readOnly value={result.link} aria-label="Link" onFocus={(e) => e.currentTarget.select()} />
              <button className="button button-ink" onClick={copy}>
                <Icon name={copied ? 'check' : 'copy'} size={18} />
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="send-note">
              One signature. Expires {new Date(result.expires).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}. The signed copy comes back to Documents.
            </p>
            {error && <p className="dialog-error">{error}</p>}
            <footer className="dialog-foot dialog-foot-end">
              {canShare && (
                <button className="button button-quiet" onClick={share}>
                  <Icon name="share" size={18} />
                  Share
                </button>
              )}
              <button className="button button-ink" onClick={onClose}>
                Done
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="details send-from">
              <label className="field is-half">
                <span>From</span>
                <input className="input" value={name} placeholder="Your name" onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="field is-half">
                <span>Company</span>
                <input className="input" value={company} placeholder="Optional" onChange={(e) => setCompany(e.target.value)} />
              </label>
            </div>
            <div className="send-head">
              <h3>Their blanks</h3>
              <span>
                {picked.size} of {blanks.length}
              </span>
            </div>
            {blanks.length === 0 ? (
              <p className="send-empty">No empty blanks left to send.</p>
            ) : (
              <div className="send-blanks">
                {pages.map(([page, list]) => (
                  <div key={page} className="send-page">
                    <span className="send-page-title">Page {page + 1}</span>
                    {list.map((b) => (
                      <label key={b.id} className={`send-blank${picked.has(b.id) ? ' is-on' : ''}`}>
                        <input type="checkbox" checked={picked.has(b.id)} onChange={() => toggle(b.id)} />
                        <span className="send-box" aria-hidden="true">
                          <Icon name="check" size={14} />
                        </span>
                        <span className="send-blank-label">{blankLabel(b)}</span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            )}
            {error && <p className="dialog-error">{error}</p>}
            <footer className="dialog-foot">
              <span className="send-note">Encrypted in this browser. Expires in 14 days.</span>
              <button className="button button-ink" disabled={busy || picked.size === 0} onClick={create}>
                {busy ? 'Creating…' : 'Create link'}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
