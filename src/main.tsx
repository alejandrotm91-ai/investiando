import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {installProInterceptor} from './lib/billing.ts';
import {installSessionInterceptor} from './lib/session.ts';
import './index.css';
import './mobile.css';
import './desktop.css';
import './dcf.css';

// Antes de la primera petición: 401 de sesión caducada y 402 de función Pro
installSessionInterceptor();
installProInterceptor();

// Tras publicar una versión nueva, las pestañas abiertas piden trozos de código que ya no existen: se
// recarga para coger la versión actual (reloadForUpdate, en public/theme.js).
window.addEventListener('vite:preloadError', () => window.reloadForUpdate?.());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
