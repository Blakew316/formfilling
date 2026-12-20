/**
 * The "More" menu on a saved document: fill again (blank, or keeping the signer's details), rename, delete.
 * Drawn in a layer above the page so a phone's clipped list never cuts it off; it follows its button on scroll.
 * A clear layer behind it takes a tap or click outside, which closes it and opens nothing underneath.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useBackdrop } from './useBackdrop';

export interface MenuEntry {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

interface Props {
  anchor: HTMLElement;
  label: string;
  sections: { title?: string; entries: MenuEntry[] }[];
  onClose: () => void;
}

export function TileMenu({ anchor, label, sections, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const backdrop = useBackdrop(onClose);

  // Sits under its button (above it near the bottom of the screen) and follows it when the page scrolls.
  const place = useCallback(() => {
    if (!menu.current) return;
    const a = anchor.getBoundingClientRect();
    if (a.bottom < 0 || a.top > window.innerHeight) return onClose();
    const m = menu.current.getBoundingClientRect();
    const below = a.bottom + 6;
    const top = below + m.height > window.innerHeight - 8 ? Math.max(8, a.top - m.height - 6) : below;
    const left = Math.min(Math.max(8, a.right - m.width), window.innerWidth - m.width - 8);
    setAt({ top, left });
  }, [anchor, onClose]);
  useLayoutEffect(place, [place]);

  const placed = at !== null;
  useEffect(() => {
    if (placed) menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        if (e.key === 'Escape') anchor.focus();
        onClose();
      }
    };
    document.addEventListener('keydown', key);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, onClose, place]);

  const move = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };

  const body: ReactNode[] = [];
  sections.forEach((s, i) => {
    if (i > 0) body.push(<div key={`sep${i}`} className="menu-sep" role="separator" />);
    if (s.title)
      body.push(
        <div key={`t${i}`} className="menu-title" aria-hidden="true">
          {s.title}
        </div>,
      );
    s.entries.forEach((entry) =>
      body.push(
        <button
          key={`${i}-${entry.label}`}
          role="menuitem"
          className={`menu-item${entry.danger ? ' is-danger' : ''}`}
          aria-label={s.title ? `${s.title}: ${entry.label}` : entry.label}
          onClick={() => {
            onClose();
            entry.onSelect();
          }}
        >
          {entry.label}
        </button>,
      ),
    );
  });

  return createPortal(
    <>
      <div className="menu-backdrop" aria-hidden="true" {...backdrop} />
      <div ref={menu} className="menu" role="menu" aria-label={label} onKeyDown={move} style={at ? { top: at.top, left: at.left } : { visibility: 'hidden' }}>
        {body}
      </div>
    </>,
    document.body,
  );
}
