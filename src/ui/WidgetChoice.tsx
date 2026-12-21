/**
 * The options of a choice on one of the PDF's own form fields (a radio group, boxes for one question, a list; see
 * src/ui/widgetSteps.ts) as Step by step's buttons: two short ones side by side, as Yes and No are, more in a list
 * that scrolls past four, and a long list of one answer in the phone's own picker. Each option is named by its own
 * printed words (src/ui/widgetTitle.ts). What a press does, going on or checking another, is the guide's (Guide.tsx).
 */
import type { Ref } from 'react';
import { useWorkspace } from './context';
import { isPicked } from './widgetAnswers';
import type { WidgetOption } from './widgetSteps';
import type { WidgetStepView } from './useWidgetStep';
import '../styles/widgetGuide.css';

/** Past this many options a single answer is picked from the phone's own list instead of buttons. */
const BUTTONS_MAX = 8;
/** Two options this short sit side by side. */
const SIDE_BY_SIDE = 12;

interface Props {
  view: WidgetStepView;
  values: Readonly<Record<string, string>>;
  /** The first option's button, focused as the step comes up (the guide's primary button). */
  primary: Ref<HTMLButtonElement>;
  onPick: (option: WidgetOption) => void;
}

export function WidgetChoice({ view, values, primary, onPick }: Props) {
  const { doc } = useWorkspace();
  const { step, words } = view;
  const options = step.options ?? [];
  const on = options.map((o) => isPicked(step, o, values, doc.widgets));
  const name = (i: number) => words.options[i] ?? '';

  if (options.length > BUTTONS_MAX && !step.multi) {
    const at = on.indexOf(true);
    return (
      <select className="guide-input guide-select" aria-labelledby="guide-label" value={at < 0 ? '' : String(at)} onChange={(e) => e.target.value && onPick(options[Number(e.target.value)])}>
        <option value="" disabled />
        {options.map((_, i) => (
          <option key={i} value={String(i)}>
            {name(i)}
          </option>
        ))}
      </select>
    );
  }

  const side = options.length <= 2 && options.every((_, i) => name(i).length <= SIDE_BY_SIDE);
  return (
    <div className={side ? 'guide-choice' : 'guide-options'} role="group" aria-labelledby="guide-label">
      {options.map((o, i) => (
        <button key={i} ref={i === 0 ? primary : undefined} type="button" className={`button button-quiet guide-big${on[i] ? ' is-on' : ''}`} aria-pressed={on[i]} onClick={() => onPick(o)}>
          {side ? name(i) : <span className="guide-option-text">{name(i)}</span>}
        </button>
      ))}
    </div>
  );
}
