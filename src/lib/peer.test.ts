import { beforeAll, describe, expect, it } from 'vitest';
import {
  ChunkReassembler, answerRejection, chunkMessage, decodeSignal, encodeSignal, stripSdp,
} from './peer';

// storeはlocalStorageを使うため、動的import前にスタブを用意する
const storage = new Map<string, string>();
beforeAll(() => {
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
    removeItem: (k: string) => { storage.delete(k); },
  };
});

describe('シグナリングコード符号化', () => {
  it('offer/answerが往復する', async () => {
    for (const kind of ['offer', 'answer'] as const) {
      const sdp = `v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\na=candidate:1 1 udp 1 192.168.0.10 50000 typ host\r\n`.repeat(8);
      const code = await encodeSignal({ v: 1, kind, sdp });
      expect(code.startsWith('TIMS1.')).toBe(true);
      const decoded = await decodeSignal(code);
      expect(decoded).toEqual({ v: 1, kind, sdp });
    }
  });
  it('空白・改行混じりでも読める', async () => {
    const code = await encodeSignal({ v: 1, kind: 'offer', sdp: 'v=0' });
    const messy = ` ${code.slice(0, 10)}\n${code.slice(10)} `;
    expect((await decodeSignal(messy)).sdp).toBe('v=0');
  });
  it('stripSdpは不要行だけ落として必須行と候補を残す', () => {
    const sdp = [
      'v=0', 'o=- 123 2 IN IP4 127.0.0.1', 's=-', 't=0 0',
      'a=group:BUNDLE 0', 'a=extmap-allow-mixed', 'a=msid-semantic: WMS',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
      'a=ice-ufrag:abcd', 'a=ice-pwd:secretsecretsecretsecret',
      'a=ice-options:trickle',
      'a=fingerprint:sha-256 AA:BB', 'a=setup:actpass', 'a=mid:0',
      'a=sctp-port:5000', 'a=max-message-size:262144',
      'a=candidate:1 1 udp 2113937151 192.168.0.10 50000 typ host generation 0',
      '',
    ].join('\r\n');
    const stripped = stripSdp(sdp);
    expect(stripped).not.toContain('group:BUNDLE');
    expect(stripped).not.toContain('extmap');
    expect(stripped).not.toContain('msid-semantic');
    expect(stripped).not.toContain('ice-options');
    expect(stripped).not.toContain('max-message-size');
    for (const keep of ['v=0', 'm=application', 'a=ice-ufrag:abcd',
      'a=fingerprint:sha-256 AA:BB', 'a=setup:actpass', 'a=sctp-port:5000',
      'a=candidate:1 1 udp']) {
      expect(stripped).toContain(keep);
    }
    expect(stripped.length).toBeLessThan(sdp.length);
  });
  it('版識別（edition）が往復し、コミケ版子機の逆接続だけ弾く', async () => {
    const comiketOffer = await decodeSignal(
      await encodeSignal({ v: 1, kind: 'offer', sdp: 'v=0', edition: 'comiket' }));
    expect(comiketOffer.edition).toBe('comiket');
    const localAnswer = await decodeSignal(
      await encodeSignal({ v: 1, kind: 'answer', sdp: 'v=0', edition: 'local' }));
    expect(answerRejection(localAnswer)).toBeNull();
    const comiketAnswer = await decodeSignal(
      await encodeSignal({ v: 1, kind: 'answer', sdp: 'v=0', edition: 'comiket' }));
    expect(answerRejection(comiketAnswer)).toContain('コミケ版は子機になれません');
    // 版識別の無い旧ローカル版コードは従来通り受け付ける
    const legacy = await decodeSignal(await encodeSignal({ v: 1, kind: 'answer', sdp: 'v=0' }));
    expect(legacy.edition).toBeUndefined();
    expect(answerRejection(legacy)).toBeNull();
  });
  it('形式違いはエラー', async () => {
    await expect(decodeSignal('hello')).rejects.toThrow();
    await expect(decodeSignal('TIMS1.xxxxx')).rejects.toThrow();
  });
});

describe('メッセージ分割', () => {
  it('大きいスナップショットが分割・再構成できる', () => {
    const text = JSON.stringify({ db: 'あ'.repeat(100000) });
    const parts = chunkMessage('m1', text);
    expect(parts.length).toBeGreaterThan(1);
    const r = new ChunkReassembler();
    let out: string | null = null;
    // 順序が入れ替わっても揃えば復元できる
    for (const part of [...parts].reverse()) out = r.push(part) ?? out;
    expect(out).toBe(text);
  });
  it('壊れたチャンクは無視する', () => {
    const r = new ChunkReassembler();
    expect(r.push('not json')).toBeNull();
    expect(r.push(JSON.stringify({ t: 'ping' }))).toBeNull();
  });
});

describe('子機オーバーレイと操作転送', () => {
  it('子機の書き込みは転送され、自分のlocalStorageは上書きされない', async () => {
    const store = await import('./store');
    // 親機側データを作る（この端末のローカルDBとして）
    const added = store.addMode('親機モード');
    expect(added.ok).toBe(true);
    const hostSnapshot = store.getDbSnapshot();
    const localBefore = storage.get(store.DB_STORAGE_KEY);
    expect(localBefore).toBeTruthy();

    // 子機として接続: 親機スナップショットをオーバーレイ表示
    const sent: unknown[] = [];
    store.setRemoteDb(JSON.parse(JSON.stringify(hostSnapshot)));
    store.setOpSender((op) => sent.push(op));
    expect(store.isChildConnected()).toBe(true);
    expect(store.getModes().map((m) => m.label)).toEqual(['親機モード']);

    // 子機で会計等の書き込み → 操作として転送され、表示にも楽観反映
    store.writeEntry('ev1', {
      id: 'sale-1', type: 'sale', createdAt: 1, actor: '誰か', total: 500,
      items: [], received: { '500': 1 }, change: {},
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'writeEntry', eventId: 'ev1' });
    expect(store.getEventData('ev1').entries).toHaveLength(1);
    // 自分のlocalStorageは不変
    expect(storage.get(store.DB_STORAGE_KEY)).toBe(localBefore);

    // 親機側で操作を適用すると台帳に入る（再転送はしない）
    store.setOpSender(null);
    store.setRemoteDb(null);
    const before = store.getEventData('ev1').entries.length;
    await store.applyRemoteOp(sent[0] as never);
    expect(store.getEventData('ev1').entries.length).toBe(before + 1);

    // 切断後は自分のデータ表示に戻る
    expect(store.isChildConnected()).toBe(false);
    expect(store.getModes().map((m) => m.label)).toEqual(['親機モード']);
  });

  it('複合操作は二重転送されない（受け渡し・取消）', async () => {
    const store = await import('./store');
    const sent: { kind: string }[] = [];
    store.setRemoteDb(store.getDbSnapshot());
    store.setOpSender((op) => sent.push(op));
    const transferId = store.writeTransferPair({
      fromMode: 'a', fromEventId: 'ev1', fromEventName: 'E1',
      toMode: 'b', toEventId: 'ev2', toEventName: 'E2',
      target: '誰か', actor: '誰か', counts: { '1000': 1 },
    });
    expect(sent.map((o) => o.kind)).toEqual(['writeTransferPair']);
    const out = store.getEventData('ev1').entries.find((e) => e.id === `${transferId}-out`)!;
    store.cancelEntry('ev1', out, '誰か');
    expect(sent.map((o) => o.kind)).toEqual(['writeTransferPair', 'cancelEntry']);
    store.setOpSender(null);
    store.setRemoteDb(null);
  });
});

describe('切断告知', () => {
  it('予期せぬ切断は告知が残り、確認で消える。意図的な切断では出ない', async () => {
    const peer = await import('./peer');
    peer.disconnectChild('切断しました。自分のデータ表示に戻りました');
    expect(peer.getPeerState().disconnectNotice).toBe('');
    const seq = peer.getPeerState().disconnectSeq;
    peer.disconnectChild('親機との接続が切れました。自分のデータ表示に戻りました。再ペアリングしてください', true);
    expect(peer.getPeerState().disconnectNotice).toContain('接続が切れました');
    expect(peer.getPeerState().disconnectSeq).toBe(seq + 1);
    peer.clearDisconnectNotice();
    expect(peer.getPeerState().disconnectNotice).toBe('');
    // サーバー通信断フラグは通常時は立たない（告知を閉じても下部表示用）
    expect(peer.getPeerState().serverOutage).toBe(false);
  });
});

describe('親機ゲスト識別', () => {
  it('hostGuestが接続コードを往復する（子機ゲスト固定用）', async () => {
    const offer = await decodeSignal(await encodeSignal(
      { v: 1, kind: 'offer', sdp: 'v=0', hostGuest: true }));
    expect(offer.hostGuest).toBe(true);
    const legacy = await decodeSignal(await encodeSignal(
      { v: 1, kind: 'offer', sdp: 'v=0' }));
    expect(legacy.hostGuest).toBeUndefined();
  });
});
