import { beforeAll, describe, expect, it } from 'vitest';
import {
  ChunkReassembler, chunkMessage, decodeSignal, encodeSignal,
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
