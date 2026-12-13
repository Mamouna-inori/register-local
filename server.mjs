#!/usr/bin/env node
// TIMSレジ（ローカル版）親機サーバー
//
// 依存なし単一ファイル（Node.js 18以上、標準モジュールのみ）。
// 使い方:
//   node server.mjs [--port 8787] [--code 123456] [--db tims-db.json]
// 起動するとペアリングコードと接続URLを表示する。子機（スマホ等）は
// 同じWi-Fi／テザリング／Tailscale経由で http://親機IP:8787/ を開き、
// アプリの「端末連携」→「親機サーバー」でコードを入れて接続する。
//
// 役割:
// - ビルド済みアプリの配信（dist/ があればそれ、無ければ
//   https://mamouna.net/register-local/ から取得してキャッシュ）
// - DB保存（ファイル。サーバーのDBが正）
// - 同期API: GET /api/state（ロングポーリング）、POST /api/commit
//   （baseRev競合検出付き。子機書き込みはここで直列適用される）
// - ペアリングコード認証（x-pair-codeヘッダー）
//
// 注意: http配信のため、同一LAN内での使用を想定。インターネットへ
// 直接公開しないこと（コードを知る端末はDBを読み書きできる）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const PORT = Number(argValue('--port', process.env.PORT || '8787'));
const PAIR_CODE = argValue('--code', process.env.TIMS_PAIR_CODE ||
  String(crypto.randomInt(0, 1000000)).padStart(6, '0'));
const here = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.resolve(argValue('--db', path.join(here, 'tims-db.json')));
const APP_ORIGIN = 'https://mamouna.net/register-local/';
const CACHE_DIR = path.join(here, '.tims-cache');

// ---- DB（ファイルが正。{rev, db} 形式、原子的に書き換える） ----
function emptyDb() {
  return { version: 2, modes: [], users: {}, events: {}, items: {}, sharedItems: {}, ledger: {} };
}
let store = { rev: 0, db: emptyDb() };
try {
  const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  if (parsed && typeof parsed.rev === 'number' && parsed.db) store = parsed;
} catch { /* 初回起動 */ }
function saveStore() {
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store));
  fs.renameSync(tmp, DB_PATH);
}
const waiters = new Set();
function notifyWaiters() {
  for (const w of [...waiters]) { waiters.delete(w); w(); }
}

// ---- アプリ配信（dist/ 優先、無ければ公式ページから取得してキャッシュ） ----
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon',
};
async function fetchAppFile(rel) {
  const distFile = path.join(here, 'dist', rel);
  if (fs.existsSync(distFile)) return fs.readFileSync(distFile);
  const cacheFile = path.join(CACHE_DIR, rel);
  try {
    const res = await fetch(new URL(rel, APP_ORIGIN));
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, buf);
      return buf;
    }
  } catch { /* オフライン時はキャッシュを使う */ }
  if (fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile);
  return null;
}

// ---- 認証（コード総当たり対策に失敗回数で遅延） ----
let authFailures = 0;
function authorized(req) {
  const code = req.headers['x-pair-code'];
  return typeof code === 'string' &&
    crypto.timingSafeEqual(
      Buffer.from(code.padEnd(16, '\0').slice(0, 16)),
      Buffer.from(PAIR_CODE.padEnd(16, '\0').slice(0, 16)),
    ) && code === PAIR_CODE;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 16 * 1024 * 1024) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      if (!authorized(req)) {
        authFailures += 1;
        const delay = Math.min(5000, authFailures * 500);
        setTimeout(() => sendJson(res, 401, { error: 'bad pair code' }), delay);
        return;
      }
      authFailures = 0;
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const since = Number(url.searchParams.get('since') ?? '-1');
        const wait = Math.min(30, Number(url.searchParams.get('wait') ?? '0'));
        if (since === store.rev && wait > 0) {
          await new Promise((resolve) => {
            const timer = setTimeout(done, wait * 1000);
            function done() { clearTimeout(timer); waiters.delete(done); resolve(); }
            waiters.add(done);
            req.on('close', done);
          });
        }
        if (since === store.rev) return sendJson(res, 200, { rev: store.rev, unchanged: true });
        return sendJson(res, 200, { rev: store.rev, db: store.db });
      }
      if (req.method === 'POST' && url.pathname === '/api/commit') {
        const body = JSON.parse(await readBody(req));
        if (!body || typeof body.baseRev !== 'number' || !body.db ||
            !Array.isArray(body.db.modes)) {
          return sendJson(res, 400, { error: 'bad commit' });
        }
        if (!body.force && body.baseRev !== store.rev) {
          return sendJson(res, 409, { rev: store.rev, db: store.db });
        }
        store = { rev: store.rev + 1, db: body.db };
        saveStore();
        notifyWaiters();
        return sendJson(res, 200, { rev: store.rev });
      }
      return sendJson(res, 404, { error: 'not found' });
    }
    // 静的配信（アプリ本体。認証なしで開けるが、データはコード必須）
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    if (rel.includes('..')) { res.writeHead(400); return res.end(); }
    const buf = await fetchAppFile(rel);
    if (!buf) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('not found（dist/ が無く、公式ページからも取得できませんでした）');
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(rel)] || 'application/octet-stream',
      'cache-control': rel === 'index.html' ? 'no-cache' : 'public, max-age=3600',
    });
    return res.end(buf);
  } catch (e) {
    return sendJson(res, 500, { error: String(e && e.message || e) });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => n.address);
  console.log('TIMSレジ 親機サーバー起動');
  console.log(`ペアリングコード: ${PAIR_CODE}`);
  console.log(`この端末: http://localhost:${PORT}/`);
  for (const ip of ips) console.log(`子機用URL: http://${ip}:${PORT}/`);
  console.log(`DBファイル: ${DB_PATH}（rev ${store.rev}）`);
  console.log('子機は上記URLを開き、「端末連携」→「親機サーバー」でコードを入力してください。');
  console.log('終了は Ctrl+C。インターネットへ直接公開しないでください。');
});
