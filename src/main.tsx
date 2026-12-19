/** Entry point: loads the interface font and styles, then mounts the app. */
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import './styles/app.css';
import './styles/glass.css';
import './native/native.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initNative } from './native/bridge';

initNative();

// The app sets this only when launched with -SuitUpSelfTest YES (see src/native/selfTest.ts).
if ((window as { __suitupSelfTest?: boolean }).__suitupSelfTest) {
  void import('./native/selfTest').then((m) => m.runSelfTest());
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
