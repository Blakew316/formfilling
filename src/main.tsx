/**
 * Entry point: loads the interface font and styles, then mounts the app, or the partner's signing
 * page for a sign link (#/sign/…, src/sign/SignApp.tsx). The choice is made here, before either is
 * loaded, so a signing page never loads the app's code for the library, profiles or saved ink.
 */
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import './styles/app.css';
import './styles/glass.css';
import './styles/touch.css';
import './native/native.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initNative } from './native/bridge';
import { isSignRoute } from './sign/link';

const root = document.getElementById('root')!;
const signing = isSignRoute(location.hash);

// Pasting a sign link into an open tab (or leaving one) only changes the fragment; start over as the other page.
window.addEventListener('hashchange', () => {
  if (isSignRoute(location.hash) !== signing) location.reload();
});

if (signing) {
  void import('./sign/SignApp').then(({ mountSign }) => mountSign(root));
} else {
  initNative();
  // The app sets this only when launched with -SuitUpSelfTest YES (see src/native/selfTest.ts).
  if ((window as { __suitupSelfTest?: boolean }).__suitupSelfTest) {
    void import('./native/selfTest').then((m) => m.runSelfTest());
  }
  void import('./App').then(({ App }) =>
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
}
