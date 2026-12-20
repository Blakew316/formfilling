/**
 * One of the PDF's own form fields on the page (src/ui/PageView.tsx): an input of its kind over the field's box,
 * holding the editor's form values (Content.formValues), which the download writes into the PDF. While Step by step
 * is on the field's step (src/ui/widgetSteps.ts) the answer being typed in the guide shows in it as it will be
 * written, the guide's other fields step back, and a tap goes to the field's step (src/styles/widgetGuide.css). A
 * signature field draws nothing here: the page shows it as a signature blank, signed as a printed one is.
 */
import type { CSSProperties } from 'react';
import { joinChoice, splitChoice } from '../engine/choice';
import { fitCells } from '../engine/template';
import type { FormWidget } from '../engine/types';
import { useWorkspace } from './context';
import { useGuideFocus } from './guideFocus';
import { boxChecked, boxValue, widgetFontSize, widgetLook } from './widgetLook';
import { stepIdOf } from './widgetSteps';
import '../styles/widgetGuide.css';

export function WidgetView({ widget }: { widget: FormWidget }) {
  const { doc, state, dispatch, zoom, guide } = useWorkspace();
  const step = stepIdOf(doc.widgets, widget.id);
  const current = useGuideFocus(guide?.focus, (f) => !!step && f.id === step);
  // The answer being typed for this field's step, shown until Next writes it.
  const live = useGuideFocus(guide?.focus, (f) => (f.values && f.id === step ? f.values[widget.name] : undefined));
  if (widget.type === 'signature') return null;
  const value = live ?? state.present.formValues[widget.name] ?? widget.value;
  const set = (next: string) =>
    dispatch({
      type: 'edit',
      coalesce: `form:${widget.name}`,
      update: (c) => ({ ...c, formValues: { ...c.formValues, [widget.name]: next } }),
    });
  const look = widgetLook(widget);
  // pdf.js draws a read-only text field's own picture on the page; the box on top only names it.
  const locked = !!widget.readOnly && widget.type === 'text';
  const style: CSSProperties = {
    left: widget.rect.x * zoom,
    top: widget.rect.y * zoom,
    width: widget.rect.w * zoom,
    height: widget.rect.h * zoom,
    fontSize: widgetFontSize(widget) * zoom,
    color: locked ? 'transparent' : look.color,
    ...(!locked && { backgroundColor: look.background, border: look.borderWidth ? `${look.borderWidth * zoom}px solid ${look.borderColor}` : undefined }),
  };
  const common = {
    id: `widget-${widget.id}`,
    className: `widget widget-${widget.type}${locked ? ' is-locked' : ''}${current ? ' is-current' : ''}`,
    style,
    'aria-label': widget.label || widget.name,
    disabled: widget.readOnly,
  };

  if (widget.type === 'checkbox') {
    return <input type="checkbox" {...common} checked={boxChecked(widget, value, doc.widgets)} onChange={(e) => set(boxValue(widget, e.target.checked))} />;
  }
  if (widget.type === 'radio') {
    return <input type="radio" {...common} name={widget.name} checked={value === widget.exportValue} onChange={() => set(widget.exportValue ?? '')} />;
  }
  if (widget.type === 'select' && widget.multiple) {
    return (
      <select
        {...common}
        multiple
        value={splitChoice(value)}
        onChange={(e) => set(joinChoice(Array.from(e.target.selectedOptions, (o) => o.value)))}
      >
        {widget.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (widget.type === 'select') {
    return (
      <select {...common} value={value} onChange={(e) => set(e.target.value)}>
        <option value="" />
        {/* A typed-in value from an editable dropdown, which is not one of the options. */}
        {value && !widget.options?.some((o) => o.value === value) && <option value={value}>{value}</option>}
        {widget.options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (widget.multiline) return <textarea {...common} value={value} maxLength={widget.maxLength} onChange={(e) => set(e.target.value)} />;
  if (widget.comb && widget.maxLength) {
    // One character per printed cell: each digit is spaced to the centre of its cell, and a pasted
    // value with separators ("123-45-6789") is fitted to the cells.
    const cell = (widget.rect.w * zoom) / widget.maxLength;
    const comb = { ...style, padding: 0, paddingLeft: `calc((${cell}px - 1ch) / 2)`, letterSpacing: `calc(${cell}px - 1ch)` };
    return <input type="text" {...common} style={comb} value={value} onChange={(e) => set(fitCells(e.target.value, widget.maxLength!))} />;
  }
  return <input type="text" {...common} value={value} maxLength={widget.maxLength} onChange={(e) => set(e.target.value)} />;
}
