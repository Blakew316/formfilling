/**
 * The side panel: saved details that feed Auto-fill, signature and initials,
 * and the tools for placing things by hand. On phones it is a sheet over a dim layer (SidebarScrim);
 * a tap on the layer, or Close in the sheet's top row, puts it away without reaching the page.
 */
import type { ReactNode } from 'react';
import { isOthersFor, ownerOf } from '../engine/autofill';
import { openBlanks } from '../engine/blanks';
import { DETAIL_SECTIONS } from '../engine/details';
import type { DateFormat, Profile } from '../engine/profile';
import { formatDate } from '../engine/profile';
import type { Tool } from '../state/editor';
import { useWorkspace } from './context';
import { Icon, type IconName } from './Icons';
import { ProfileSwitch } from './ProfileSwitch';
import { MarkupTools } from './MarkupTools';
import { useBackdrop } from './useBackdrop';


/** Said for an XFA-only form (OpenDocument.xfaOnly): in the panel, and over the page where the panel is not in view. */
export const XFA_LINE = 'XFA form: its fields can’t be read here. Print it to PDF in Adobe Reader, then open that file.';

const TOOLS: { tool: Tool; label: string; icon: IconName }[] = [
  { tool: 'signature', label: 'Signature', icon: 'signature' },
  { tool: 'initials', label: 'Initials', icon: 'initials' },
  { tool: 'text', label: 'Text', icon: 'text' },
  { tool: 'date', label: 'Date', icon: 'calendar' },
  { tool: 'check', label: 'Check', icon: 'check' },
];

interface Props {
  top: ReactNode;
  onAutofill: () => void;
  /** Places saved initials on every page that has none yet. */
  onInitialAll?: () => void;
  onNext: () => void;
  /** Opens Step by step (src/ui/Guide.tsx); absent when it has nothing to ask for. */
  onGuide?: () => void;
  onForget: () => void;
  open: boolean;
  onClose: () => void;
}

export function Sidebar({ top, onAutofill, onInitialAll, onNext, onGuide, onForget, open, onClose }: Props) {
  const { doc, state, dispatch, saved, updateSaved, requestInk } = useWorkspace();
  const profile = saved.profile;
  const setProfile = (patch: Partial<Profile>) => updateSaved({ profile: { ...profile, ...patch } });
  const answerCount = Object.keys(saved.answers ?? {}).length;

  const mine = doc.fields.filter((f) => f.kind !== 'check' && ownerOf(f, doc.blocks, profile) !== 'other');
  // The same count the check before export lists: skipped blanks are not left.
  const left = openBlanks({ fields: doc.fields, items: state.present.items, skipped: state.present.skipped, isOthers: isOthersFor(doc.blocks, profile) }).length;
  // Nothing to fill: the Text tool, then a tap where the words go (the hint at the bottom says so).
  const none = mine.length === 0 && doc.widgets.length === 0;
  const today = new Date();

  const pick = (tool: Tool) => {
    if ((tool === 'signature' || tool === 'initials') && !saved[tool]) {
      // Once the ink is saved the tool is ready; the panel gets out of the way, as below.
      requestInk(tool, () => {
        dispatch({ type: 'tool', tool });
        onClose();
      });
      return;
    }
    dispatch({ type: 'tool', tool: state.tool === tool ? null : tool });
    onClose();
  };

  return (
    <aside className={`sidebar${open ? ' is-open' : ''}`} aria-label="Details and tools">
      <span className="sidebar-grip" aria-hidden="true" />
      {top}
      {/* Only this part scrolls: nothing passes under the top block, which would show through its glass. */}
      <div className="side-scroll">
        {doc.sealed && (
          <div className="notice">
            <Icon name="lock" size={16} />
            <p>Digitally sealed PDF. Editing voids the seal.</p>
          </div>
        )}
        {!!doc.password && (
          <div className="notice is-info">
            <Icon name="lock" size={16} />
            <p>Password-protected. Downloads keep the same password; prints don’t need it.</p>
          </div>
        )}
        {doc.xfaOnly && (
          <div className="notice">
            <Icon name="alert" size={16} />
            <p>{XFA_LINE}</p>
          </div>
        )}

        <section className="panel">
          <button className="button button-reactor button-wide" onClick={onAutofill}>
            Auto-fill
          </button>
          {onGuide && (
            <button className="button button-quiet button-wide side-guide" onClick={onGuide}>
              <Icon name="steps" size={18} />
              Step by step
            </button>
          )}
          {/* An XFA-only form says why above; any other page without blanks can still be written on. */}
          {!doc.xfaOnly && (
            <p className="panel-status">
              {none ? 'No blanks found' : left === 0 ? 'All blanks filled' : `${left} of ${mine.length} left`}
              {left > 0 && (
                <button className="link" onClick={onNext}>
                  Next
                </button>
              )}
              {none && (
                <button
                  className="link"
                  onClick={() => {
                    dispatch({ type: 'tool', tool: 'text' });
                    onClose();
                  }}
                >
                  Add text
                </button>
              )}
            </p>
          )}
        </section>

        <section className="panel">
          <h3>Add</h3>
          <div className="tools">
            {TOOLS.map((t) => (
              <button key={t.tool} className={`tool${state.tool === t.tool ? ' is-on' : ''}`} aria-pressed={state.tool === t.tool} onClick={() => pick(t.tool)}>
                <Icon name={t.icon} />
                <span>{t.label}</span>
              </button>
            ))}
          </div>
          <MarkupTools pick={pick} />
          <div className="inks">
            {(['signature', 'initials'] as const).map((role) => (
              <button key={role} className="ink" onClick={() => requestInk(role)} aria-label={`${saved[role] ? 'Change' : 'Create'} ${role}`}>
                {saved[role] ? <img src={saved[role]!.src} alt="" /> : <span className="ink-empty">{role === 'signature' ? 'Signature' : 'Initials'}</span>}
                <span className="ink-action">{saved[role] ? 'Change' : 'Create'}</span>
              </button>
            ))}
          </div>
          {onInitialAll && (
            <button
              className="button button-quiet button-wide initial-all"
              onClick={() => {
                onInitialAll();
                onClose();
              }}
            >
              <Icon name="initials" size={18} />
              Initial every page
            </button>
          )}
        </section>

        <section className="panel">
          <h3>Details</h3>
          <ProfileSwitch />
          {/* By section, as forms ask for them; the first is open. A closed section says how many it holds. */}
          {DETAIL_SECTIONS.map((section, i) => {
            const count = section.fields.filter((d) => profile[d.key].trim()).length;
            return (
              <details key={section.title} className="detail-group" open={i === 0 || undefined}>
                <summary>
                  {section.title}
                  {count > 0 && <span className="detail-count">{count}</span>}
                </summary>
                <div className="details">
                  {section.fields.map((d) => (
                    <label key={d.key} className={`field${d.half ? ' is-half' : ''}`}>
                      <span>{d.label}</span>
                      <input
                        className="input"
                        type={d.input === 'email' ? 'email' : d.input === 'tel' ? 'tel' : 'text'}
                        inputMode={d.input}
                        autoComplete={d.auto ?? 'off'}
                        value={profile[d.key]}
                        onChange={(e) => setProfile({ [d.key]: e.target.value })}
                      />
                    </label>
                  ))}
                </div>
              </details>
            );
          })}
          <div className="details">
            <label className="field">
              <span>Date style</span>
              <select className="input" value={profile.dateFormat} onChange={(e) => setProfile({ dateFormat: e.target.value as DateFormat })}>
                {(['long', 'us', 'iso'] as const).map((f) => (
                  <option key={f} value={f}>
                    {formatDate(today, f)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="panel-foot">
            Saved on this device{answerCount > 0 && ` · ${answerCount} answer${answerCount === 1 ? '' : 's'}`}
            <button className="link" onClick={onForget}>
              Clear
            </button>
          </p>
        </section>
      </div>
    </aside>
  );
}

/** Phones: the dim layer under the open sheet (app.css). A tap on it puts the sheet away and reaches nothing on the page. */
export function SidebarScrim({ open, onClose }: { open: boolean; onClose: () => void }) {
  const backdrop = useBackdrop(onClose);
  return <div className={`sidebar-scrim${open ? ' is-open' : ''}`} aria-hidden="true" {...backdrop} />;
}
