import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // base './' 前提で相対パス登録（サブパス配信でも scope が合う）
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* SW 登録失敗でもアプリ自体は動く */
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
