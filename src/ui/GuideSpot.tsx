/**
 * The blank Step by step is on, marked on the page under the guide (src/ui/Guide.tsx): a ring of the page's
 * reactor blue drawn inside the blank's own box, its top kept below the words printed just over it (spotBox),
 * so it never runs through a caption; both boxes of a printed Yes / No question are ringed. The words printed
 * for the blank get a faint light (Field.captionRect when detection knows where they are, else where
 * printedCaption finds them), and the answer being typed shows in the blank as it will be written, so the
 * person sees what the blank is for, where the answer goes and whether it fits before pressing Next. Fixed
 * marks: taps go through them to the page.
 */
import type { Field } from '../engine/types';
import { useWorkspace } from './context';
import { asPrinted } from './fit';
import { useGuideFocus } from './guideFocus';
import { printedCaption, spotBox } from './guideQuestion';
import { yesNoPartner } from './guideSteps';
import { ItemMark } from './ItemMark';
import { usePageLines } from './printedLines';

export function GuideSpot({ page }: { page: number }) {
  const { doc, zoom, guide } = useWorkspace();
  const id = useGuideFocus(guide?.focus, (f) => f.id);
  const preview = useGuideFocus(guide?.focus, (f) => f.preview);
  const long = useGuideFocus(guide?.focus, (f) => f.long);
  const found = id ? doc.fields.find((f) => f.id === id) : undefined;
  const field = found?.page === page ? found : undefined;
  // This page's printed words, read once for the document (src/ui/printedLines.ts); none until they are read.
  const lines = usePageLines(doc.proxy, field ? page : null, doc.pages[page]?.turn);
  if (!field) return null;
  const partner = field.kind === 'check' ? yesNoPartner(field, doc.fields) : null;
  const caption = field.captionRect ?? (lines ? printedCaption(field, lines) : null);
  const width = doc.pages[page]?.width ?? Infinity;
  // Keyed by the blank, so the ring comes in afresh on each step.
  const ring = (f: Field) => {
    const b = spotBox(f.rect, lines ?? []);
    return <span key={f.id} className={`guide-spot${f.kind === 'check' ? ' is-check' : ''}`} style={{ left: b.x * zoom, top: b.y * zoom, width: b.w * zoom, height: b.h * zoom }} />;
  };
  return (
    <>
      {caption && <span className="guide-cap" style={{ left: caption.x * zoom - 2, top: caption.y * zoom, width: caption.w * zoom + 4, height: caption.h * zoom }} />}
      {ring(field)}
      {partner && ring(partner)}
      {preview?.map((item, i) => (
        <ItemMark key={i} item={asPrinted(item, field, width)} zoom={zoom} className={`guide-preview${long ? ' is-long' : ''}`} />
      ))}
    </>
  );
}
