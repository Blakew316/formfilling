/**
 * "Sent" on the start screen: each link sent for signature, newest first, with its state.
 * Waiting links can be copied again or revoked; a signed one opens its signed copy.
 */
import { useState } from 'react';
import { isNative, nativeShareLink } from '../native/bridge';
import { Icon } from '../ui/Icons';
import { displayName } from '../ui/Landing';
import type { SendRecord } from './flow';
import { linkOf } from './flow';
import { linkBase } from './link';
import type { Sends } from './useSends';
import './sign.css';

interface Props {
  sends: SendRecord[];
  /** Ids of documents still in the library, so Open only shows for a signed copy that exists. */
  docIds: Set<string>;
  onOpen: (id: string) => void;
  onRevoke: Sends['revoke'];
  onRemove: Sends['remove'];
  /** Leaves out the "Sent" heading, for a dialog that has its own (SentDialog). */
  bare?: boolean;
}

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function meta(s: SendRecord): string {
  switch (s.state) {
    case 'waiting':
      return `Sent ${day(s.sentAt)} · expires ${day(s.expiresAt)}`;
    case 'signed':
      return [s.signer, s.signedAt && day(s.signedAt), s.dropped ? `${s.dropped} not applied` : ''].filter(Boolean).join(' · ');
    case 'expired':
      return `Sent ${day(s.sentAt)}`;
    case 'failed':
      return s.error ?? 'Couldn’t read the reply.';
  }
}

const LABEL = { waiting: 'Waiting', signed: 'Signed', expired: 'Expired', failed: 'Failed' } as const;

export function SentList({ sends, docIds, onOpen, onRevoke, onRemove, bare }: Props) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ id: string; text: string } | null>(null);
  if (!sends.length) return null;

  const say = (id: string, text: string) => {
    setFlash({ id, text });
    setTimeout(() => setFlash((f) => (f?.id === id && f.text === text ? null : f)), 2500);
  };

  const copy = async (s: SendRecord) => {
    // The app's share sheet has Copy, and Messages and Mail beside it.
    if (isNative()) return nativeShareLink(linkOf(s, linkBase()), displayName(s.name));
    try {
      await navigator.clipboard.writeText(linkOf(s, linkBase()));
      say(s.id, 'Copied');
    } catch {
      say(s.id, 'Couldn’t copy');
    }
  };

  const revoke = async (s: SendRecord) => {
    setConfirm(null);
    try {
      if ((await onRevoke(s)) === 'signed') say(s.id, 'Already signed');
    } catch {
      say(s.id, 'Offline. Try again.');
    }
  };

  return (
    <section className="shelf sent">
      {!bare && (
        <div className="shelf-head">
          <h2>Sent</h2>
          <span className="shelf-count">{sends.length}</span>
        </div>
      )}
      <ul className="sent-list">
        {sends.map((s) => (
          <li key={s.id} className="sent-row">
            <div className="sent-body">
              <strong title={s.name}>{displayName(s.name)}</strong>
              <span className="tile-meta">{flash?.id === s.id ? flash.text : meta(s)}</span>
            </div>
            <span className={`status sent-state is-${s.state}`}>{LABEL[s.state]}</span>
            <div className="sent-actions">
              {confirm === s.id ? (
                <>
                  <button className="button button-danger" onClick={() => revoke(s)}>
                    Revoke
                  </button>
                  <button className="button button-quiet button-small" onClick={() => setConfirm(null)}>
                    Keep
                  </button>
                </>
              ) : s.state === 'waiting' ? (
                <>
                  <button className="icon-button" aria-label={isNative() ? 'Share link' : 'Copy link'} title={isNative() ? 'Share link' : 'Copy link'} onClick={() => copy(s)}>
                    <Icon name={isNative() ? 'share' : 'copy'} size={18} />
                  </button>
                  <button className="icon-button" aria-label="Revoke" title="Revoke" onClick={() => setConfirm(s.id)}>
                    <Icon name="trash" size={18} />
                  </button>
                </>
              ) : (
                <>
                  {s.state === 'signed' && s.signedDocId && docIds.has(s.signedDocId) && (
                    <button className="button button-quiet button-small" onClick={() => onOpen(s.signedDocId!)}>
                      Open
                    </button>
                  )}
                  <button className="icon-button" aria-label="Remove from list" title="Remove from list" onClick={() => void onRemove(s.id)}>
                    <Icon name="close" size={18} />
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
