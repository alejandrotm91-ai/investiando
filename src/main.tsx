import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {installProInterceptor} from './lib/billing.ts';
import {installSessionInterceptor} from './lib/session.ts';
import './index.css';

// Antes de la primera petición: 401 de sesión caducada y 402 de función Pro
installSessionInterceptor();
installProInterceptor();

// Tras publicar una versión nueva, las pestañas abiertas piden trozos de código que ya no existen: se
// recarga una vez para coger la versión actual.
window.addEventListener('vite:preloadError', (event) => {
  const key = 'investiando_reloaded_at';
  try {
    if (Date.now() - Number(sessionStorage.getItem(key) || 0) < 60_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
