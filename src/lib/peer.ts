import {
  LocalDb, SyncOp, applyRemoteOp, getDbSnapshot, getRemoteDbSnapshot, parseLocalDb,
  setOpSender, setRemoteDb, subscribeStore,
} from './store';

/**
 * 端末連携: 複数端末の親子連携。
 *
 * 版の組み合わせ（2026-12-13）: コミケ版（元版・Firebase）は親機専用で、
 * ローカル版（TIMSレジ）が子機になる組み合わせを許可する。逆（ローカル版
 * 親機＋コミケ版子機）は不可で、接続コードの版識別（edition）で検知して
 * エラーメッセージで弾く（元版側には子機UI自体が無い二重防御）。
 *
 * 方式A WebRTC手動ペアリング: サーバー不要。親機が接続コード（SDP offer）を
 *   出し、子機が応答コード（SDP answer）を返す往復で直接つながる。
 *   同一LAN／テザリング／Tailscale内が確実。モバイル回線同士は公開STUNで
 *   直接経路を試みるが、対称NAT等ではつながらないことがある。
 * 方式B 親機サーバー: 親機PC等で server.mjs を動かし、子機は
 *   http://親機IP:ポート/ を開いてペアリングコードで接続する。
 *   サーバーのファイルDBが正。再接続が自動で複数子機も素直。
 *
 * どちらも子機の書き込みは操作（SyncOp）として親側で直列適用され、
 * 最新DBスナップショットが全子機へ配信される。子機自身の
 * localStorage DBは上書きされず、切断で自分のデータ表示に戻る。
 */

export type PeerRole = 'none' | 'host' | 'child' | 'server-child';
export interface PeerState {
  role: PeerRole;
  /** 親機: 接続中の子機台数。子機: 接続中なら1 */
  peerCount: number;
  /** ペアリング待ち（コード発行済み・未接続）の子機枠数 */
  pendingCount: number;
  status: string;
  error: string;
  /** 予期せぬ切断の告知（全画面赤帯＋下部表示。確認操作で消えるまで残る） */
  disconnectNotice: string;
  /** 切断告知の通し番号（エラー音を1回だけ鳴らす判定用） */
  disconnectSeq: number;
  /** 切断告知の種別（子機/サーバーは全画面表示、親機は赤帯のみ） */
  disconnectKind: '' | 'child' | 'server' | 'host';
  /** サーバー方式で通信断・自動再接続中か（告知を閉じても下部表示に残す） */
  serverOutage: boolean;
  /** 子機接続中の親機の版（'comiket'=コミケ版親機。モード追加不可等の判定用） */
  hostEdition: '' | PeerEdition;
  /** 接続中の親機がゲストか（trueなら子機はゲストのみ選択可） */
  hostGuest: boolean;
}

let state: PeerState = { role: 'none', peerCount: 0, pendingCount: 0, status: '', error: '', disconnectNotice: '', disconnectSeq: 0, disconnectKind: '', serverOutage: false, hostEdition: '', hostGuest: false };
const listeners = new Set<() => void>();
export function getPeerState(): PeerState { return state; }
export function subscribePeer(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
function setState(patch: Partial<PeerState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
/** 予期せぬ切断を告知する（意図的な切断操作では呼ばない） */
function announceDisconnect(message: string, kind: PeerState['disconnectKind']) {
  setState({
    disconnectNotice: message,
    disconnectSeq: state.disconnectSeq + 1,
    disconnectKind: kind,
    status: message,
  });
}
/** 切断告知を確認して閉じる（赤帯の「確認」ボタン） */
export function clearDisconnectNotice() {
  if (state.disconnectNotice) setState({ disconnectNotice: '', disconnectKind: '' });
}

// ---- シグナリングコードの符号化（SDPをgzip圧縮＋base64url） ----
const CODE_PREFIX = 'TIMS1.';
/** 版識別: 'comiket'=コミケ版（元版・親機専用）／'local'=ローカル版（TIMSレジ） */
export type PeerEdition = 'comiket' | 'local';
export const THIS_EDITION: PeerEdition = 'local';
export interface SignalPayload {
  v: 1; kind: 'offer' | 'answer'; sdp: string;
  /** 発行元の版。旧版コードには無い（ローカル版として扱う） */
  edition?: PeerEdition;
  /** 親機がゲストか（子機はゲストのみ選択可になる） */
  hostGuest?: boolean;
}
/**
 * 応答コードを受け付けてよいか判定する。コミケ版は親機専用のため、
 * コミケ版からの応答（＝コミケ版を子機にする逆接続）はエラーメッセージで
 * 弾く。版識別の無い旧ローカル版コードは従来通り受け付ける。
 */
export function answerRejection(payload: SignalPayload): string | null {
  if (payload.edition === 'comiket') {
    return 'コミケ版は子機になれません（コミケ版は親機専用です）。' +
      'コミケ版を親機、ローカル版（TIMSレジ）を子機にして接続してください';
  }
  return null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function base64UrlToBytes(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function gzip(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    if (typeof CompressionStream === 'undefined') return null;
    const stream = new Blob([bytes as BlobPart]).stream()
      .pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return null; }
}
async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function encodeSignal(payload: SignalPayload): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(payload));
  const gz = await gzip(raw);
  // 'g'=gzip圧縮、'r'=無圧縮（CompressionStreamが無い環境向け）
  return CODE_PREFIX + (gz ? `g${bytesToBase64Url(gz)}` : `r${bytesToBase64Url(raw)}`);
}
/**
 * QRコードで読み取りやすくするため、DataChannel接続に不要なSDP行を落とす。
 * 残すのは v/o/s/t/m/c と ice-ufrag/ice-pwd/fingerprint/setup/mid/
 * sctp-port/candidate 等の接続必須行のみ。候補行は経路そのものなので残す。
 */
export function stripSdp(sdp: string): string {
  const dropPrefixes = [
    'a=group:', 'a=extmap', 'a=msid-semantic:', 'a=ice-options:',
    'a=max-message-size:', 'a=rtcp-mux', 'a=rtcp-rsize',
  ];
  return sdp.split(/\r\n|\n/)
    .filter((line) => line && !dropPrefixes.some((p) => line.startsWith(p)))
    .join('\r\n') + '\r\n';
}
export async function decodeSignal(code: string): Promise<SignalPayload> {
  const text = code.trim().replace(/\s+/g, '');
  if (!text.startsWith(CODE_PREFIX)) throw new Error('コードの形式が違います');
  const body = text.slice(CODE_PREFIX.length);
  const kind = body[0];
  let bytes = base64UrlToBytes(body.slice(1));
  if (kind === 'g') bytes = await gunzip(bytes);
  else if (kind !== 'r') throw new Error('コードの形式が違います');
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as SignalPayload;
  if (parsed.v !== 1 || (parsed.kind !== 'offer' && parsed.kind !== 'answer') ||
      typeof parsed.sdp !== 'string' ||
      (parsed.edition !== undefined && parsed.edition !== 'comiket' && parsed.edition !== 'local') ||
      (parsed.hostGuest !== undefined && typeof parsed.hostGuest !== 'boolean')) {
    throw new Error('コードの内容が壊れています');
  }
  return parsed;
}

// ---- 大きいメッセージの分割（DataChannelのメッセージ上限対策） ----
export const CHUNK_SIZE = 16384;
export function chunkMessage(id: string, text: string): string[] {
  const total = Math.max(1, Math.ceil(text.length / CHUNK_SIZE));
  const parts: string[] = [];
  for (let i = 0; i < total; i += 1) {
    parts.push(JSON.stringify({
      t: 'chunk', id, i, total, data: text.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE),
    }));
  }
  return parts;
}
export class ChunkReassembler {
  private buffers = new Map<string, { total: number; parts: Map<number, string> }>();
  /** チャンクを受け取り、揃ったら元の文字列を返す（未完はnull） */
  push(raw: string): string | null {
    let msg: { t?: string; id?: string; i?: number; total?: number; data?: string };
    try { msg = JSON.parse(raw); } catch { return null; }
    if (msg.t !== 'chunk' || typeof msg.id !== 'string' ||
        typeof msg.i !== 'number' || typeof msg.total !== 'number' ||
        typeof msg.data !== 'string') return null;
    let buf = this.buffers.get(msg.id);
    if (!buf) { buf = { total: msg.total, parts: new Map() }; this.buffers.set(msg.id, buf); }
    buf.parts.set(msg.i, msg.data);
    if (buf.parts.size < buf.total) return null;
    this.buffers.delete(msg.id);
    let out = '';
    for (let i = 0; i < buf.total; i += 1) out += buf.parts.get(i) ?? '';
    return out;
  }
}

// ---- WebRTC ----
const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];
/** ICE収集待ち。STUN到達待ちで固まらないよう上限を設け、host候補だけでも出す */
export function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 3000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);
    function done() {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    function check() { if (pc.iceGatheringState === 'complete') done(); }
    pc.addEventListener('icegatheringstatechange', check);
  });
}

interface HostPeer {
  id: string;
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  connected: boolean;
  lastSeen: number;
  /** 版の組み合わせ不可で拒否する子機（接続直後に理由を返して切断する） */
  rejectMessage?: string;
}
const hostPeers = new Map<string, HostPeer>();
let childPc: RTCPeerConnection | null = null;
let childChannel: RTCDataChannel | null = null;
let childLastSeen = 0;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let broadcastTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeStore: (() => void) | null = null;
let msgSeq = 0;
let opQueue: Promise<void> = Promise.resolve();

function sendRaw(channel: RTCDataChannel, text: string) {
  if (channel.readyState !== 'open') return;
  msgSeq += 1;
  for (const part of chunkMessage(`m${msgSeq}`, text)) channel.send(part);
}
async function snapshotMessage(): Promise<string> {
  const db = getDbSnapshot();
  const raw = new TextEncoder().encode(JSON.stringify(db));
  const gz = await gzip(raw);
  return gz
    ? JSON.stringify({ t: 'snapshot', gz: bytesToBase64Url(gz) })
    : JSON.stringify({ t: 'snapshot', db });
}
async function applySnapshotMessage(msg: { gz?: string; db?: unknown }): Promise<boolean> {
  let db: LocalDb | null = null;
  if (typeof msg.gz === 'string') {
    const raw = await gunzip(base64UrlToBytes(msg.gz));
    db = parseLocalDb(new TextDecoder().decode(raw));
  } else if (msg.db) {
    db = parseLocalDb(JSON.stringify(msg.db));
  }
  if (!db) return false;
  setRemoteDb(db);
  return true;
}

function refreshHostState() {
  const peers = [...hostPeers.values()];
  setState({
    role: 'host',
    peerCount: peers.filter((p) => p.connected).length,
    pendingCount: peers.filter((p) => !p.connected).length,
  });
}
async function broadcastSnapshot() {
  const open = [...hostPeers.values()].filter((p) => p.connected && p.channel);
  if (open.length === 0) return;
  const text = await snapshotMessage();
  for (const p of open) if (p.channel) sendRaw(p.channel, text);
}
function scheduleBroadcast() {
  if (broadcastTimer) clearTimeout(broadcastTimer);
  broadcastTimer = setTimeout(() => { void broadcastSnapshot(); }, 60);
}

function startHeartbeat() {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    const now = Date.now();
    if (state.role === 'host') {
      for (const p of [...hostPeers.values()]) {
        if (!p.connected || !p.channel) continue;
        if (now - p.lastSeen > 12000) { closeHostPeer(p.id, true); continue; }
        sendRaw(p.channel, JSON.stringify({ t: 'ping' }));
      }
    } else if ((state.role === 'child') && childChannel) {
      if (now - childLastSeen > 12000) {
        disconnectChild('親機との接続が切れました。自分のデータ表示に戻りました。再ペアリングしてください', true);
        return;
      }
      sendRaw(childChannel, JSON.stringify({ t: 'ping' }));
    }
  }, 3000);
}
function stopHeartbeatIfIdle() {
  if (state.role === 'none' && heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

let hostGuestFlag = false;
/** 親機の現在ユーザーがゲストかを連携層へ伝える。接続中の子機へも即時通知し、
 * 子機側はゲストのみ選択可能になる（解除も同様に伝わる）。 */
export function setHostGuest(guest: boolean) {
  if (hostGuestFlag === guest) return;
  hostGuestFlag = guest;
  for (const p of hostPeers.values()) {
    if (p.connected && p.channel) {
      sendRaw(p.channel, JSON.stringify({ t: 'hello', edition: THIS_EDITION, role: 'host', hostGuest: guest }));
    }
  }
}
export function isHostGuest(): boolean { return hostGuestFlag; }

/** 親機: 子機1台分の接続コード（offer）を発行する。複数回呼べば複数子機可 */
export async function hostCreateOfferCode(): Promise<string> {
  if (state.role === 'child' || state.role === 'server-child') {
    throw new Error('子機として接続中です。先に切断してください');
  }
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const channel = pc.createDataChannel('tims-sync');
  const id = `peer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const peer: HostPeer = { id, pc, channel, connected: false, lastSeen: Date.now() };
  hostPeers.set(id, peer);
  const reassembler = new ChunkReassembler();
  channel.onopen = () => {
    peer.lastSeen = Date.now();
    if (peer.rejectMessage) {
      // 逆接続（コミケ版子機）: 理由を返してから切断する
      sendRaw(channel, JSON.stringify({ t: 'reject', message: peer.rejectMessage }));
      setState({ error: peer.rejectMessage });
      setTimeout(() => closeHostPeer(id, false), 300);
      return;
    }
    peer.connected = true;
    refreshHostState();
    setState({ status: '子機が接続しました', error: '', disconnectNotice: '', disconnectKind: '' });
    sendRaw(channel, JSON.stringify({ t: 'hello', edition: THIS_EDITION, role: 'host', hostGuest: hostGuestFlag }));
    void broadcastSnapshot();
  };
  channel.onclose = () => closeHostPeer(id, true);
  channel.onmessage = (e) => {
    peer.lastSeen = Date.now();
    const text = reassembler.push(String(e.data));
    if (!text) return;
    void handleHostMessage(peer, text);
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      closeHostPeer(id, true);
    }
  };
  if (!unsubscribeStore) unsubscribeStore = subscribeStore(scheduleBroadcast);
  startHeartbeat();
  refreshHostState();
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await waitForIceGathering(pc);
  const sdp = pc.localDescription?.sdp ?? offer.sdp ?? '';
  return encodeSignal({ v: 1, kind: 'offer', sdp: stripSdp(sdp), edition: THIS_EDITION, hostGuest: hostGuestFlag });
}

async function handleHostMessage(peer: HostPeer, text: string) {
  let msg: { t?: string; op?: SyncOp };
  try { msg = JSON.parse(text); } catch { return; }
  if (msg.t === 'ping') {
    if (peer.channel) sendRaw(peer.channel, JSON.stringify({ t: 'pong' }));
    return;
  }
  if (msg.t === 'op' && msg.op) {
    // 親機が直列適用し、store変更通知で全子機へ配信される
    // （改名等の非同期操作が並行に走らないようキューで直列化）
    opQueue = opQueue.then(async () => {
    try {
      await applyRemoteOp(msg.op!);
    } catch (e) {
      const message = e instanceof Error && e.message
        ? e.message
        : '子機の操作を適用できませんでした。子機側で再ペアリングしてください';
      setState({ error: message });
      // 子機にも理由を返し、楽観適用を最新スナップショットで戻す
      if (peer.channel) sendRaw(peer.channel, JSON.stringify({ t: 'op-error', message }));
      scheduleBroadcast();
      return;
    }
    scheduleBroadcast();
    });
    await opQueue;
  }
}

/** 親機: 子機から返された応答コードを受け付ける（発行済み枠のうち未接続のもの） */
export async function hostAcceptAnswerCode(code: string): Promise<void> {
  const payload = await decodeSignal(code);
  if (payload.kind !== 'answer') throw new Error('応答コードではありません（子機のコードを貼ってください）');
  const peer = [...hostPeers.values()].find((p) => !p.connected);
  if (!peer) throw new Error('接続待ちの枠がありません。先に接続コードを発行してください');
  const rejection = answerRejection(payload);
  if (rejection) {
    // 逆接続は接続直後に理由を返して切断する（親機画面にもエラー表示）
    peer.rejectMessage = rejection;
    setState({ error: rejection });
  }
  await peer.pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
  setState({ status: '接続中…（つながらない場合は回線を確認してください）', error: '' });
  // 一定時間つながらなければ案内を出す
  setTimeout(() => {
    if (hostPeers.has(peer.id) && !peer.connected) {
      setState({
        error: 'まだ接続できていません。対称NAT等で直接経路が無い可能性があります。' +
          '親機スマホのテザリング／同一Wi-Fiに子機をつなぐと確実です',
      });
    }
  }, 15000);
}

function closeHostPeer(id: string, announce: boolean) {
  const peer = hostPeers.get(id);
  if (!peer) return;
  const wasConnected = peer.connected;
  hostPeers.delete(id);
  try { peer.channel?.close(); } catch { /* ignore */ }
  try { peer.pc.close(); } catch { /* ignore */ }
  if (hostPeers.size === 0) {
    unsubscribeStore?.();
    unsubscribeStore = null;
    setState({ role: 'none', peerCount: 0, pendingCount: 0, status: '' });
    if (announce && wasConnected) {
      announceDisconnect('子機との接続が切れました（接続中の子機は0台です）', 'host');
    }
    stopHeartbeatIfIdle();
  } else {
    refreshHostState();
    if (announce && wasConnected) {
      const rest = [...hostPeers.values()].filter((p) => p.connected).length;
      announceDisconnect(`子機1台との接続が切れました（接続中の子機は残り${rest}台です）`, 'host');
    }
  }
}
export function hostDisconnectAll() {
  for (const id of [...hostPeers.keys()]) closeHostPeer(id, false);
  setState({ status: '親機を終了しました' });
}

/** 子機: 親機コードを貼って応答コードを生成する */
export async function childJoinWithOfferCode(code: string): Promise<string> {
  if (state.role === 'host') throw new Error('親機として待受中です。先に親機を終了してください');
  if (state.role === 'server-child') throw new Error('サーバー方式で接続中です。先に切断してください');
  const payload = await decodeSignal(code);
  if (payload.kind !== 'offer') throw new Error('接続コードではありません（親機のコードを貼ってください）');
  // 親機の版（コミケ版親機／ローカル版親機／旧コードはローカル版扱い）
  const hostEdition: PeerEdition = payload.edition ?? 'local';
  const hostGuest = payload.hostGuest === true;
  disconnectChild('');
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  childPc = pc;
  const reassembler = new ChunkReassembler();
  pc.ondatachannel = (e) => {
    childChannel = e.channel;
    childChannel.onopen = () => {
      childLastSeen = Date.now();
      setState({ role: 'child', peerCount: 1, hostEdition, hostGuest, status: hostEdition === 'comiket' ? 'コミケ版親機に接続しました' : '親機に接続しました', error: '', disconnectNotice: '', disconnectKind: '' });
      setOpSender((op) => {
        if (childChannel) sendRaw(childChannel, JSON.stringify({ t: 'op', op }));
      });
      startHeartbeat();
    };
    childChannel.onclose = () => {
      if (state.role === 'child') {
        disconnectChild('親機との接続が切れました。自分のデータ表示に戻りました。再ペアリングしてください', true);
      }
    };
    childChannel.onmessage = (ev) => {
      childLastSeen = Date.now();
      const text = reassembler.push(String(ev.data));
      if (!text) return;
      void handleChildMessage(text);
    };
  };
  pc.onconnectionstatechange = () => {
    if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') &&
        state.role === 'child') {
      disconnectChild('親機との接続が切れました。自分のデータ表示に戻りました。再ペアリングしてください', true);
    }
  };
  await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await waitForIceGathering(pc);
  setState({ status: '応答コードを親機に渡してください', error: '' });
  setTimeout(() => {
    if (state.role !== 'child' && childPc === pc) {
      setState({
        error: 'まだ接続できていません。対称NAT等で直接経路が無い可能性があります。' +
          '親機スマホのテザリング／同一Wi-Fiにつなぎ直して再ペアリングしてください',
      });
    }
  }, 15000);
  return encodeSignal({ v: 1, kind: 'answer', sdp: stripSdp(pc.localDescription?.sdp ?? answer.sdp ?? ''), edition: THIS_EDITION });
}

async function handleChildMessage(text: string) {
  let msg: { t?: string; gz?: string; db?: unknown; message?: string; edition?: PeerEdition; hostGuest?: boolean };
  try { msg = JSON.parse(text); } catch { return; }
  if (msg.t === 'hello' && (msg.edition === 'comiket' || msg.edition === 'local')) {
    setState({ hostEdition: msg.edition, hostGuest: msg.hostGuest === true });
    return;
  }
  if (msg.t === 'reject') {
    // 親機に版の組み合わせで弾かれた（理由を全画面で表示する）
    disconnectChild(msg.message || '親機に接続を拒否されました', true);
    return;
  }
  if (msg.t === 'op-error') {
    setState({ error: msg.message || '操作を親機に適用できませんでした', status: msg.message || '' });
    return;
  }
  if (msg.t === 'snapshot') {
    try {
      const ok = await applySnapshotMessage(msg);
      if (!ok) throw new Error('snapshot parse failed');
    } catch {
      // 壊れたスナップショットで真っ黒にせず、切断して自分のデータへ戻す
      disconnectChild('親機データの受信に失敗しました。自分のデータ表示に戻りました。再ペアリングしてください', true);
    }
  }
}

export function disconnectChild(message: string, unexpected = false) {
  setOpSender(null);
  try { childChannel?.close(); } catch { /* ignore */ }
  try { childPc?.close(); } catch { /* ignore */ }
  childChannel = null;
  childPc = null;
  if (state.role === 'child') setRemoteDb(null);
  if (state.role === 'child' || message) {
    setState({ role: 'none', peerCount: 0, pendingCount: 0, hostEdition: '', hostGuest: false, status: message, error: '' });
  }
  if (unexpected && message) announceDisconnect(message, 'child');
  stopHeartbeatIfIdle();
}

// ---- 方式B: 親機サーバー（server.mjs）接続 ----
// サーバーのファイルDBが正。子機は操作を楽観適用し、変更後のDBを
// baseRev付きでコミットする。競合（409）時は最新DBへ操作を再適用して再試行。
interface ServerSession {
  baseUrl: string;
  code: string;
  rev: number;
  pendingOps: SyncOp[];
  commitTimer: ReturnType<typeof setTimeout> | null;
  polling: boolean;
  outageAnnounced: boolean;
  unsubscribe: (() => void) | null;
}
let serverSession: ServerSession | null = null;

async function serverFetch(path: string, init?: RequestInit): Promise<Response> {
  if (!serverSession) throw new Error('サーバーに接続していません');
  return fetch(`${serverSession.baseUrl}${path}`, {
    ...init,
    headers: { 'x-pair-code': serverSession.code, 'content-type': 'application/json' },
  });
}

export async function serverConnect(baseUrl: string, code: string): Promise<void> {
  if (state.role === 'host') throw new Error('親機として待受中です。先に親機を終了してください');
  if (state.role === 'child') throw new Error('WebRTC子機として接続中です。先に切断してください');
  serverDisconnect('');
  const url = baseUrl.replace(/\/+$/, '');
  serverSession = {
    baseUrl: url, code: code.trim(), rev: -1, pendingOps: [],
    commitTimer: null, polling: true, outageAnnounced: false, unsubscribe: null,
  };
  let res: Response;
  try {
    res = await serverFetch('/api/state');
  } catch {
    serverSession = null;
    throw new Error('サーバーに届きません。URL・回線・サーバー起動を確認してください' +
      '（httpsのページからはhttpのLANサーバーへ直接つなげません。http://親機IP:ポート/ を開いてください）');
  }
  if (res.status === 401) { serverSession = null; throw new Error('ペアリングコードが違います'); }
  if (!res.ok) { serverSession = null; throw new Error(`サーバーエラー（${res.status}）`); }
  const data = await res.json() as { rev: number; db: unknown };
  const db = parseLocalDb(JSON.stringify(data.db));
  if (!db) { serverSession = null; throw new Error('サーバーのデータ形式が壊れています'); }
  serverSession.rev = data.rev;
  setRemoteDb(db);
  setOpSender((op) => {
    if (!serverSession) return;
    serverSession.pendingOps.push(op);
    scheduleServerCommit();
  });
  // 自分の操作の楽観適用後にもコミットを試みる（通知で再スケジュール）
  serverSession.unsubscribe = subscribeStore(() => {
    if (serverSession && serverSession.pendingOps.length > 0) scheduleServerCommit();
  });
  setState({ role: 'server-child', peerCount: 1, status: '親機サーバーに接続しました', error: '', disconnectNotice: '', disconnectKind: '', serverOutage: false });
  void serverPollLoop();
}

function scheduleServerCommit() {
  if (!serverSession) return;
  if (serverSession.commitTimer) clearTimeout(serverSession.commitTimer);
  serverSession.commitTimer = setTimeout(() => { void serverCommit(); }, 250);
}

async function serverCommit(retry = 0): Promise<void> {
  const session = serverSession;
  if (!session || session.pendingOps.length === 0) return;
  const ops = session.pendingOps;
  // 楽観適用済みの現在DB（オーバーレイ）をそのまま送る
  const db = getRemoteDbSnapshot();
  if (!db) return;
  let res: Response;
  try {
    res = await serverFetch('/api/commit', {
      method: 'POST',
      body: JSON.stringify({ baseRev: session.rev, db }),
    });
  } catch {
    setState({ error: 'サーバーへ送信できません。回線を確認してください（再試行します）' });
    scheduleServerCommit();
    return;
  }
  if (res.ok) {
    const data = await res.json() as { rev: number };
    session.rev = data.rev;
    session.pendingOps = session.pendingOps.slice(ops.length);
    setState({ error: '' });
    if (session.pendingOps.length > 0) scheduleServerCommit();
    return;
  }
  if (res.status === 409 && retry < 5) {
    // 他端末が先に書いた: 最新DBを取り直し、自分の操作を再適用して再コミット
    const data = await res.json() as { rev: number; db: unknown };
    const fresh = parseLocalDb(JSON.stringify(data.db));
    if (!fresh) return;
    session.rev = data.rev;
    setRemoteDb(fresh);
    for (const op of ops) await applyRemoteOp(op);
    void serverCommit(retry + 1);
    return;
  }
  setState({ error: `サーバーへの保存に失敗しました（${res.status}）` });
}

async function serverPollLoop() {
  const session = serverSession;
  if (!session) return;
  while (serverSession === session && session.polling) {
    try {
      const res = await serverFetch(`/api/state?since=${session.rev}&wait=25`);
      if (serverSession !== session) return;
      if (res.status === 401) {
        serverDisconnect('親機サーバーとの接続が切れました（ペアリングコードが無効になりました）。自分のデータ表示に戻りました。再接続してください', true);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json() as { rev: number; db?: unknown; unchanged?: boolean };
      if (!data.unchanged && data.db && session.pendingOps.length === 0) {
        const db = parseLocalDb(JSON.stringify(data.db));
        if (db) { session.rev = data.rev; setRemoteDb(db); }
      } else if (!data.unchanged && data.db) {
        // 自分の未送信操作がある間は上書きせず、コミット競合解決に任せる
        scheduleServerCommit();
      }
      if (session.outageAnnounced) {
        session.outageAnnounced = false;
        setState({ error: '', disconnectNotice: '', disconnectKind: '', serverOutage: false, status: '親機サーバーに再接続しました' });
      } else if (state.error) setState({ error: '' });
    } catch {
      if (serverSession !== session) return;
      const msg = '親機サーバーとの接続が切れています。再接続を試みています…（書き込みは送信待ちになります）';
      if (!session.outageAnnounced) {
        session.outageAnnounced = true;
        setState({ error: msg, serverOutage: true });
        announceDisconnect(msg, 'server');
      } else {
        setState({ error: msg, serverOutage: true });
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

export function serverDisconnect(message: string, unexpected = false) {
  const session = serverSession;
  if (session) {
    session.polling = false;
    if (session.commitTimer) clearTimeout(session.commitTimer);
    session.unsubscribe?.();
    serverSession = null;
  }
  if (state.role === 'server-child') {
    setOpSender(null);
    setRemoteDb(null);
    setState({ role: 'none', peerCount: 0, pendingCount: 0, status: message, error: '', serverOutage: false });
  } else if (state.serverOutage) {
    setState({ serverOutage: false });
  }
  if (unexpected && message) announceDisconnect(message, 'server');
}

/** サーバー方式: 切断画面の「再接続」用。保存済みURL/コードでつなぎ直す */
export async function serverReconnect(): Promise<void> {
  const session = serverSession;
  if (!session) throw new Error('再接続先がありません。端末連携から接続し直してください');
  const { baseUrl, code } = session;
  serverDisconnect('');
  await serverConnect(baseUrl, code);
}

/** サーバー方式: この端末のローカルDBをサーバーへ送って正にする（移行用） */
export async function serverUploadLocalDb(): Promise<void> {
  if (!serverSession) throw new Error('サーバーに接続していません');
  const db = getDbSnapshot();
  const res = await serverFetch('/api/commit', {
    method: 'POST',
    body: JSON.stringify({ baseRev: serverSession.rev, db, force: true }),
  });
  if (!res.ok) throw new Error(`送信に失敗しました（${res.status}）`);
  const data = await res.json() as { rev: number };
  serverSession.rev = data.rev;
  serverSession.pendingOps = [];
  const fresh = parseLocalDb(JSON.stringify(db));
  if (fresh) setRemoteDb(fresh);
  setState({ status: 'この端末のデータをサーバーへ送りました', error: '' });
}
