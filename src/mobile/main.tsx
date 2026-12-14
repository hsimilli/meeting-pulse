import React from 'react';
import ReactDOM from 'react-dom/client';
import { MobileApp } from './MobileApp';
import './mobile.css';

if (window.self !== window.top) {
  try {
    window.parent.postMessage(
      {
        type: 'mp-silent-oauth',
        hash: window.location.hash,
        search: window.location.search
      },
      window.location.origin
    );
  } catch {
    // Ignore postMessage failure when embedded across unexpected origins
  }
} else {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore SW registration issues on unsupported contexts
      });
    });
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <MobileApp />
    </React.StrictMode>
  );
}
