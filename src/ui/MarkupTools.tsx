/**
 * Contract markup tools (strike, highlight, whiteout, redact, pen) and the pen colour, laid out
 * as a second row of the side panel's tool tiles.
 */
import type { Tool } from '../state/editor';
import type { InkId } from '../state/storage';
import { useWorkspace } from './context';
import { Icon, type IconName } from './Icons';
import { INK_COLORS } from './ink';
import { useInk } from './inkColor';

const MARKUP: { tool: Tool; label: string; icon: IconName; title?: string }[] = [
  { tool: 'strike', label: 'Strike', icon: 'strike' },
  { tool: 'highlight', label: 'Highlight', icon: 'highlight' },
  { tool: 'whiteout', label: 'Whiteout', icon: 'whiteout' },
  { tool: 'redact', label: 'Redact', icon: 'redact', title: 'Removes what’s under the box. The page exports as an image, without selectable text.' },
  { tool: 'pen', label: 'Pen', icon: 'pen' },
];

export function MarkupTools({ pick }: { pick: (tool: Tool) => void }) {
  const { state } = useWorkspace();
  const { ink, setInk } = useInk();
  return (
    <div className="tools tools-markup">
      {MARKUP.map((t) => (
        <button key={t.tool} className={`tool${state.tool === t.tool ? ' is-on' : ''}`} aria-pressed={state.tool === t.tool} title={t.title} onClick={() => pick(t.tool)}>
          <Icon name={t.icon} />
          <span>{t.label}</span>
        </button>
      ))}
      <div className="tool tool-ink" role="radiogroup" aria-label="Ink">
        <div className="tool-ink-dots">
          {INK_COLORS.map((c) => (
            <button
              key={c.id}
              role="radio"
              aria-checked={ink === c.id}
              aria-label={`${c.label} ink`}
              title={`${c.label} ink`}
              className={ink === c.id ? 'is-on' : ''}
              style={{ background: c.value }}
              onClick={() => void setInk(c.id as InkId)}
            />
          ))}
        </div>
        <span>Ink</span>
      </div>
    </div>
  );
}
