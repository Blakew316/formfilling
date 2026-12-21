/**
 * Step by step on one of the PDF's own form fields (src/ui/widgetSteps.ts), for the guide (src/ui/Guide.tsx) and the
 * ring on the page (src/ui/GuideSpot.tsx): the step's words, read from the print round the field once its page's
 * lines are in (src/ui/widgetTitle.ts), the answer its box starts with, and whether it holds an answer. A printed
 * blank's step gets null, and the guide keeps its own code for those.
 */
import { useMemo } from 'react';
import type { Field } from '../engine/types';
import { useWorkspace } from './context';
import { usePageLines } from './printedLines';
import { isAnswered, isTypedStep, typedPrefill } from './widgetAnswers';
import { pageRects, widgetStepById, type WidgetStep } from './widgetSteps';
import { stepWords, type StepWords } from './widgetTitle';

export interface WidgetStepView {
  step: WidgetStep;
  /** Title, line over it, options' words; title '' while the page's words it waits on are read. */
  words: StepWords;
  /** Answered by typing (one field, or the parts of one answer), not with buttons. */
  typed: boolean;
  /** What the guide's box starts with: the answer the fields hold, else the saved detail a field of its kind asks for. */
  start: string;
  /** Holds an answer: text in its fields, a box ticked, an option picked, ink on a signature field. */
  answered: boolean;
}

/** The words for a widget step, or null for none: read again when its page's lines come in. */
export function useStepWords(step: WidgetStep | undefined): StepWords | null {
  const { doc } = useWorkspace();
  const lines = usePageLines(doc.proxy, step?.field.page);
  return useMemo(() => {
    if (!step) return null;
    const others = pageRects(doc.widgets, step.field.page);
    // A later answer of a row of several is numbered under the first one's title (same row, so the same page).
    const head = step.run && step.run.index > 0 ? widgetStepById(doc.widgets, step.run.head) : undefined;
    return stepWords(step, lines, others, head ? stepWords(head, lines, others) : null);
  }, [step, lines, doc.widgets]);
}

/** The step shown as the guide shows it, when it is a form field's; null for a printed blank or none. */
export function useWidgetStep(field: Field | null): WidgetStepView | null {
  const { doc, state, saved } = useWorkspace();
  const step = widgetStepById(doc.widgets, field?.id);
  const words = useStepWords(step);
  const { formValues, items } = state.present;
  const profile = saved.profile;
  return useMemo(() => {
    if (!step || !words) return null;
    const typed = isTypedStep(step);
    return { step, words, typed, start: typed ? typedPrefill(step, formValues, profile, new Date()) : '', answered: isAnswered(step, formValues, items, doc.widgets) };
  }, [step, words, formValues, items, profile, doc.widgets]);
}
