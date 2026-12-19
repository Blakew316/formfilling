/**
 * "Sent" as a dialog, for the native app: its library is drawn by the app, which hides the start screen's own Sent
 * list, so the app asks the page for this instead (showSent in src/native/useNative.ts).
 */
import { useEffect } from 'react';
import { Icon } from '../ui/Icons';
import { SentList } from './SentList';
import type { SendRecord } from './flow';
import type { Sends } from './useSends';

interface Props {
  sends: SendRecord[];
  docIds: Set<string>;
  onOpen: (id: string) => void;
  onRevoke: Sends['revoke'];
  onRemove: Sends['remove'];
  onClose: () => void;
}

export function SentDialog({ sends, onClose, ...list }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="scrim scrim-sheet scrim-page" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="sent-title">
        <header className="dialog-head">
          <h2 id="sent-title">Sent</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>
        {sends.length ? <SentList sends={sends} {...list} bare /> : <p className="dialog-sub">Nothing sent.</p>}
      </div>
    </div>
  );
}
