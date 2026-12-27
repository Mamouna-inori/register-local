import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installFullWidthDigits } from './ui';
import { disconnectChild, hostDisconnectAll, serverDisconnect } from './lib/peer';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // base './' 前提で相対パス登録（サブパス配信でも scope が合う）
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* SW 登録失敗でもアプリ自体は動く */
    });
  });
}

/**
 * 描画例外で真っ黒にならないための最終防衛。
 * 端末連携の接続直後などに例外が出ても、切断して自分のデータへ戻る
 * 導線と再読み込みを出す。
 */
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    const btnStyle: React.CSSProperties = {
      background: '#365e79', color: '#fff', border: '2px outset #b7c2d4',
      padding: '12px 24px', fontSize: 16, cursor: 'pointer',
    };
    return (
      <div style={{
        minHeight: '100dvh', background: '#5b6862', color: '#fff',
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        justifyContent: 'center', gap: 16, padding: 24, boxSizing: 'border-box',
        fontFamily: '"DotGothic16","MS Gothic","ＭＳ ゴシック",sans-serif',
      }}>
        <div style={{
          background: '#ff403c', color: '#fff', padding: '8px 16px',
          fontSize: 18, textAlign: 'center',
        }}>
          画面の表示でエラーが発生しました
        </div>
        <div style={{ fontSize: 14, textAlign: 'center', lineHeight: 1.6 }}>
          端末連携中だった場合は、切断して自分のデータ表示に戻れます。
          <br />
          {String(this.state.error.message ?? this.state.error)}
        </div>
        <button
          type="button"
          style={btnStyle}
          onClick={() => {
            try { disconnectChild(''); } catch { /* ignore */ }
            try { serverDisconnect(''); } catch { /* ignore */ }
            try { hostDisconnectAll(); } catch { /* ignore */ }
            this.setState({ error: null });
          }}
        >
          切断して自分のデータに戻る
        </button>
        <button
          type="button"
          style={btnStyle}
          onClick={() => window.location.reload()}
        >
          再読み込み
        </button>
      </div>
    );
  }
}

installFullWidthDigits(document.getElementById('root')!);
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
