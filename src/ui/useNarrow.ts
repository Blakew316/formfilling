/**
 * Whether the window is phone-width: 900 CSS pixels or narrower, where the styles switch to the phone layout
 * (app.css) and small labels go up to 13 pixels (touch.css). Follows a resized window or a turned phone.
 */
import { useEffect, useState } from 'react';

const PHONE_WIDTH = '(max-width: 900px)';

function matches(): boolean {
  return typeof matchMedia === 'function' && matchMedia(PHONE_WIDTH).matches;
}

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const m = matchMedia(PHONE_WIDTH);
    const on = () => setNarrow(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}
