/**
 * The end of a Step by step pass (src/ui/Guide.tsx): what was filled and skipped, whether to save the answers
 * for Auto-fill (on unless turned off; kept as the guide goes), a second pass through the skipped blanks,
 * Download, Close, and Back to the last step.
 */
import type { Ref } from 'react';
import { Icon } from './Icons';

interface Props {
  /** The first button, which takes focus so the keyboard goes away and Enter presses it. */
  primary: Ref<HTMLButtonElement>;
  answered: number;
  /** Blanks skipped in this pass and still empty. */
  skipped: number;
  onAgain: () => void;
  onDownload: () => void;
  onClose: () => void;
  /** Back to the last step; absent when the pass had none. */
  onBack?: () => void;
  /** Answers Auto-fill does not give yet (src/ui/learn.ts), and whether they are saved as the guide goes; absent when none. */
  save?: { count: number; on: boolean; set: (on: boolean) => void };
}

export function GuideEnd({ primary, answered, skipped, onAgain, onDownload, onClose, onBack, save }: Props) {
  const counts = answered || skipped ? [`${answered} filled`, skipped && `${skipped} skipped`].filter(Boolean).join(' · ') : 'Nothing left to fill';
  return (
    <div className="guide-end">
      <span className="guide-done-mark" aria-hidden="true">
        <Icon name="check" size={30} />
      </span>
      <h2 className="guide-done">Done</h2>
      <p className="guide-counts">{counts}</p>
      {save && (
        <label className="guide-save">
          <input type="checkbox" checked={save.on} onChange={(e) => save.set(e.target.checked)} />
          <span className="guide-save-box" aria-hidden="true">
            <Icon name="check" size={16} />
          </span>
          Save {save.count} answer{save.count === 1 ? '' : 's'} for Auto-fill
        </label>
      )}
      <div className="guide-end-actions">
        {skipped > 0 && (
          <button ref={primary} type="button" className="button button-ink guide-big" onClick={onAgain}>
            Go through skipped
          </button>
        )}
        <button ref={skipped ? undefined : primary} type="button" className="button button-ink guide-big" onClick={onDownload}>
          <Icon name="download" size={20} />
          Download
        </button>
        <button type="button" className="button button-quiet guide-big" onClick={onClose}>
          Close
        </button>
        {onBack && (
          <button type="button" className="link guide-back" onClick={onBack}>
            Back
          </button>
        )}
      </div>
    </div>
  );
}
