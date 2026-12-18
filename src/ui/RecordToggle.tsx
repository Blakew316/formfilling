/** Switch for the signing record page added to downloads and prints. One setting for the editor and the document list. */
import { useRecordEnabled } from './recordSetting';

export function RecordToggle({ sealed = false }: { sealed?: boolean }) {
  const [on, set] = useRecordEnabled();
  return (
    <label className={`switch${sealed ? ' is-disabled' : ''}`} title={sealed ? 'Not added to digitally sealed PDFs' : 'Adds a page listing signers, times and SHA-256 fingerprints'}>
      <input type="checkbox" role="switch" checked={on && !sealed} disabled={sealed} onChange={(e) => set(e.target.checked)} />
      <span className="switch-track" aria-hidden="true" />
      <span className="switch-label">
        Signing record
        {sealed && <em>Off for sealed PDFs</em>}
      </span>
    </label>
  );
}
