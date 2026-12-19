/**
 * How one of the PDF's own form fields looks on screen. Kept to what the download draws
 * (src/engine/exportPdf.ts), so a field reads the same before and after Download.
 */
import type { FormWidget } from '../engine/types';

/** Text size for a field whose /DA asks for auto size; the download uses the same (AUTO_TEXT in exportPdf.ts). */
const AUTO_TEXT = 11;

/** Check box names whose boxes stand for different answers, such as a Yes box and a No box. */
const pickedGroups = new WeakMap<FormWidget[], Set<string>>();

function picksOne(widgets: FormWidget[], name: string): boolean {
  let names = pickedGroups.get(widgets);
  if (!names) {
    const values = new Map<string, Set<string | undefined>>();
    for (const w of widgets) if (w.type === 'checkbox') (values.get(w.name) ?? values.set(w.name, new Set()).get(w.name)!).add(w.exportValue);
    names = new Set([...values].filter(([, v]) => v.size > 1).map(([n]) => n));
    pickedGroups.set(widgets, names);
  }
  return names.has(name);
}

/**
 * Whether a check box shows ticked for the field's value. In a Yes/No pair only the box whose own
 * value was picked is ticked; a lone box is ticked by any value but empty or Off.
 */
export function boxChecked(w: FormWidget, value: string, widgets: FormWidget[]): boolean {
  if (picksOne(widgets, w.name)) return value === w.exportValue;
  return value !== '' && value !== 'Off';
}

/** The field's value after the box is ticked or cleared. Ticking one box of a pair picks it, which clears the other. */
export function boxValue(w: FormWidget, checked: boolean, widgets: FormWidget[]): string {
  if (!checked) return '';
  return picksOne(widgets, w.name) && w.exportValue ? w.exportValue : 'true';
}

/** Text size in points: the field's own size, never taller than its box, or auto size (11pt, or 72% of a short box). */
export function widgetFontSize(w: FormWidget): number {
  if (w.fontSize) return Math.min(w.fontSize, w.rect.h);
  return Math.min(AUTO_TEXT, w.rect.h * 0.72);
}

/** The field's text colour and its own frame and fill, as the download paints them. */
export function widgetLook(w: FormWidget): { color: string; borderColor?: string; borderWidth: number; background?: string } {
  return { color: w.color ?? '#0d0d12', borderColor: w.borderColor, borderWidth: w.borderColor ? (w.borderWidth ?? 1) : 0, background: w.background };
}
