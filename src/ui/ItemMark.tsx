/**
 * An item drawn where it sits on the page, as the editor draws it, but fixed: nothing to select, move or edit.
 * The partner's sign page (src/sign/SignApp.tsx) shows placed values with it, and Step by step's close-up
 * (src/ui/GuideCrop.tsx) the answers already on the page round a blank.
 */
import type { Item } from '../engine/types';
import { itemFrame, ItemFace } from './ItemView';
import { baselineRatio, DOC_FONT, DOC_LINE_HEIGHT } from './textMetrics';

export function ItemMark({ item, zoom, className }: { item: Item; zoom: number; className: string }) {
  const frame = itemFrame(item);
  const style = {
    left: frame.x * zoom,
    top: frame.y * zoom,
    width: item.type === 'text' ? undefined : frame.w * zoom,
    height: frame.h * zoom,
    color: item.type === 'text' ? item.color : undefined,
  };
  const font = item.type === 'text' ? `${item.fontSize * zoom}px/${DOC_LINE_HEIGHT} ${DOC_FONT}` : undefined;
  return (
    <div className={`item item-${item.type} ${className}`} style={style}>
      {item.type === 'text' &&
        (item.spans?.length ? (
          <div className="item-text" style={{ font, position: 'relative', width: frame.w * zoom, height: frame.h * zoom }}>
            {item.spans.map((s, i) => {
              const size = s.fontSize ?? item.fontSize;
              return (
                <span key={i} style={{ position: 'absolute', left: s.dx * zoom, top: (item.fontSize - size) * baselineRatio() * zoom, fontSize: size * zoom }}>
                  {s.text}
                </span>
              );
            })}
          </div>
        ) : (
          <div className="item-text" style={{ font }}>
            {item.text}
          </div>
        ))}
      <ItemFace item={item} frame={frame} />
    </div>
  );
}
