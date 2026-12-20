/**
 * The blank Step by step is on, marked on the page under the guide (src/ui/Guide.tsx): a ring of the page's
 * reactor blue round the blank, a faint light on the caption printed for it when detection knows where that is,
 * and the answer being typed shown in the blank as it will be written, so the person sees where it goes and
 * whether it fits before pressing Next. Fixed marks: taps go through them to the page.
 */
import { useWorkspace } from './context';
import { asPrinted } from './fit';
import { useGuideFocus } from './guideFocus';
import { ItemMark } from './ItemMark';

export function GuideSpot({ page }: { page: number }) {
  const { doc, zoom, guide } = useWorkspace();
  const id = useGuideFocus(guide?.focus, (f) => f.id);
  const preview = useGuideFocus(guide?.focus, (f) => f.preview);
  const long = useGuideFocus(guide?.focus, (f) => f.long);
  const field = id ? doc.fields.find((f) => f.id === id) : undefined;
  if (!field || field.page !== page) return null;
  const r = field.rect;
  const c = field.captionRect;
  const width = doc.pages[page]?.width ?? Infinity;
  return (
    <>
      {c && <span className="guide-cap" style={{ left: c.x * zoom - 2, top: c.y * zoom - 1, width: c.w * zoom + 4, height: c.h * zoom + 2 }} />}
      {/* Keyed by the blank, so the ring comes in afresh on each step. */}
      <span key={field.id} className={`guide-spot${field.kind === 'check' ? ' is-check' : ''}`} style={{ left: r.x * zoom - 3, top: r.y * zoom - 2, width: r.w * zoom + 6, height: r.h * zoom + 4 }} />
      {preview?.map((item, i) => (
        <ItemMark key={i} item={asPrinted(item, field, width)} zoom={zoom} className={`guide-preview${long ? ' is-long' : ''}`} />
      ))}
    </>
  );
}
