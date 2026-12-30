import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AddIcon, Alert, AmountKeypad, Box, PriceField, Button, Card,
  CardContent, CircularProgress, Divider, EditIcon, FormControl,
  Grid, IconButton, InputLabel, List, ListItem, ListItemText, ToggleButton,
  DownloadIcon, MenuItem, Paper, PersonAddIcon, RemoveIcon,
  ConfirmGuide, DateSettingField, PageNav, ScanTransition, ScreenNote, Select, SettingRow, SettingScreen, TableNote,
  TenKey, TextSettingField,
  Stack, TextField,
  installPressHold, isSelectScreenOpen, registerLeaveGuard, requestLeave,
  triggerScanTransition, usePager, usePressTransition,
  Tooltip, Typography, VolumeOffIcon, VolumeUpIcon,
} from './ui';
import './tims.css';
import {
  Counts,
  DENOMINATIONS,
  GUEST_NAME,
  EventInfo,
  Item,
  LedgerEntry,
  ModeId,
  SaleDiscount,
  SaleLine,
  UserInfo,
  addCounts,
  usesSharedCatalog,
  countsTotal,
  emptyCounts,
  isDiscountItem,
  discountTargetSelection,
  discountTargetsAll,
  toggleDiscountTarget,
  isSetItem,
  itemRecipients,
  keypadNextValue,
  itemVariation,
  registerEntries,
  variationAxisValues,
  findVariationItem,
  addVariationSelection,
  normalizeCounts,
  yen,
} from './lib/types';
import { makeChange, makePartialChange, settleAllocation } from './lib/money';
import {
  Aggregate, aggregate, buildSaleLine, ledgerToJournalCsv, maxCartQty,
  orderUsersSelfFirst, remainingStock, isLowCash, settlementProgress, userItemSales,
  appliedDiscountAmounts, entryDiscount, entryDiscounts, entrySquareAmount, saleSubtotal,
} from './lib/ledger';
import {
  addMode,
  archiveUser,
  cancelEntry,
  getArchivedUsers,
  getModes,
  getStorageWarning,
  getEventData,
  getEvents,
  getItemsOf,
  getUsers,
  isDemo,
  newId,
  saveUserWithModes,
  resetDemo,
  subscribeStore,
  writeEntry,
  writeEvent,
  writeItem,
  writeTransferPair,
  getRemoteDbSnapshot,
  importDbToLocal,
} from './lib/store';
import {
  childJoinWithOfferCode, disconnectChild, getPeerState, hostAcceptAnswerCode,
  hostCreateOfferCode, hostDisconnectAll, serverConnect, serverDisconnect,
  serverUploadLocalDb, setHostGuest, subscribePeer, clearDisconnectNotice, serverReconnect,
} from './lib/peer';
// 親機サーバーの実ファイル内容を埋め込み、アプリからDLできるようにする
// （Pages配信でも確実に取得でき、リポジトリの server.mjs と常に一致する）
import serverSource from '../server.mjs?raw';
import { collectUserNames, membershipModesOf, unionNames, validateUserName } from './lib/users';
import {
  UserManageOrigin,
  resolveUserEditSelection,
  resolveUserManageClose,
} from './lib/nav';

const SELECTION_KEY = `register-local-selection-v2${isDemo ? '-demo' : ''}`;
const SOUND_KEY = 'register-local-sound-v1';
const BRIGHTNESS_KEY = 'register-local-brightness-v1';
// exe: 明るさは4→3→2→1→0→4の5段階（HSL輝度+段階/45）。CSS filterで近似
const BRIGHTNESS_LEVELS = [1, 0.94, 0.89, 0.83, 0.78];

// ---- E233系 TIMS モニタ再現デザイン ----
// exe逆解析（IL定数・パレット・描画メソッド）と操作動画を参考に、
// レイアウト・配色・挙動のみを自前実装で再現する（素材・コードの流用なし）。
// グラデーション・装飾なし。解析メモ: tims-research/exe-analysis.md
const TIMS = {
  // exe逆解析値: Monitor.TIMSColorsパレット索引に明るさ既定4（HSL輝度+4/45）を適用した表示色
  bezel: '#000000',
  header: '#000000',      // 索引0（黒は明るさ変換なし）
  bg: '#5b6862',          // 索引229 画面地
  panel: '#475555',       // 索引228 パネル・表示域（TIMSControl既定）
  panelDark: '#373f46',   // 索引227
  panelLight: '#98a4b8',  // 索引253
  line: '#d6d6d9',        // 索引232 罫線・既定文字
  lineDim: '#98a4b8',     // 索引253
  text: '#ffffff',        // 索引215
  textDim: '#d6d6d9',     // 索引232
  green: '#a9fcc3',       // 索引195 画面タイトル
  cyan: '#41fbff',        // 索引185 強調
  cyanPale: '#aae2ff',    // 索引161
  yellow: '#fffb3c',      // 索引210 警告・強調
  red: '#ff403c',         // 索引30 エラー帯
  blue: '#365e79',        // 索引252 ボタン面（DrawNormal）
  blueHover: '#365e79',
  bluePressed: '#31556a', // 索引246
  blueBorder: '#ffffff',
  // 立体ベベル（DrawNormal配列: 215/250/217/253/246/227/226）
  bevelLight: '#ffffff',
  bevelLight2: '#b7c2d4',
  bevelDark: '#1e3c3c',
  bevelDark2: '#31556a',
  bevelInnerLight: '#98a4b8',
  bevelInnerDark: '#373f46',
  selectedBg: '#fff6c3',  // 索引240 選択中（DrawNormalChecked）
  selectedText: '#000000',// 索引0
} as const;

// 画面コード（実車 TIMS の画面ID体系に寄せて割り当て）
const SCREEN_CODES = {
  menu: 'C00AA',     // 機能一覧（exeの車掌メニュー画面）
  mode: 'S00AB',     // モード選択（exeの初期選択画面）
  user: 'D13AA',     // 駅名選択風（ユーザー選択）
  event: 'D00AA',    // イベント選択
  register: 'D01AB', // レジ
  items: 'C07AA',    // 商品
  discounts: 'C07AH', // 値引き一覧（独立画面）
  cash: 'C08AA',     // レジ金
  history: 'S00AA',  // 履歴
  summary: 'D01AA',  // 集計・精算
} as const;
// タイトルは TIMS 固有文言ではなくレジアプリの用語にする（画面コードのみ残す）
const SCREEN_TITLES = {
  menu: 'メニュー',
  mode: '初期選択',
  user: 'ユーザー選択',
  event: 'イベント選択',
  register: 'レジ',
  items: '商品',
  discounts: '値引き',
  cash: 'レジ金',
  history: '履歴',
  summary: '集計・精算',
} as const;

// ---- TIMSビープ音（WebAudio生成、素材なし） ----
// exe Monitor.SinWave のIL確認済み仕様に合わせる:
// 2900Hz、波形は amp*(sinθ+sin2θ)/2（基音＋等振幅の2倍音）、
// 振幅 amp=2^12（音量既定2のとき。int16フルスケール比 4096/32767）、
// 包絡なし（定振幅で即開始・即終了）、44100Hz生成。
// タッチ音0.1秒、警告音0.2秒（exeでは警告は0.2秒無音を挟んでループ再生）。
let audioCtx: AudioContext | null = null;
function beep(ms = 100, delaySec = 0) {
  try {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const t0 = audioCtx.currentTime + delaySec;
    const gain = audioCtx.createGain();
    // 基音・2倍音とも amp/2 = 4096/2/32767
    gain.gain.value = 4096 / 2 / 32767;
    gain.connect(audioCtx.destination);
    for (const freq of [2900, 5800]) {
      const osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      osc.start(t0);
      osc.stop(t0 + ms / 1000);
    }
  } catch { /* 音が出せない環境では無視 */ }
}
function confirmBeep() {
  beep(200);
}
/** エラー音: exe音色のまま短いビープ3回連続（通常タッチ音・確定音と区別）。
 * 押下直後のタッチ音と重ならないよう少し遅らせて鳴らす。 */
function errorBeep() {
  for (let i = 0; i < 3; i += 1) beep(70, 0.14 + i * 0.13);
}
/** 画面側からエラー音を要求する（音OFF時はApp側で無音のまま） */
function requestErrorBeep() {
  window.dispatchEvent(new Event('tims-error-beep'));
}


// ---- 全画面遷移（TIMS にはモーダルダイアログが無い） ----
// 設定・入力・確認はすべて画面コード付きの全画面として表示する。
// ブラウザの戻る操作は history に1段積んで受け、入力途中なら破棄確認画面を出す。
const CLOSE_LABELS = ['戻る'];

// 履歴管理の根本方針: 閉じる際に history.back() は呼ばない。
// back() は非同期トラバーサルで、差し替え遷移（ユーザー管理→編集など）では
// 後始末の back() と新画面の pushState が競合し、履歴の現在位置が表示中の
// 画面とずれて、後のキャンセルで余分に1段戻ってページごと離脱していた。
// 代わりに、閉じた画面の履歴エントリは replaceState で「消費済み」に印を付け、
// 全画面が開いていない状態でブラウザの戻る/進むが消費済み（または閉じた画面の）
// エントリに着地したら、自動で1段戻って読み飛ばす。初期エントリ（state=null）
// では止まるので、アプリ外への離脱は通常のブラウザ挙動どおり。
let openFullScreens = 0;
let fullScreenSeq = 0;
let globalPopSkipInstalled = false;
function installGlobalPopSkip() {
  if (globalPopSkipInstalled) return;
  globalPopSkipInstalled = true;
  window.addEventListener('popstate', () => {
    if (openFullScreens > 0) return;
    const s = window.history.state as
      | { timsScreen?: string; timsConsumed?: boolean }
      | null;
    if (s && (s.timsScreen || s.timsConsumed)) window.history.back();
  });
}

function FullScreen(props: {
  code: string;
  title: string;
  onClose: () => void;
  /** 入力破棄確認の対象にするか（会計確認など即時反映画面は false） */
  trackDirty?: boolean;
  children: React.ReactNode;
}) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // 下部帯「メニュー」「レジ」から破棄確認を経て遷移する場合の遷移先
  const pendingAfterRef = useRef<(() => void) | null>(null);
  const press = usePressTransition();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const initialSnapshotRef = useRef<string | null>(null);
  // 未変更判定: 開いた時点の入力値スナップショットと比較する。
  // 設定行を開いて未変更で戻る・値を元に戻す等では破棄確認を出さない。
  const snapshot = () => {
    const body = rootRef.current?.querySelector('[data-screen-body]');
    if (!body) return '';
    const clone = body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.tselect-screen, .talert, .tscreen-note, .tpage-nav, button')
      .forEach((el) => el.remove());
    const inputs = Array.from(body.querySelectorAll('input'))
      .filter((el) => !el.closest('.tselect-screen'))
      .map((el) => (el as HTMLInputElement).value).join('|');
    const pressed = Array.from(body.querySelectorAll('[aria-pressed="true"]'))
      .filter((el) => !el.closest('.tselect-screen'))
      .map((el) => el.getAttribute('aria-label') ?? el.textContent ?? '').join('|');
    return `${(clone.textContent ?? '').replace(/\s+/g, ' ')}#${inputs}#${pressed}`;
  };
  const isDirty = () => props.trackDirty !== false
    && initialSnapshotRef.current !== null
    && snapshot() !== initialSnapshotRef.current;
  const stateRef = useRef({ dirty: false, confirmDiscard: false, closed: false });
  stateRef.current.confirmDiscard = confirmDiscard;
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  const screenIdRef = useRef(0);
  if (screenIdRef.current === 0) screenIdRef.current = ++fullScreenSeq;
  // 自分の履歴エントリが現在位置なら「消費済み」に印を付ける（戻らない）
  const markConsumed = () => {
    const s = window.history.state as { timsId?: number } | null;
    if (s?.timsId === screenIdRef.current) {
      window.history.replaceState({ timsConsumed: true }, '');
    }
  };

  useEffect(() => {
    initialSnapshotRef.current = snapshot();
    installGlobalPopSkip();
    openFullScreens += 1;
    const entry = { timsScreen: props.code, timsId: screenIdRef.current };
    window.history.pushState(entry, '');
    const onPop = () => {
      if (stateRef.current.closed) return;
      // Select置換の選択画面が開いている間の戻るは、選択画面だけを閉じて
      // この入力画面へ戻るためのもの。ここでは閉じない
      if (isSelectScreenOpen()) return;
      if (stateRef.current.confirmDiscard) {
        // 破棄確認中の戻る = 入力画面へ戻る
        pendingAfterRef.current = null;
        setConfirmDiscard(false);
        window.history.pushState(entry, '');
      } else if (isDirty()) {
        setConfirmDiscard(true);
        window.history.pushState(entry, '');
      } else {
        stateRef.current.closed = true;
        onCloseRef.current();
      }
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      openFullScreens -= 1;
      // 確定・差し替え等で親が閉じた場合も、自分のエントリに消費済みの印を付ける
      if (!stateRef.current.closed) {
        stateRef.current.closed = true;
        markConsumed();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ボタン等で閉じる場合は履歴を戻さず、自分のエントリに消費済みの印を付ける
  const close = () => {
    if (stateRef.current.closed) return;
    stateRef.current.closed = true;
    markConsumed();
    onCloseRef.current();
  };

  // 下部帯「メニュー」「レジ」からの離脱: 入力途中なら破棄確認を挟み、
  // 「破棄して戻る」で閉じてから遷移先へ進む。未変更ならそのまま閉じて遷移。
  // 設定行から開いたサブ入力（名称設定等）の未設定分は、その画面の「戻る」と
  // 同じく確認なしで破棄される（親フォームの入力途中判定は従来通り）。
  useEffect(() => registerLeaveGuard((navigate) => {
    if (stateRef.current.closed) return false;
    if (stateRef.current.confirmDiscard) {
      pendingAfterRef.current = navigate;
      return true;
    }
    if (isDirty()) {
      pendingAfterRef.current = navigate;
      setConfirmDiscard(true);
      return true;
    }
    close();
    navigate();
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  if (confirmDiscard) {
    return (
      <Box data-scan-screen="discard" sx={{ height: '100%', minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <ScreenTitleRow code="C07CB" title="入力破棄確認" />
        <ScreenBody>
          <Alert severity="error" sx={{ mb: 1 }}>入力途中の内容は保存されません</Alert>
          <Typography>入力途中の内容があります。破棄して戻りますか？</Typography>
        </ScreenBody>
        <ScreenNote>入力に戻る場合は「入力に戻る」を押してください。</ScreenNote>
        <ScreenActions>
          <Button onClick={() => { pendingAfterRef.current = null; setConfirmDiscard(false); }}>入力に戻る</Button>
          <Button
          color="error" variant="contained" className="tbtn-set-blink"
          onClick={() => {
            const after = pendingAfterRef.current;
            pendingAfterRef.current = null;
            close();
            after?.();
          }}
        >破棄して戻る</Button>
        </ScreenActions>
      </Box>
    );
  }
  return (
    <Box
      ref={rootRef}
      data-fullscreen={props.code}
      sx={{ height: '100%', minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
      onClickCapture={(e: React.MouseEvent) => {
        const btn = (e.target as HTMLElement).closest('button');
        if (!btn) return;
        // 入れ子の全画面（会計確認内の値引き選択・入力等）のボタンは
        // 内側の画面が処理する。外側が「戻る」を横取りして閉じない
        if (btn.closest('[data-fullscreen]') !== rootRef.current) return;
        // 全画面選択（Select置換）内のボタンは選択画面自身が処理する
        if (btn.closest('.tselect-screen')) return;
        const label = (btn.textContent ?? '').trim();
        // 2段階画面の「戻る」（1段階目へ）は画面を閉じず、ボタン自身の
        // 遷移待ち＋走査で段階を戻す
        if (btn.classList.contains('tbtn-stage-back')) return;
        if (CLOSE_LABELS.includes(label)) {
          // 戻るも遷移系ボタンとして凹み→戻り→遷移の待ちを適用する
          e.preventDefault();
          e.stopPropagation();
          press.run(() => {
            pendingAfterRef.current = null;
            if (isDirty()) setConfirmDiscard(true);
            else close();
          });
        }
      }}
    >
      <ScreenTitleRow code={props.code} title={props.title} />
      {props.children}
    </Box>
  );
}

export function titleScale(title: string): number {
  // exeはZoom横2倍。長いタイトルはスマホ幅からはみ出さないよう倍率を落とす
  return Math.min(2, 19.4 / Math.max(title.length, 1));
}

function ScreenTitleRow(props: { code: string; title: string }) {
  return (
    <Box
      sx={{
        flexShrink: 0, display: 'flex', alignItems: 'center', gap: { xs: 1.5, md: 4 },
        px: { xs: 1.5, md: 3 }, py: 0.25, borderBottom: `1px solid ${TIMS.lineDim}`,
      }}
    >
      <Typography data-halfwidth sx={{ fontSize: 16, color: '#ffffff' }}>{props.code}</Typography>
      <span className="ttitle" style={{ transform: `scaleX(${titleScale(props.title)})` }}>{props.title}</span>
    </Box>
  );
}

function ScreenBody(props: { children: React.ReactNode }) {
  return (
    <Box data-screen-body className="tscreen-body">
      <Box className="tscreen-body-inner">{props.children}</Box>
    </Box>
  );
}

function ScreenActions(props: { children: React.ReactNode; className?: string }) {
  // 操作ボタン段（最下部黒帯の上。exeのprevious/nextボタン位置相当）
  return (
    <Box className={['toperation-row', props.className ?? ''].join(' ')}>
      {props.children}
    </Box>
  );
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 250);
    return () => clearInterval(id);
  }, []);
  return now;
}
const pad2 = (n: number) => String(n).padStart(2, '0');
function formatDateTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

interface Selection {
  mode: ModeId | null;
  user: string | null;
  eventId: string | null;
}

function loadSelection(): Selection {
  try {
    const raw = localStorage.getItem(SELECTION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Selection;
      if (parsed.mode !== null && !getModes().some((m) => m.id === parsed.mode)) {
        return { mode: null, user: null, eventId: null };
      }
      return parsed;
    }
  } catch { /* ignore */ }
  return { mode: null, user: null, eventId: null };
}

function useStoreTick() {
  const [, setTick] = useState(0);
  useEffect(() => subscribeStore(() => setTick((t) => t + 1)), []);
}

function useWakeLock(enabled: boolean) {
  const lockRef = useRef<{ release: () => Promise<void> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const request = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (enabled && nav.wakeLock && document.visibilityState === 'visible') {
          lockRef.current = await nav.wakeLock.request('screen');
        }
      } catch { /* 非対応・拒否時は無視 */ }
    };
    if (enabled) void request();
    const onVis = () => {
      if (!cancelled && enabled && document.visibilityState === 'visible') void request();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void lockRef.current?.release().catch(() => undefined);
      lockRef.current = null;
    };
  }, [enabled]);
}

// ---------------- 共通部品 ----------------

function CountsEditor(props: {
  value: Counts;
  onChange: (c: Counts) => void;
  maxCounts?: Counts;
  label?: string;
  /** 枚数設定テンキー画面の画面コード（親画面に合わせる） */
  code?: string;
  /** 表示する金種を絞る（お釣り手動指定で在庫のある金種だけ出す等） */
  denominations?: number[];
}) {
  // ＋/−増減に加え、金種の行を押すと全画面テンキーで枚数を直接設定できる
  const [editing, setEditing] = useState<number | null>(null);
  const [pending, setPending] = useState(0);
  const freshRef = useRef(true);
  const press = usePressTransition();
  const value = normalizeCounts(props.value);
  const setCount = (denom: number, n: number) => {
    const next = { ...value, [String(denom)]: Math.max(0, Math.trunc(n) || 0) };
    props.onChange(next);
  };
  const hasMax = props.maxCounts !== undefined;
  return (
    <Box className="tcounts-editor">
      {props.label && (
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
          {props.label}
          <span className="tcounts-hint">（行タップで枚数設定）</span>
        </Typography>
      )}
      <div className="ttable-wrap">
        <table className="ttable tcounts-table">
          <thead>
            <tr>
              <th className="num col-denom">{hasMax ? '金種（在庫）' : '金種'}</th>
              <th className="ctr col-count-ctrl">枚数</th>
              <th className="num col-amount">金額</th>
            </tr>
          </thead>
          <tbody>
            {(props.denominations ?? DENOMINATIONS).map((d) => {
              const count = value[String(d)] || 0;
              const max = hasMax ? props.maxCounts![String(d)] || 0 : undefined;
              const over = max !== undefined && count > max;
              return (
                <tr
                  key={d}
                  className={over ? 'tover tcount-row' : 'tcount-row'}
                  onClick={() => press.run(() => { setPending(count); freshRef.current = true; setEditing(d); })}
                  aria-label={`${d.toLocaleString()}円 ${count}枚。押して枚数設定`}
                >
                  <td className="num tcount-denom">
                    {d.toLocaleString()}円
                    {hasMax && <span className="tcount-stock">（{max}）</span>}
                  </td>
                  <td className="ctr tcount-cell">
                    <span className="tcount-ctrl">
                      <IconButton size="small" aria-label={`${d.toLocaleString()}円を1枚減らす`} onClick={(e: React.MouseEvent) => { e.stopPropagation(); setCount(d, count - 1); }} disabled={count <= 0}>
                        <RemoveIcon />
                      </IconButton>
                      <TextField
                        size="small"
                        variant="standard"
                        type="number"
                        value={count}
                        onChange={(e) => setCount(d, Number(e.target.value))}
                        onClick={(e: React.MouseEvent) => e.stopPropagation()}
                        inputProps={{ min: 0, inputMode: 'numeric', 'aria-label': `${d.toLocaleString()}円の枚数` }}
                        error={over}
                      />
                      <IconButton size="small" aria-label={`${d.toLocaleString()}円を1枚増やす`} onClick={(e: React.MouseEvent) => { e.stopPropagation(); setCount(d, count + 1); }}>
                        <AddIcon />
                      </IconButton>
                    </span>
                  </td>
                  <td className="num tcount-amount">{yen(d * count)}</td>
                </tr>
              );
            })}
            <tr className="ttotal">
              <td className="tcount-denom">合計</td>
              <td className="tcount-cell" />
              <td className="num tcount-amount">{yen(countsTotal(value))}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {editing !== null && (
        <SettingScreen
          code={props.code ?? 'C01AA'}
          title="枚数設定"
          bodyClassName="tprice-keypad-body"
          note={hasMax
            ? `${editing.toLocaleString()}円の在庫は ${props.maxCounts![String(editing)] || 0}枚です。`
            : undefined}
          onClose={() => setEditing(null)}
          onSet={() => setCount(editing, pending)}
          onKeyDown={(e) => {
            if (/^[0-9]$/.test(e.key)) {
              const fresh = freshRef.current; freshRef.current = false;
              setPending((v) => keypadNextValue(v, e.key, fresh) ?? v);
            } else if (e.key === 'Backspace') {
              freshRef.current = false;
              setPending((v) => Math.trunc(v / 10));
            }
          }}
        >
          <AmountKeypad
            label={`${editing.toLocaleString()}円の枚数`}
            unit="枚"
            value={pending}
            onChange={setPending}
          />
        </SettingScreen>
      )}
    </Box>
  );
}

function DenomChips({ counts, large }: { counts: Counts; large?: boolean }) {
  const c = normalizeCounts(counts);
  // 渡さない金種も0枚で全10金種を表示し、他の金種表と揃える
  // （0枚行は灰色文字で区別。行数が固定なので行が巨大に伸びない）
  return (
    <div className="ttable-wrap">
      <table className={large ? 'ttable tchange-table' : 'ttable'}>
        <thead><tr><th className="num col-denom">金種</th><th className="num col-count">枚数</th><th className="num col-amount">金額</th></tr></thead>
        <tbody>
          {DENOMINATIONS.map((d) => (
            <tr key={d} className={(c[String(d)] || 0) === 0 ? 'tdenom-zero' : undefined}>
              <td className="num tdenom-denom">{d.toLocaleString()}円</td>
              <td className="num tdenom-count">{c[String(d)]}枚</td>
              <td className="num tdenom-amount">{yen(d * (c[String(d)] || 0))}</td>
            </tr>
          ))}
          <tr className="ttotal"><td className="tdenom-denom">合計</td><td className="tdenom-count" /><td className="num tdenom-amount">{yen(countsTotal(c))}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function UserSelect(props: {
  users: string[];
  value: string;
  onChange: (u: string) => void;
  label: string;
  disabled?: boolean;
  code?: string;
  /** 指定時は案内設定風の設定行で表示（ラベルボタン文言。ボタン幅に収まる短い文言） */
  settingLabel?: string;
  separator?: boolean;
}) {
  const select = (
    <Select
      code={props.code} label={props.label} title="ユーザー選択"
      settingLabel={props.settingLabel} separator={props.separator}
      disabled={props.disabled}
      value={props.value} onChange={(e) => props.onChange(e.target.value)}
    >
      {(props.users.includes(props.value) ? props.users : [...props.users, props.value]).map((u) => (
        <MenuItem key={u} value={u}>{u}</MenuItem>
      ))}
    </Select>
  );
  if (props.settingLabel) return select;
  return (
    <FormControl fullWidth disabled={props.disabled}>
      <InputLabel>{props.label}</InputLabel>
      {select}
    </FormControl>
  );
}

function UserMultiSelect(props: {
  users: string[];
  values: string[];
  onChange: (users: string[]) => void;
  label: string;
  disabled?: boolean;
  code?: string;
  /** 指定時は案内設定風の設定行で表示（ラベルボタン文言） */
  settingLabel?: string;
}) {
  const options = [
    ...props.users,
    ...props.values.filter((v) => !props.users.includes(v)),
  ];
  const select = (
      <Select
        code={props.code}
        label={props.label}
        settingLabel={props.settingLabel}
        title="ユーザー選択"
        value={props.values[0] ?? ''}
        multiple
        values={props.values}
        onChangeMultiple={props.onChange}
        note="売上を受け取るユーザーをすべて選択してください"
      >
        {options.map((u) => (
          <MenuItem key={u} value={u}>{u}</MenuItem>
        ))}
      </Select>
  );
  if (props.settingLabel) return select;
  return (
    <FormControl fullWidth disabled={props.disabled}>
      <InputLabel>{props.label}</InputLabel>
      {select}
    </FormControl>
  );
}

// 略称は上部帯灰パネルと下部表示3行目（物理的に収まらない表示域）専用。
// 選択画面・設定行・注記等は登録名そのまま（modeLabel）を使う
const MODE_SHORT: Record<string, string> = {
  maku: 'モードA',
  yakiri: '本部',
  'yakiri-kansai': '支部',
};

function modeLabel(mode: ModeId): string {
  return getModes().find((m) => m.id === mode)?.label ?? mode;
}
function modeShort(mode: ModeId): string {
  return MODE_SHORT[mode] ?? modeLabel(mode);
}

function ModeAddScreen(props: {
  existingLabels: string[];
  onClose: () => void;
  /** 成功時は ''、失敗時はエラーメッセージを返す */
  onSave: (name: string) => string;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const valid = name.trim() !== '' && !props.existingLabels.includes(name.trim());
  const save = () => {
    const err = props.onSave(name);
    if (err) setError(err);
  };
  return (
    <FullScreen code="S00AB" title="モード追加" onClose={props.onClose}>
      <ScreenBody>
        <div className="tsetting-table-wrap">
          <div className="tsetting-table">
            <TextSettingField
              label="モード名" code="S00AB" title="モード名設定"
              value={name}
              validate={(v) =>
                v.trim() !== '' && props.existingLabels.includes(v.trim())
                  ? '既に登録されています'
                  : ''
              }
              onChange={(v) => { setName(v); setError(''); }}
            />
          </div>
          {error !== '' && (
            <TableNote severity="error">※{error}</TableNote>
          )}
          <TableNote>
            ※追加したモードはユーザー0人から始まります。イベント・商品・台帳はモードごとに独立し、他モードとの受け渡しもできます。
          </TableNote>
        </div>
      </ScreenBody>
      <ConfirmGuide action="追加" />
      <ScreenActions>
        <Button onClick={props.onClose}>戻る</Button>
        <Button
          variant="contained"
          className={valid ? 'tbtn-set-blink' : undefined}
          onClick={save}
          disabled={!valid}
        >
          追加
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

function UserNameScreen(props: {
  title: string;
  initialName: string;
  existingNames: string[];
  excludeName?: string;
  /** 現在の所属モード（追加時は現在モードのみ） */
  initialModes: ModeId[];
  onClose: () => void;
  onSave: (name: string, modes: ModeId[]) => Promise<void>;
  /** 編集時のみ: このユーザーをアーカイブする（確認画面は内部で出す） */
  onArchive?: () => Promise<void>;
}) {
  const [name, setName] = useState(props.initialName);
  const [modes, setModes] = useState<ModeId[]>(props.initialModes);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const valid =
    validateUserName(name, props.existingNames, props.excludeName).ok &&
    modes.length >= 1;
  const save = async () => {
    const v = validateUserName(name, props.existingNames, props.excludeName);
    if (!v.ok) {
      setError(v.error);
      return;
    }
    setSaving(true);
    try {
      await props.onSave(v.name, modes);
      props.onClose();
    } catch {
      setError('保存に失敗しました。もう一度お試しください');
      setSaving(false);
    }
  };
  if (confirmArchive && props.onArchive) {
    return (
      <FullScreen code="C07CE" title="ユーザーアーカイブ確認" trackDirty={false} onClose={() => setConfirmArchive(false)}>
        <ScreenBody>
          <Alert severity="error" sx={{ mb: 1 }}>このユーザーをアーカイブします</Alert>
          <Typography>
            「{props.initialName}」はすべてのモードから除外され、ユーザー選択・
            受取人選択に出なくなります。過去の台帳・商品の記録と集計・精算の
            金額は残ります。ユーザー管理から復帰でき、復帰時はアーカイブ前の
            所属モードに戻ります。
          </Typography>
        </ScreenBody>
        <ScreenNote>アーカイブしない場合は「戻る」を押してください。</ScreenNote>
        <ConfirmGuide verb="内容を確認後" action="アーカイブする" />
        <ScreenActions>
          <Button onClick={() => setConfirmArchive(false)} disabled={saving}>戻る</Button>
          <Button
            color="error" variant="contained" className="tbtn-set-blink" disabled={saving}
            onClick={() => {
              setSaving(true);
              void props.onArchive!()
                .then(() => props.onClose())
                .catch(() => { setSaving(false); setConfirmArchive(false); setError('アーカイブに失敗しました'); });
            }}
          >
            アーカイブする
          </Button>
        </ScreenActions>
      </FullScreen>
    );
  }
  return (
    <FullScreen code="C07AC" title={props.title} onClose={props.onClose}>
      <ScreenBody>
        <div className="tsetting-table-wrap">
          <div className="tsetting-table">
            <TextSettingField
              label="ユーザー名"
              code="C07AC"
              title="ユーザー名設定"
              value={name}
              validate={(v) => {
                const r = validateUserName(v, props.existingNames, props.excludeName);
                return r.ok ? '' : r.error;
              }}
              onChange={(v) => { setName(v); setError(''); }}
            />
            {/* 所属モードは全画面の複数選択（ローカル版でモードが増えても
                トグル群が縦に溢れない。最低1つ必須は表内注記で案内） */}
            <Select
              code="C07AC"
              label="所属モード（複数選択可）"
              title="所属モード選択"
              settingLabel="所属モード"
              separator
              multiple
              value={modes[0] ?? ''}
              values={modes}
              onChangeMultiple={(values) => setModes(values as ModeId[])}
              note="所属するモードをすべて選択してください"
            >
              {getModes().map((def) => ({ id: def.id, label: def.label })).map((m) => (
                <MenuItem key={m.id} value={m.id}>{m.label}</MenuItem>
              ))}
            </Select>
          </div>
          {modes.length === 0 && (
            <TableNote severity="error">
              ※所属モードを1つ以上選択してください
            </TableNote>
          )}
          {error !== '' && (
            <TableNote severity="error">※{error}</TableNote>
          )}
          {props.excludeName && (
            <TableNote>
              ※名前を変更すると、過去の商品・台帳内の「{props.excludeName}」の記録も新しい名前に書き換わります。
              所属から外したモードでも、過去の記録と集計は残ります。
            </TableNote>
          )}
        </div>
      </ScreenBody>
      <ConfirmGuide action="保存" />
      <ScreenActions>
        <Button onClick={props.onClose} disabled={saving}>戻る</Button>
        {props.onArchive && (
          <Button color="error" onClick={() => setConfirmArchive(true)} disabled={saving}>
            アーカイブ
          </Button>
        )}
        <Button variant="contained" className={valid && !saving ? 'tbtn-set-blink' : undefined} onClick={() => void save()} disabled={!valid || saving}>
          {saving ? '保存中…' : '保存'}
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

function UserManageScreen(props: {
  mode: ModeId;
  users: UserInfo[];
  usersByMode: Record<ModeId, UserInfo[]>;
  existingNames: string[];
  archivedUsers: UserInfo[];
  onClose: () => void;
  onAdd: (name: string, modes: ModeId[]) => Promise<void>;
  onRename: (user: UserInfo, name: string, modes: ModeId[]) => Promise<void>;
  onArchive: (user: UserInfo, archived: boolean) => Promise<void>;
}) {
  const [showArchivedUsers, setShowArchivedUsers] = useState(false);
  const listedUsers = showArchivedUsers ? props.archivedUsers : props.users;
  const pager = usePager(listedUsers.length, 52, { reservedHeight: 25 });
  const [editing, setEditing] = useState<UserInfo | 'new' | null>(null);
  // 一覧⇔編集の内部遷移にも画面更新ラグ（走査）を適用する
  const editingMountedRef = useRef(false);
  useEffect(() => {
    if (!editingMountedRef.current) { editingMountedRef.current = true; return; }
    triggerScanTransition();
  }, [editing]);
  const existingNames = props.existingNames;
  if (editing) {
    return (
      <UserNameScreen
        title="ユーザー編集"
        initialName={editing === 'new' ? '' : editing.name}
        existingNames={existingNames}
        excludeName={editing === 'new' ? undefined : editing.name}
        initialModes={
          editing === 'new'
            ? [props.mode]
            : membershipModesOf(props.usersByMode, props.mode, editing, Object.keys(props.usersByMode))
        }
        onClose={() => setEditing(null)}
        onSave={(name, modes) =>
          editing === 'new'
            ? props.onAdd(name, modes)
            : props.onRename(editing, name, modes)
        }
        onArchive={editing === 'new' ? undefined : () => props.onArchive(editing, true)}
      />
    );
  }
  return (
      <FullScreen code="C07AD" title="ユーザー管理" trackDirty={false} onClose={props.onClose}>
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', p: 1, gap: 1 }}>
          <div className="ttable-wrap tpaged-list" ref={pager.ref}>
          <div className="tlist-head"><span style={{ flex: 1 }}>ユーザー</span><span>操作</span></div>
          <List className="trows-52">
            {listedUsers.slice(pager.start, pager.end).map((u) => (
              <ListItem
                key={u.id}
                divider
                secondaryAction={
                  showArchivedUsers ? (
                    <Button size="small" onClick={() => void props.onArchive(u, false)}>
                      復帰
                    </Button>
                  ) : (
                    <IconButton transition className="tedit-btn" aria-label={`${u.name} の名前を変更`} onClick={() => setEditing(u)}>
                      <EditIcon />
                    </IconButton>
                  )
                }
              >
                <ListItemText
                  primary={u.name}
                  secondary={showArchivedUsers ? 'アーカイブ済み（全モードから除外）' : undefined}
                />
              </ListItem>
            ))}
          </List>
          </div>
        </Box>
        <ScreenNote>
          台帳の参照を守るため、ユーザーの削除はできません。代わりに編集画面から
          アーカイブできます（全モードから除外。記録と金額は残り、復帰も可能）。
          所属モードは編集画面で変更できます。
        </ScreenNote>
        <ScreenActions className="toperation-compact">
          <PageNav pager={pager} />
          <Box sx={{ flex: 1 }} />
          <ToggleButton checked={showArchivedUsers} label="アーカイブ済み" onChange={setShowArchivedUsers} />
          <Button onClick={props.onClose}>戻る</Button>
          <Button className={props.users.length === 0 && !showArchivedUsers ? 'tbtn-set-blink' : undefined} onClick={() => setEditing('new')}>
            ＋ ユーザー追加
          </Button>
        </ScreenActions>
      </FullScreen>
  );
}

const ENTRY_LABEL: Record<LedgerEntry['type'], string> = {
  reserve: '準備金',
  sale: '会計',
  withdraw: '途中出金',
  adjust: '調整',
  cancel: '取消',
  'transfer-out': 'モード間受け渡し（送出）',
  'transfer-in': 'モード間受け渡し（受入）',
};

function entryAmount(e: LedgerEntry): number {
  if (e.type === 'sale') return e.total ?? 0;
  if (
    e.type === 'reserve' || e.type === 'withdraw' ||
    e.type === 'transfer-out' || e.type === 'transfer-in'
  ) return countsTotal(e.counts);
  if (e.type === 'adjust') return e.amount ?? countsTotal(e.deltaCounts);
  return 0;
}

function entryDetail(e: LedgerEntry): string {
  if (e.type === 'sale') {
    const items = (e.items ?? []).map((l) =>
      l.components && l.components.length > 0
        ? `${l.name}×${l.qty}（${l.components.map((c) => `${c.name}×${c.qty}`).join('・')}）`
        : `${l.name}×${l.qty}`,
    ).join('、');
    const discount = entryDiscount(e);
    const subtotal = saleSubtotal(e.items ?? []);
    const discountNames = entryDiscounts(e)
      .map((d) => `${d.name}${yen(d.amount)}${d.applied !== d.amount ? `（実差引${yen(d.applied)}）` : ''}`)
      .join('・');
    const discountNote = discount > 0
      ? `小計${yen(subtotal)}・値引き ${discountNames}・合計${yen(e.total ?? Math.max(0, subtotal - discount))}`
      : '';
    const squareAmt = entrySquareAmount(e);
    const method = e.paymentMethod === 'mixed'
      ? `一部Square（Square ${yen(squareAmt)}・現金 ${yen((e.total ?? 0) - squareAmt)}）`
      : e.paymentMethod === 'square' ? 'Square決済' : '';
    return [method, items, discountNote].filter(Boolean).join('・');
  }
  if (e.type === 'cancel') return e.note ?? 'エントリを取り消し';
  if (e.type === 'transfer-out' || e.type === 'transfer-in') {
    const counterpart = e.counterpartMode ? modeLabel(e.counterpartMode) : '';
    const dir = e.type === 'transfer-out' ? 'へ送出' : 'から受入';
    return `${counterpart}「${e.counterpartEventName ?? ''}」${dir}${e.note ? ` / ${e.note}` : ''}`;
  }
  return e.note ?? '';
}

// ---------------- 全画面群 ----------------

/** 会計確定後にお釣り画面へ渡す結果（確定時点のスナップショット） */
interface ChangeResult {
  total: number;
  receivedTotal: number;
  changeDue: number;
  /** 台帳に記録したお釣り金種（提案、または手動指定分） */
  change: Counts;
  /** レジ残高＋受取分（実際に渡せる金種の上限） */
  available: Counts;
  actor: string;
}


/**
 * 数量設定画面（レジで商品を押すと開く全画面）。
 * 初期値はカート内数量（無ければ1）。−＋増減とテンキー直接入力、
 * 単価×数量の小計表示。在庫上限（セット構成品競合含む）超過は
 * 警告して設定不可。0点で設定するとカートから外れる。
 */
function QuantityScreen(props: {
  item: Item;
  initialQty: number;
  /** 入れられる最大数量（null=無制限） */
  maxQty: number | null;
  onClose: () => void;
  onSet: (qty: number) => void;
}) {
  const [qty, setQty] = useState(props.initialQty);
  const freshRef = useRef(true);
  const over = props.maxQty !== null && qty > props.maxQty;
  const clamp = (n: number) => Math.max(0, Math.min(9999, Math.trunc(n) || 0));
  return (
    <SettingScreen
      code="D01AB"
      title="数量設定"
      setDisabled={over}
      note={
        props.maxQty === null
          ? '在庫は無制限です。0点で設定するとカートから外れます。'
          : `在庫上限は${props.maxQty}点です。0点で設定するとカートから外れます。`
      }
      onClose={props.onClose}
      onSet={() => props.onSet(qty)}
      onKeyDown={(e) => {
        if (/^[0-9]$/.test(e.key)) {
          const fresh = freshRef.current; freshRef.current = false;
          setQty((v) => clamp(keypadNextValue(v, e.key, fresh, 9999) ?? v));
        } else if (e.key === 'Backspace') {
          freshRef.current = false;
          setQty((v) => Math.trunc(v / 10));
        }
      }}
    >
      <div className="tqty-layout">
        <div className="ttable-wrap">
          <table className="ttable tqty-table">
            <tbody>
              <tr>
                <th className="col-qty-label">商品</th>
                <td><span className="tqty-name" title={props.item.name}>{props.item.name}</span></td>
              </tr>
              <tr>
                <th>単価</th>
                <td className="num">{yen(props.item.price)}</td>
              </tr>
              <tr>
                <th>数量</th>
                <td className="ctr">
                  <span className="tcount-ctrl tqty-ctrl">
                    <IconButton
                      size="small"
                      aria-label="数量を1点減らす"
                      disabled={qty <= 0}
                      onClick={() => { freshRef.current = false; setQty((v) => clamp(v - 1)); }}
                    >
                      <RemoveIcon />
                    </IconButton>
                    <span className="tqty-value" aria-label={`数量 ${qty}点`}>{qty}点</span>
                    <IconButton
                      size="small"
                      aria-label="数量を1点増やす"
                      onClick={() => { freshRef.current = false; setQty((v) => clamp(v + 1)); }}
                    >
                      <AddIcon />
                    </IconButton>
                  </span>
                </td>
              </tr>
              <tr className="ttotal">
                <th>小計</th>
                <td className="num">{yen(props.item.price * qty)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="tqty-alert-slot">
          {over && (
            <Alert severity="error">
              在庫が足りません（上限{props.maxQty}点）
            </Alert>
          )}
        </div>
        <AmountKeypad
          label="数量"
          unit="点"
          value={qty}
          onChange={(v) => setQty(clamp(v))}
        />
      </div>
    </SettingScreen>
  );
}

/**
 * 会計確認画面（レジ「次へ」→ここ→金種入力 C01AA→お釣り C01AB）。
 * カート明細表（行タップで数量設定へ、削除可）と合計を表示する。
 */
function CartConfirmScreen(props: {
  lines: SaleLine[];
  /** 小計（値引き前） */
  total: number;
  /** 適用済み値引き（入力額・実差引額つき） */
  discounts: SaleDiscount[];
  count: number;
  onDiscount: () => void;
  onClose: () => void;
  onNext: () => void;
  onClear: () => void;
  onEditQty: (itemId: string) => void;
  onRemove: (itemId: string) => void;
  /** 数量設定画面（開いている間だけ渡す。Select置換と同方式の重ね表示） */
  qtyScreen?: React.ReactNode;
  /** 値引き入力画面（開いている間だけ渡す） */
  discountScreen?: React.ReactNode;
}) {
  const pager = usePager(props.lines.length, 52, { reservedHeight: 50 });
  const appliedTotal = props.discounts.reduce((s, d) => s + d.applied, 0);
  const payable = Math.max(0, props.total - appliedTotal);
  const press = usePressTransition();
  return (
    <FullScreen code="C01AA" title="会計確認" trackDirty={false} onClose={props.onClose}>
      <ScreenBody>
        {props.lines.length === 0 ? (
          <ScreenNote>カートは空です。「戻る」でレジへ戻ってください。</ScreenNote>
        ) : (
          <div
            className="ttable-wrap tconfirm-wrap"
            ref={pager.ref}
          >
            <table className="ttable tconfirm-table">
              <thead>
                <tr>
                  <th>商品</th>
                  <th className="num col-confirm-price">単価</th>
                  <th className="num col-confirm-qty">数量</th>
                  <th className="num col-confirm-amount">金額</th>
                  <th className="ctr col-confirm-action">操作</th>
                </tr>
              </thead>
              <tbody>
                {props.lines.slice(pager.start, pager.end).map((l) => (
                  <tr
                    key={l.itemId}
                    className="tconfirm-row"
                    onClick={() => press.run(() => props.onEditQty(l.itemId))}
                  >
                    <td>
                      <span className="tcart-name">{l.name}</span>
                      {l.allocations && l.allocations.length > 0 ? (
                        <span className="tcart-recipient">
                          按分: {l.allocations.map((a) => `${a.recipient} ${yen(a.amount)}`).join('・')}
                        </span>
                      ) : (
                        <span className="tcart-recipient">
                          受取: {(l.recipients ?? [l.recipient]).join('・')}
                        </span>
                      )}
                    </td>
                    <td className="num">{yen(l.price)}</td>
                    <td className="num">{l.qty}</td>
                    <td className="num">{yen(l.price * l.qty)}</td>
                    <td className="ctr">
                      <Button
                        size="small"
                        className="tbtn-immediate"
                        color="error"
                        aria-label={`${l.name}をカートから削除`}
                        onClick={(e: React.MouseEvent) => {
                          e.stopPropagation();
                          props.onRemove(l.itemId);
                        }}
                      >
                        削除
                      </Button>
                    </td>
                  </tr>
                ))}
                <tr className="ttotal">
                  <td>小計（{props.count}点）</td>
                  <td />
                  <td />
                  <td className="num">{yen(props.total)}</td>
                  <td />
                </tr>
                {props.discounts.map((d) => (
                  <tr key={d.discountId ?? d.name}>
                    <td>
                      値引き（{d.name}）
                      {d.amount !== d.applied ? ` 入力${yen(d.amount)}` : ''}
                    </td>
                    <td />
                    <td />
                    <td className="num">-{yen(d.applied)}</td>
                    <td />
                  </tr>
                ))}
                <tr className="ttotal">
                  <td>合計</td>
                  <td />
                  <td />
                  <td className="num">{yen(payable)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </ScreenBody>
      <ScreenNote>行を押すと数量を変更できます。</ScreenNote>
      <ConfirmGuide verb="内容を確認後" action="次へ" />
      <ScreenActions className="toperation-compact">
        <Button onClick={props.onClose}>戻る</Button>
        <PageNav pager={pager} />
        <Box sx={{ flex: 1 }} />
        <Button
          disabled={props.lines.length === 0}
          onClick={props.onDiscount}
        >
          {appliedTotal > 0 ? `値引き -${yen(appliedTotal)}` : '値引き'}
        </Button>
        <Button
          color="error"
          disabled={props.lines.length === 0}
          onClick={props.onClear}
        >
          カートを空にする
        </Button>
        <Button
          variant="contained"
          className={props.lines.length > 0 ? 'tbtn-set-blink' : undefined}
          disabled={props.lines.length === 0}
          onClick={props.onNext}
        >
          次へ
        </Button>
      </ScreenActions>
      {props.qtyScreen}
      {props.discountScreen && (
        <div className="tdiscount-overlay">{props.discountScreen}</div>
      )}
    </FullScreen>
  );
}


/** 値引き登録の適用対象表示（未設定・空は全商品） */
function discountTargetLabel(def: Item, items: Item[]): string {
  const ids = def.discountItemIds ?? [];
  if (ids.length === 0) return '全商品';
  const names = ids.map((id) => items.find((i) => i.id === id)?.name ?? '（不明）');
  return `対象（${ids.length}件）: ${names.join('・')}`;
}


/**
 * バリエーション選択画面（C01AG）。レジ画面でグループ項目を押すと開く。
 * 軸1（営業所等）は複数トグル選択でき、次へで選択した営業所ごとに
 * 軸2（色等）選択画面を順に回る（色も複数選択可。軸2を持たない
 * 営業所は色画面を挟まない）。最後の確定で選んだ組み合わせを各1個
 * まとめてカートへ加算する（既にカートにある品目は数量加算。数量の
 * 変更は会計確認等から）。カート投入済みの組み合わせは数量を表示し、
 * 営業所画面・色画面の「カート投入済み」内訳から個別に取り消せる。
 * 完売の営業所・色は選択不可。戻るは色→営業所→レジの階層で、
 * 途中で戻っても選択は保持される。
 */
function VariationSelectScreen(props: {
  group: string;
  items: Item[];
  cart: Record<string, number>;
  remainingOf: (item: Item) => number | null;
  onClose: () => void;
  onApply: (items: Item[]) => void;
  onRemoveFromCart: (item: Item) => void;
}) {
  const axis1Values = variationAxisValues(props.items, 1);
  const axis2Values = variationAxisValues(props.items, 2);
  const axis1Name = props.items.map((i) => itemVariation(i)?.axis1Name).find(Boolean) ?? '種類';
  const axis2Name = props.items.map((i) => itemVariation(i)?.axis2Name).find(Boolean) ?? '色・種類';
  // 今回カートへ加える組み合わせ（品目ID）と、選択中の軸1値
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [selectedAxis1, setSelectedAxis1] = useState<ReadonlySet<string>>(new Set());
  // 色画面を回る軸1値の列と現在位置（nullは軸1画面）
  const [queue, setQueue] = useState<string[] | null>(null);
  const [queueIndex, setQueueIndex] = useState(0);
  const itemsOfAxis1 = (v: string) =>
    props.items.filter((i) => itemVariation(i)?.axis1 === v);
  const cartQtyOf = (items: Item[]) =>
    items.reduce((s, i) => s + (props.cart[i.id] ?? 0), 0);
  const cartItems = props.items.filter((i) => (props.cart[i.id] ?? 0) > 0);
  // 在庫が残っているか、カート投入済み（取り消し・加算の対象）なら選べる。
  // カート内数量が残在庫に達している品目はこれ以上加算できない
  const addable = (item: Item | null): item is Item => {
    if (item === null) return false;
    const remaining = props.remainingOf(item);
    return remaining === null || remaining > (props.cart[item.id] ?? 0);
  };
  const stockLabel = (items: Item[]) => {
    const cartQty = cartQtyOf(items);
    const cartLabel = cartQty > 0 ? `・カート×${cartQty}` : '';
    if (items.some((i) => props.remainingOf(i) === null)) return `在庫無制限${cartLabel}`;
    const total = items.reduce((s, i) => s + Math.max(0, props.remainingOf(i) ?? 0), 0);
    return `${total > 0 ? `残${total}` : '完売'}${cartLabel}`;
  };
  const choiceButton = (
    value: string, selected: boolean, items: Item[], onPick: () => void,
  ) => {
    const disabled = !selected && (items.length === 0 || items.every((i) => !addable(i)));
    return (
      <Button
        key={value}
        className={selected ? 'tchoice-btn tbtn-selected' : 'tchoice-btn'}
        aria-pressed={selected}
        disabled={disabled}
        onClick={onPick}
      >
        <span>{value}</span>
        <span className="tchoice-sub">{items.length === 0 ? '取扱なし' : stockLabel(items)}</span>
      </Button>
    );
  };
  // カート投入済み内訳（個別取消つき）
  const cartList = (items: Item[]) => items.length === 0 ? null : (
    <div className="tvariation-cart">
      <div className="tvariation-axis-name">カート投入済み</div>
      {items.map((item) => {
        const v = itemVariation(item);
        const label = [v?.axis1, v?.axis2].filter(Boolean).join('・') || item.name;
        return (
          <div key={item.id} className="tvariation-cart-row">
            <span className="tvariation-cart-name">{label}</span>
            <span className="tvariation-cart-qty">×{props.cart[item.id] ?? 0}</span>
            <Button
              className="tvariation-cart-cancel"
              aria-label={`${label}をカートから取り消す`}
              onClick={() => props.onRemoveFromCart(item)}
            >
              取消
            </Button>
          </div>
        );
      })}
    </div>
  );
  const togglePicked = (item: Item) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
  };
  const toggleAxis1 = (v: string) => {
    const groupItems = itemsOfAxis1(v);
    const hasAxis2 = groupItems.some((i) => itemVariation(i)?.axis2);
    setSelectedAxis1((prev) => {
      const next = new Set(prev);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return next;
    });
    if (selectedAxis1.has(v)) {
      // 選択を外したら、その営業所の今回分も外す
      setPicked((prev) => new Set([...prev].filter(
        (id) => !groupItems.some((i) => i.id === id),
      )));
    } else if (!hasAxis2) {
      // 色なし営業所は色画面を挟まずそのまま今回分に入れる
      const item = findVariationItem(props.items, v, '');
      if (addable(item)) {
        setPicked((prev) => new Set(prev).add(item.id));
      }
    }
  };
  const colorQueue = axis1Values.filter(
    (v) => selectedAxis1.has(v) && itemsOfAxis1(v).some((i) => itemVariation(i)?.axis2),
  );
  const apply = () => {
    props.onApply(props.items.filter((i) => picked.has(i.id)));
  };
  const goNextFromAxis1 = () => {
    if (colorQueue.length === 0) {
      apply();
      return;
    }
    triggerScanTransition();
    setQueue(colorQueue);
    setQueueIndex(0);
  };
  if (queue !== null) {
    const axis1 = queue[queueIndex];
    const noneItem = findVariationItem(props.items, axis1, '');
    const isLast = queueIndex >= queue.length - 1;
    return (
      <FullScreen code="C01AG" title={`${props.group} ${axis2Name}選択`} trackDirty={false} onClose={props.onClose}>
        <ScreenBody>
          <div className="tvariation-layout">
            <div className="tvariation-axis">
              <div className="tvariation-axis-name">
                {axis1Name}：{axis1}（{queueIndex + 1}/{queue.length}）
              </div>
              <div className="tvariation-grid">
                {axis2Values.map((v) => {
                  const item = findVariationItem(props.items, axis1, v);
                  return choiceButton(
                    v, item !== null && picked.has(item.id),
                    item ? [item] : [],
                    () => { if (item) togglePicked(item); },
                  );
                })}
                {noneItem && choiceButton(
                  '指定なし', picked.has(noneItem.id), [noneItem],
                  () => togglePicked(noneItem),
                )}
              </div>
            </div>
            {cartList(cartItems.filter((i) => itemVariation(i)?.axis1 === axis1))}
          </div>
        </ScreenBody>
        <ScreenNote>
          {axis1}の{axis2Name}を選んでください（複数可）。完売・取扱のない組み合わせは選べません。
          カート投入済みは内訳の「取消」で外せます。
        </ScreenNote>
        <ScreenActions className="toperation-compact">
          <Button
            className="tbtn-stage-back"
            onClick={() => {
              triggerScanTransition();
              if (queueIndex > 0) setQueueIndex(queueIndex - 1);
              else setQueue(null);
            }}
          >
            戻る
          </Button>
          <Box sx={{ flex: 1 }} />
          <Button
            variant="contained"
            className="tbtn-set-blink"
            onClick={() => {
              if (isLast) {
                apply();
                return;
              }
              triggerScanTransition();
              setQueueIndex(queueIndex + 1);
            }}
          >
            {isLast ? '確定' : '次へ'}
          </Button>
        </ScreenActions>
      </FullScreen>
    );
  }
  return (
    <FullScreen code="C01AG" title={`${props.group} ${axis1Name}選択`} trackDirty={false} onClose={props.onClose}>
      <ScreenBody>
        <div className="tvariation-layout">
          <div className="tvariation-axis">
            <div className="tvariation-axis-name">{axis1Name}</div>
            <div className="tvariation-grid">
              {axis1Values.map((v) => choiceButton(
                v, selectedAxis1.has(v), itemsOfAxis1(v), () => toggleAxis1(v),
              ))}
              {axis1Values.length === 0 && props.items.map((item) => (
                <Button
                  key={item.id}
                  className={picked.has(item.id) ? 'tchoice-btn tbtn-selected' : 'tchoice-btn'}
                  aria-pressed={picked.has(item.id)}
                  disabled={!picked.has(item.id) && !addable(item)}
                  onClick={() => togglePicked(item)}
                >
                  <span>{item.name}</span>
                  <span className="tchoice-sub">{stockLabel([item])}</span>
                </Button>
              ))}
            </div>
          </div>
          {cartList(cartItems)}
        </div>
      </ScreenBody>
      <ScreenNote>
        {axis1Name}を選んでください（複数可）。完売の{axis1Name}は選べません。
        カート投入済みは内訳の「取消」で外せます。
      </ScreenNote>
      <ScreenActions className="toperation-compact">
        <Button onClick={props.onClose}>戻る</Button>
        <Box sx={{ flex: 1 }} />
        <Button
          variant="contained"
          className={selectedAxis1.size > 0 || picked.size > 0 ? 'tbtn-set-blink' : undefined}
          disabled={selectedAxis1.size === 0 && picked.size === 0}
          onClick={goNextFromAxis1}
        >
          {colorQueue.length === 0 && (selectedAxis1.size > 0 || picked.size > 0) ? '確定' : '次へ'}
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

/**
 * 値引き選択画面（C01AE）。会計確認から開き、登録済み値引きを選んで
 * 金額入力（C01AF）へ進む。複数適用可。適用済みは金額表示＋取消可。
 */
function DiscountSelectScreen(props: {
  defs: Item[];
  items: Item[];
  applied: SaleDiscount[];
  appliedAmounts: number[];
  onClose: () => void;
  onSelect: (def: Item) => void;
  onRemove: (discountId: string) => void;
}) {
  // 実測域はグリッド自体（height:100%で本文高さいっぱい。表示件数で
  // 高さが決まると測るたび行数が減って1件表示に潰れる）。列数はCSSと合わせる
  const pager = usePager(props.defs.length, 64, {
    gap: 8,
    columns: (w) => (w >= 900 ? Math.max(1, Math.floor((w + 8) / 308)) : w >= 600 ? 2 : 1),
  });
  return (
    <FullScreen code="C01AE" title="値引き選択" trackDirty={false} onClose={props.onClose}>
      <ScreenBody>
        {props.defs.length === 0 ? (
          <ScreenNote>
            値引きが登録されていません。メニューの「値引き」画面から、
            名前と適用対象商品を登録してください。
          </ScreenNote>
        ) : (
          <div className="tdiscount-select-grid" ref={pager.ref}>
            {props.defs.slice(pager.start, pager.end).map((def) => {
              const idx = props.applied.findIndex((d) => d.discountId === def.id);
              const applied = idx >= 0 ? props.applied[idx] : null;
              const appliedAmount = props.appliedAmounts[idx] ?? 0;
              return (
                <div key={def.id} className="tdiscount-select-cell">
                  <Button
                    className={applied ? 'tchoice-btn tdiscount-choice tbtn-selected' : 'tchoice-btn tdiscount-choice'}
                    aria-pressed={Boolean(applied)}
                    aria-label={applied ? `${def.name}（適用中 -${yen(appliedAmount)}）金額を変更` : `${def.name}を選択して金額入力`}
                    onClick={() => props.onSelect(def)}
                  >
                    <span>{def.name}</span>
                    <span className="tchoice-sub">
                      {applied
                        ? `適用中 -${yen(appliedAmount)}${applied.amount !== appliedAmount ? `（入力${yen(applied.amount)}）` : ''}・${discountTargetLabel(def, props.items)}`
                        : discountTargetLabel(def, props.items)}
                    </span>
                  </Button>
                  {applied && (
                    <Button
                      size="small"
                      className="tbtn-immediate tdiscount-cancel-btn"
                      color="error"
                      aria-label={`${def.name}の適用を取り消す`}
                      onClick={() => props.onRemove(def.id)}
                    >
                      取消
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </ScreenBody>
      <ScreenNote>値引きを押すと金額入力へ進みます。複数適用できます。適用中は黄色表示で、「取消」で外せます。</ScreenNote>
      <ConfirmGuide verb="内容を確認後" action="確定" />
      <ScreenActions className="toperation-compact">
        <Button onClick={props.onClose}>戻る</Button>
        <PageNav pager={pager} />
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" className="tbtn-set-blink" onClick={props.onClose}>
          確定
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

/**
 * 値引き登録画面（C07AG）。名前と適用対象商品を登録する。
 * 適用対象は全商品、または特定商品のみ（対象外の配分は減らない）。
 * 保存先は商品と同じ（共有カタログ／イベント別）、アーカイブも同様。
 */
function DiscountDefScreen(props: {
  actor: string;
  initial: Item | null;
  items: Item[];
  onClose: () => void;
  onSave: (item: Item) => void;
}) {
  const [name, setName] = useState(props.initial?.name ?? '');
  const [allItems, setAllItems] = useState(
    !props.initial || (props.initial.discountItemIds ?? []).length === 0,
  );
  const [targetIds, setTargetIds] = useState<string[]>(
    props.initial?.discountItemIds ?? [],
  );
  const [openTargets, setOpenTargets] = useState(false);
  const [pendingAll, setPendingAll] = useState(true);
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  const candidates = props.items.filter(
    (i) => !i.archived || targetIds.includes(i.id),
  );
  // 実測域は頒布物テーブル側（残り高さいっぱい）、行高は案内設定行に合わせる
  const pager = usePager(candidates.length, 52);
  const valid = name.trim().length > 0 && (allItems || targetIds.length > 0);
  const targetNames = targetIds
    .map((id) => props.items.find((i) => i.id === id)?.name ?? '（不明）');
  const targetSummary = allItems
    ? '全商品'
    : `対象（${targetIds.length}件）: ${targetNames.join('・') || '未選択'}`;
  const pendingNames = pendingIds
    .map((id) => props.items.find((i) => i.id === id)?.name ?? '（不明）');
  const pendingNote = pendingAll
    ? `全商品（全${candidates.length}件）が対象です`
    : pendingIds.length === 0
      ? `対象にする商品を選んでください`
      : `対象（${pendingIds.length}件）: ${
          pendingNames.length <= 3
            ? pendingNames.join('・')
            : `${pendingNames.slice(0, 2).join('・')}・他${pendingNames.length - 2}件`
        }`;
  return (
    <FullScreen code="C07AG" title="値引き管理" onClose={props.onClose}>
      <ScreenBody>
        <div className="tsetting-table-wrap">
          <div className="tsetting-table">
            <TextSettingField
              label="名称" code="C07AG" title="値引き名称設定"
              fieldLabel="値引き名称（例: エナドリ払い）"
              value={name} onChange={setName}
            />
            <SettingRow
              separator
              label="適用対象"
              value={targetSummary}
              onOpen={() => {
                const sel = discountTargetSelection(
                  candidates.map((i) => i.id),
                  allItems ? [] : targetIds,
                );
                setPendingAll(sel.all);
                setPendingIds(sel.ids);
                setOpenTargets(true);
              }}
            />
          </div>
          <TableNote>
            ※適用対象商品の小計まで差し引けます。対象外商品の配分は減りません。
            金額は会計時に任意額を入力します。
          </TableNote>
        </div>
      </ScreenBody>
      <ConfirmGuide action="保存" />
      <ScreenActions>
        <Button onClick={props.onClose}>戻る</Button>
        <Button
          variant="contained"
          className={valid ? 'tbtn-set-blink' : undefined}
          disabled={!valid}
          onClick={() => props.onSave({
            id: props.initial?.id ?? newId(),
            name: name.trim(),
            price: 0,
            stock: null,
            recipient: props.actor,
            kind: 'discount',
            ...(allItems ? {} : { discountItemIds: targetIds }),
            archived: props.initial?.archived ?? false,
            updatedAt: Date.now(),
            updatedBy: props.actor,
          })}
        >
          保存
        </Button>
      </ScreenActions>
      {openTargets && (
        <SettingScreen
          code="C07AG"
          title="適用対象設定"
          note={pendingNote}
          setDisabled={!pendingAll && pendingIds.length === 0}
          actionsLeft={<PageNav pager={pager} />}
          onClose={() => setOpenTargets(false)}
          onSet={() => {
            setAllItems(pendingAll);
            setTargetIds(pendingAll ? [] : pendingIds);
          }}
        >
          <div className="tsetting-table-wrap">
            <div className="tsetting-table">
              <div className="tsetting-row">
                <div className="tsetting-btncell">
                  <Button
                    className={pendingAll ? 'tsetting-label tbtn-immediate tbtn-selected' : 'tsetting-label tbtn-immediate'}
                    aria-pressed={pendingAll}
                    aria-label="全商品に適用"
                    onClick={() => {
                      // トグル: オンで個別も全選択、オフで個別も全解除（0件）
                      if (pendingAll) {
                        setPendingAll(false);
                        setPendingIds([]);
                      } else {
                        setPendingAll(true);
                        setPendingIds(candidates.map((i) => i.id));
                      }
                    }}
                  >
                    選択
                  </Button>
                </div>
                <div className="tsetting-value">
                  <div className={pendingAll ? 'tsetting-value-inner tdiscount-target-value-selected' : 'tsetting-value-inner'}>
                    <span className="tsetting-value-text">全商品に適用</span>
                    <span className="tdiscount-target-state">{pendingAll ? '対象' : '対象外'}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="tsetting-table-wrap" ref={pager.ref} style={{ overflow: 'hidden', flex: 1, minHeight: 0 }}>
            <div className="tsetting-table">
              {candidates.slice(pager.start, pager.end).map((item) => {
                const selected = pendingIds.includes(item.id);
                return (
                  <div className="tsetting-row" key={item.id}>
                    <div className="tsetting-btncell">
                      <Button
                        className={selected ? 'tsetting-label tbtn-immediate tbtn-selected' : 'tsetting-label tbtn-immediate'}
                        aria-pressed={selected}
                        aria-label={`${item.name}を対象に選択`}
                        onClick={() => {
                          const next = toggleDiscountTarget(pendingIds, item.id);
                          setPendingIds(next);
                          setPendingAll(discountTargetsAll(candidates.map((i) => i.id), next));
                        }}
                      >
                        選択
                      </Button>
                    </div>
                    <div className="tsetting-value">
                      <div className={selected ? 'tsetting-value-inner tdiscount-target-value-selected' : 'tsetting-value-inner'}>
                        <span className="tsetting-value-text">
                          {item.name}{item.archived ? '（アーカイブ済み）' : ''}（{yen(item.price)}）
                        </span>
                        <span className="tdiscount-target-state">
                          {selected ? '対象' : '対象外'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              {candidates.length === 0 && (
                <div className="tsetting-row">
                  <div className="tsetting-value">
                    <div className="tsetting-value-inner">
                      <span className="tsetting-value-text">商品がありません。先に商品を登録してください。</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </SettingScreen>
      )}
    </FullScreen>
  );
}

/**
 * 値引き入力画面（C01AF）。会計確認から開き、任意額の値引きを入力する。
 * ゆかいな支払い方法（エナドリ払い・BOOTH払い等の換算額）に対応するため
 * 小計を超える入力も確定でき、支払金額は0円で止まる（釣銭は出ない）。
 * テンキーは都営10-300形行先設定（C02AA_T）の数字キー移植
 * （55x48キー・横ピッチ56・全角数字・入力値欄は黄色地）で、配置は
 * Ogawa指定の3列×4行（1-9／訂正・0・確定）。
 * 訂正は入力クリア。戻るは未確定入力の破棄確認（FullScreen標準）を通る。
 */
function DiscountScreen(props: {
  /** 値引き名 */
  name: string;
  /** 適用対象の残額（この値引きの上限） */
  subtotal: number;
  initial: number;
  onClose: () => void;
  onSet: (discount: number) => void;
}) {
  const [value, setValue] = useState(props.initial);
  const freshRef = useRef(true);
  const payable = Math.max(0, props.subtotal - value);
  const press = usePressTransition();
  const over = value > props.subtotal;
  const append = (d: string) => {
    const fresh = freshRef.current; freshRef.current = false;
    setValue((v) => keypadNextValue(v, d, fresh) ?? v);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) append(e.key);
      else if (e.key === 'Backspace') { freshRef.current = false; setValue((v) => Math.trunc(v / 10)); }
      else if (e.key === 'Enter') press.run(() => props.onSet(value));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <FullScreen code="C01AF" title={`値引き入力（${props.name}）`} onClose={props.onClose}>
      <ScreenBody>
        <div className="tdiscount-layout">
          <div className="ttable-wrap">
            <table className="ttable tdiscount-table">
              <tbody>
                <tr>
                  <th>適用対象小計</th>
                  <td className="num">{yen(props.subtotal)}</td>
                </tr>
                <tr>
                  <th>値引き</th>
                  <td className="num tdiscount-value" aria-label={`値引き ${yen(value)}`}>
                    {value > 0 ? `-${yen(value)}` : yen(0)}
                  </td>
                </tr>
                <tr className="ttotal">
                  <th>対象残額</th>
                  <td className="num">{yen(payable)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <TenKey
            ariaLabel="値引き額テンキー"
            onDigit={append}
            onClear={() => { freshRef.current = false; setValue(0); }}
            onConfirm={() => props.onSet(value)}
          />
        </div>
      </ScreenBody>
      <div className="tmsg-slot">
        {over ? (
          <Alert severity="error">
            値引きが適用対象小計を超えています。超過分は切り捨てで、釣銭は出ません
          </Alert>
        ) : (
          <ScreenNote>値引き額を入力して「確定」を押してください。「訂正」で入力を消します。</ScreenNote>
        )}
      </div>
      <ScreenActions>
        <Button onClick={props.onClose}>戻る</Button>
        <Box sx={{ flex: 1 }} />
        <Button
          variant="contained"
          className="tbtn-set-blink"
          onClick={() => props.onSet(value)}
        >
          確定
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

function CheckoutScreen(props: {
  lines: SaleLine[];
  /** 値引き後の支払金額 */
  total: number;
  /** 適用した値引き（入力額・実差引額つき） */
  discounts: SaleDiscount[];
  drawer: Counts;
  actor: string;
  onClose: () => void;
  onConfirm: (sale: LedgerEntry, adjust: LedgerEntry | null, result: ChangeResult) => void;
}) {
  const [received, setReceived] = useState<Counts>(emptyCounts());
  // 不足・お釣り不足の警告は常時出さず、「会計を確定」を押した時点で出す。
  // 金種を変更したら消え、再び確定押下で判定する。
  const [confirmWarning, setConfirmWarning] = useState<'shortage' | 'change' | null>(null);
  // 受け取った金種を枚数で入力し、その実際の枚数をそのまま記録する。
  // 明細は直前の会計確認画面で見せているので、ここは合計表示だけにする
  // （明細表＋金種10行はスマホで溢れるため）。
  // お釣りをちょうど作れない場合もここでは手動指定させず、警告のみ出して
  // 確定できるようにする。作れる範囲の提案を記録し、不足分は調整として
  // 記録したうえで、実際に渡した金種の入力・修正はお釣り画面で行う。
  const receivedTotal = countsTotal(received);
  const changeDue = receivedTotal - props.total;
  const available = useMemo(() => addCounts(props.drawer, received), [props.drawer, received]);
  const suggestion = useMemo(
    () => (changeDue >= 0 ? makeChange(changeDue, available) : null),
    [changeDue, available],
  );
  const actualChange = useMemo(
    () => (changeDue >= 0 ? makePartialChange(changeDue, available) : emptyCounts()),
    [changeDue, available],
  );
  const actualTotal = countsTotal(actualChange);
  const diff = changeDue - actualTotal;
  const canConfirm = props.lines.length > 0 && receivedTotal >= props.total;
  const count = props.lines.reduce((sum, l) => sum + l.qty, 0);

  const confirm = () => {
    if (receivedTotal < props.total) {
      requestErrorBeep();
      setConfirmWarning('shortage');
      return;
    }
    if (suggestion === null && confirmWarning !== 'change') {
      // お釣りをちょうど作れない場合も確定押下で警告し、もう一度押すと確定する
      requestErrorBeep();
      setConfirmWarning('change');
      return;
    }
    const sale: LedgerEntry = {
      id: newId(),
      type: 'sale',
      createdAt: Date.now(),
      actor: props.actor,
      items: props.lines,
      total: props.total,
      ...(props.discounts.length > 0
        ? {
            discount: props.discounts.reduce((s, d) => s + d.amount, 0),
            discounts: props.discounts,
          }
        : {}),
      received: normalizeCounts(received),
      change: normalizeCounts(actualChange),
    };
    const adjust: LedgerEntry | null =
      diff !== 0
        ? {
            id: newId(),
            type: 'adjust',
            createdAt: Date.now(),
            actor: props.actor,
            target: props.actor,
            deltaCounts: {},
            amount: diff,
            note: `お釣り差額（本来${yen(changeDue)}・実際${yen(actualTotal)}）`,
          }
        : null;
    props.onConfirm(sale, adjust, {
      total: props.total,
      receivedTotal,
      changeDue,
      change: normalizeCounts(actualChange),
      available: normalizeCounts(available),
      actor: props.actor,
    });
  };

  return (
    <FullScreen code="C01AA" title="会計" onClose={props.onClose}>
      <ScreenBody>
        <div className="tcheckout-layout">
          <div className="tcheckout-total" aria-label={`合計 ${yen(props.total)} ${count}点`}>
            <span>合計（{count}点）</span>
            <span className="tcheckout-total-amount">{yen(props.total)}</span>
          </div>
          <div className="tcheckout-received">
            <CountsEditor
              label="受け取った金種"
              value={received}
              onChange={(next) => { setReceived(next); setConfirmWarning(null); }}
            />
          </div>
        </div>
      </ScreenBody>
      <div className="tmsg-slot">
        <ConfirmGuide action="会計を確定" />
        {confirmWarning === 'shortage' ? (
          <Alert severity="error">
            あと {yen(props.total - receivedTotal)} 足りません
          </Alert>
        ) : confirmWarning === 'change' ? (
          <Alert severity="error">
            お釣りをちょうど作れません（不足 {yen(diff)}）。もう一度「会計を確定」を押すと確定します
          </Alert>
        ) : (
          <ScreenNote>確定後にお渡しする金種を表示します。</ScreenNote>
        )}
      </div>
      <ScreenActions>
        <Button onClick={props.onClose}>戻る</Button>
        <Button variant="contained" className={canConfirm ? 'tbtn-set-blink' : undefined} disabled={props.lines.length === 0} onClick={confirm}>
          会計を確定
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

/**
 * お釣り表示画面（会計確定後）。
 * 渡す金種を大きく表示し、実際に渡した金種が記録と違う場合は
 * ここで手動修正して差額を調整として記録できる。
 */
function ChangeScreen(props: {
  result: ChangeResult;
  onClose: () => void;
  onCorrect: (adjust: LedgerEntry) => void;
}) {
  const { result } = props;
  // お釣りをちょうど作れなかった場合は、作れる範囲の提案＋不足額を表示し、
  // 実際に渡した金種の入力を最初から開いておく（不足分は会計確定時に
  // 調整として記録済み。実渡しが提案と違えば差額をさらに調整記録する）
  const shortage = result.changeDue - countsTotal(result.change);
  const [manual, setManual] = useState(shortage > 0);
  const [actual, setActual] = useState<Counts>(result.change);
  // 台帳に記録済みのお釣り金種（修正を記録するたびに更新）
  const [recorded, setRecorded] = useState<Counts>(result.change);
  const actualTotal = countsTotal(actual);
  const recordedTotal = countsTotal(recorded);
  const diff = recordedTotal - actualTotal;
  const denomDiffers = DENOMINATIONS.some(
    (d) => (actual[String(d)] || 0) !== (recorded[String(d)] || 0),
  );
  const overCounts = DENOMINATIONS.some(
    (d) => (actual[String(d)] || 0) > (result.available[String(d)] || 0),
  );
  const canCorrect = manual && denomDiffers && !overCounts;

  const correct = () => {
    const deltaCounts: Counts = {};
    for (const d of DENOMINATIONS) {
      deltaCounts[String(d)] = (recorded[String(d)] || 0) - (actual[String(d)] || 0);
    }
    props.onCorrect({
      id: newId(),
      type: 'adjust',
      createdAt: Date.now(),
      actor: result.actor,
      target: result.actor,
      deltaCounts,
      amount: diff,
      note: `お釣り差額（本来${yen(result.changeDue)}・実際${yen(actualTotal)}）`,
    });
    setRecorded(normalizeCounts(actual));
  };

  return (
    <FullScreen code="C01AB" title="お釣り" onClose={props.onClose}>
      <ScreenBody>
        <Stack spacing={1} className="tchange-layout">
          {/* exe様式: 大きな値は黒地表示域＋緑195（タイトル・列車番号）で出す。
              地色に緑の大文字だけを置く前例はexeにない */}
          <div className="tchange-display">
            <div className="tchange-head">
              <span className="tchange-head-label">お釣り</span>
              <span className="tchange-head-amount">{yen(result.changeDue)}</span>
              {result.changeDue === 0 && <span className="tchange-head-label">（ちょうど）</span>}
            </div>
          </div>
          <ToggleButton
            checked={manual}
            label="実際に渡した金種が違う"
            onChange={(checked) => {
              triggerScanTransition();
              setManual(checked);
              if (checked) setActual(recorded);
            }}
          />
          {manual ? (
            <CountsEditor
              code="C01AB" label="実際に渡したお釣り"
              value={actual}
              onChange={setActual}
              maxCounts={result.available}
            />
          ) : (
            <DenomChips counts={recorded} large />
          )}
        </Stack>
      </ScreenBody>
      <div className="tmsg-slot tchange-msg-slot">
        {manual
          ? <ConfirmGuide action="差額を調整として記録" />
          : <ConfirmGuide verb="お釣りをお渡し後" action="次へ" />}
        {overCounts ? (
          <Alert severity="error">レジ内にない金種が含まれています</Alert>
        ) : shortage > 0 ? (
          <Alert severity="warning">
            不足 {yen(shortage)}（調整として記録済み）
          </Alert>
        ) : manual && denomDiffers ? (
          <ScreenNote>
            差額 {yen(result.changeDue - actualTotal)} は{result.actor}の調整として記録されます。
          </ScreenNote>
        ) : (
          <ScreenNote>実際に渡した金種が提案と違う場合は修正してください。</ScreenNote>
        )}
      </div>
      <ScreenActions>
        {manual && (
          <Button variant="contained" className={canCorrect ? 'tbtn-set-blink' : undefined} disabled={!canCorrect} onClick={correct}>
            差額を調整として記録
          </Button>
        )}
        <Button variant="contained" className="tbtn-set-blink" onClick={props.onClose}>
          次へ
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

function ReserveScreen(props: {
  users: string[];
  actor: string;
  onClose: () => void;
  onConfirm: (e: LedgerEntry) => void;
}) {
  const [target, setTarget] = useState(props.actor);
  const [counts, setCounts] = useState<Counts>(emptyCounts());
  const [note, setNote] = useState('');
  const total = countsTotal(counts);
  return (
    <FullScreen code="C07AF" title="予備金追加" onClose={props.onClose}>
      <ScreenBody>
        <Stack spacing={1} className="tform-stack">
          <div className="tsetting-table-wrap">
            <div className="tsetting-table">
              <UserSelect
                users={props.users} value={target} onChange={setTarget}
                label="入れた人（対象ユーザー）" settingLabel="入れた人" code="C07AF"
              />
              <TextSettingField
                label="メモ" code="C07AF" title="メモ設定" fieldLabel="メモ（任意）"
                emptyText="（未入力）" allowEmpty separator
                value={note} onChange={setNote}
              />
            </div>
          </div>
          <CountsEditor code="C07AF" label="入れる金種" value={counts} onChange={setCounts} />
        </Stack>
      </ScreenBody>
      <ConfirmGuide action={`${yen(total)} を追加`} />
      <ScreenActions>
        <Button onClick={props.onClose}>戻る</Button>
        <Button
          variant="contained"
          className={total > 0 ? 'tbtn-set-blink' : undefined}
          disabled={total <= 0}
          onClick={() =>
            props.onConfirm({
              id: newId(), type: 'reserve', createdAt: Date.now(), actor: props.actor,
              target, counts: normalizeCounts(counts), note: note || undefined,
            })
          }
        >
          {yen(total)} を追加
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

function WithdrawScreen(props: {
  users: string[];
  actor: string;
  drawer: Counts;
  agg: Aggregate;
  onClose: () => void;
  onConfirm: (e: LedgerEntry) => void;
  /** 集計・精算画面から開く場合の初期値（対象ユーザー固定・提案金種入り） */
  settlement?: { target: string; counts: Counts };
}) {
  const [target, setTarget] = useState(props.settlement?.target ?? props.actor);
  const [amount, setAmount] = useState(
    props.settlement ? countsTotal(props.settlement.counts) : 0,
  );
  // 2段階: 1画面目=対象/金額（テンキー）、2画面目=金種調整。
  // 精算支払いは「支払いを記録」を押したら金種配分提案の画面を直接開く
  // （金額を変えたい場合は戻るで1画面目へ）
  const [step, setStep] = useState<1 | 2>(props.settlement ? 2 : 1);
  const [counts, setCounts] = useState<Counts>(
    props.settlement ? normalizeCounts(props.settlement.counts) : emptyCounts(),
  );
  const [note, setNote] = useState(props.settlement ? '精算支払い' : '');
  const withdrawable = props.agg.users[target]?.withdrawable ?? 0;
  const allocation = props.agg.users[target]?.allocation ?? 0;
  const suggestion = useMemo(
    () => (amount > 0 ? makeChange(amount, props.drawer) : null),
    [amount, props.drawer],
  );
  const actual = counts;
  const actualTotal = countsTotal(actual);
  const overCounts = DENOMINATIONS.some(
    (d) => (actual[String(d)] || 0) > (props.drawer[String(d)] || 0),
  );
  // 精算支払いでは金種差額で配分額より多く渡すこともあるため上限チェックを外し、
  // 差額は配分残高（未払い／渡し過ぎ）として残す
  const canNext =
    amount > 0 && (props.settlement || amount <= withdrawable);
  const canConfirm = canNext && actualTotal === amount && !overCounts;
  const goNext = () => {
    if (!(props.settlement && countsTotal(counts) === amount)) {
      setCounts(suggestion ?? emptyCounts());
    }
    triggerScanTransition();
    setStep(2);
  };
  const goBack = () => {
    triggerScanTransition();
    setStep(1);
  };
  return (
    <FullScreen code="C07BA" title={props.settlement ? '精算支払い' : '出金記録'} onClose={props.onClose}>
      <ScreenBody>
        <Stack spacing={1} className="tform-stack">
          {step === 1 ? (
            <>

          <div className="tsetting-table-wrap tsetting-table-wrap-wide">
            <div className="tsetting-table">
              <UserSelect
                users={props.users}
                value={target}
                onChange={setTarget}
                label={props.settlement ? '配分を渡す人（対象ユーザー）' : '出金する人（対象ユーザー）'}
                settingLabel={props.settlement ? '渡す相手' : '出金する人'}
                disabled={!!props.settlement}
                code="C07BA"
              />
              <TextSettingField
                label="メモ" code="C07BA" title="メモ設定" fieldLabel="メモ（任意）"
                emptyText="（未入力）" allowEmpty separator
                value={note} onChange={setNote}
              />
            </div>
          </div>
          <AmountKeypad
            label={props.settlement ? '渡す額' : '出金額'}
            value={amount}
            onChange={setAmount}
            onConfirm={goNext}
            confirmDisabled={!canNext}
          />
            </>
          ) : (
            <>
          <Typography variant="subtitle2">
            {props.settlement
              ? `金種配分提案（${target} へ ${yen(amount)}）`
              : `渡す金種の調整（出金額 ${yen(amount)}）`}
          </Typography>
          <CountsEditor
            code="C07BA" label={props.settlement ? '渡す金種（提案が入っています。修正できます）' : '出す金種（提案が入っています）'}
            value={counts}
            onChange={setCounts}
            maxCounts={props.drawer}
          />
            </>
          )}
        </Stack>
      </ScreenBody>
      <div className="tmsg-slot tmsg-slot-tall">
      {step === 1
        ? <ConfirmGuide action="次へ" />
        : <ConfirmGuide action={props.settlement ? `${yen(amount)} の支払いを記録` : `${yen(amount)} を出金`} />}
      <ScreenNote>
        {target} の{props.settlement ? '配分残高' : '出金可能額'}：<b>{yen(props.settlement ? allocation : withdrawable)}</b>
      </ScreenNote>
      {/* 警告は高さ予算のため同時表示せず、優先度順に1つだけ出す */}
      {step === 1 && props.settlement && amount !== allocation ? (
        <Alert severity="warning">
          配分残高 {yen(allocation)} に対して {yen(amount)} を渡します。差額 {yen(Math.abs(amount - allocation))} は
          {amount < allocation ? '未払いとして残ります。' : '渡し過ぎとして残ります。'}
        </Alert>
      ) : step === 1 && !props.settlement && amount > withdrawable ? (
        <Alert severity="error">出金可能額を超えています</Alert>
      ) : step === 2 && overCounts ? (
        <Alert severity="error">レジ内にない金種が含まれています</Alert>
      ) : step === 2 && actualTotal !== amount ? (
        <Alert severity="warning">
          {suggestion === null
            ? 'レジ内の金種ではちょうど作れません。金種を調整してください。'
            : `金種の合計（${yen(actualTotal)}）が出金額（${yen(amount)}）と一致していません`}
        </Alert>
      ) : null}
      </div>
      <ScreenActions>
        {step === 1 ? (
          <>
            <Button onClick={props.onClose}>戻る</Button>
            <Button
              variant="contained"
              className={canNext ? 'tbtn-set-blink' : undefined}
              disabled={!canNext}
              onClick={goNext}
            >
              次へ
            </Button>
          </>
        ) : (
          <>
            <Button className="tbtn-stage-back" onClick={goBack}>戻る</Button>
            <Button
              variant="contained"
              className={canConfirm ? 'tbtn-set-blink' : undefined}
              disabled={!canConfirm}
              onClick={() =>
                props.onConfirm({
                  id: newId(), type: 'withdraw', createdAt: Date.now(), actor: props.actor,
                  target, counts: normalizeCounts(actual), note: note || undefined,
                })
              }
            >
              {props.settlement ? `${yen(amount)} の支払いを記録` : `${yen(amount)} を出金`}
            </Button>
          </>
        )}
      </ScreenActions>
    </FullScreen>
  );
}

function AdjustScreen(props: {
  users: string[];
  actor: string;
  drawer: Counts;
  onClose: () => void;
  onConfirm: (e: LedgerEntry) => void;
}) {
  // 2段階: 1画面目=種別/対象/調整額（テンキー）、2画面目=金種調整
  const [step, setStep] = useState<1 | 2>(1);
  const [kind, setKind] = useState<'expense' | 'shortage' | 'surplus'>('expense');
  const [target, setTarget] = useState(props.actor);
  const [counts, setCounts] = useState<Counts>(emptyCounts());
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState('');
  const total = countsTotal(counts);
  const sign = kind === 'surplus' ? 1 : -1;
  // テンキーで金額を入れると金種表へ提案を反映する（手動編集も可、合計と連動）
  const applyAmount = (v: number, k: typeof kind) => {
    setAmount(v);
    const unlimited: Counts = {};
    for (const d of DENOMINATIONS) unlimited[String(d)] = 999;
    const suggestion = makeChange(v, k === 'surplus' ? unlimited : props.drawer);
    if (suggestion) setCounts(suggestion);
  };
  const overCounts =
    sign < 0 &&
    DENOMINATIONS.some((d) => (counts[String(d)] || 0) > (props.drawer[String(d)] || 0));
  const kindLabel = { expense: '経費支出', shortage: '現金不足', surplus: '現金余剰' }[kind];
  const canNext = amount > 0;
  const canConfirm = total > 0 && !overCounts && amount === total;
  const goNext = () => {
    // 金種調整の初期値は提案金種（作れない場合は合計一致時のみ現状維持）
    const unlimited: Counts = {};
    for (const d of DENOMINATIONS) unlimited[String(d)] = 999;
    const suggestion = makeChange(amount, kind === 'surplus' ? unlimited : props.drawer);
    if (suggestion) setCounts(suggestion);
    else if (total !== amount) setCounts(emptyCounts());
    triggerScanTransition();
    setStep(2);
  };
  const goBack = () => {
    triggerScanTransition();
    setStep(1);
  };
  return (
    <FullScreen code="C07BB" title="過不足調整" onClose={props.onClose}>
      <ScreenBody>
        <Stack spacing={1} className="tform-stack">
          {step === 1 ? (
            <>

          <div className="tsetting-table-wrap tsetting-table-wrap-wide">
            <div className="tsetting-table">
              <Select
                code="C07BB" label="種別" title="種別選択" settingLabel="種別"
                value={kind}
                onChange={(e) => { const k = e.target.value as typeof kind; setKind(k); applyAmount(amount, k); }}
              >
                <MenuItem value="expense">経費支出（レジから出す・負担者の配分が減る）</MenuItem>
                <MenuItem value="shortage">現金不足（実物が台帳より少ない・負担者の配分が減る）</MenuItem>
                <MenuItem value="surplus">現金余剰（実物が台帳より多い・対象者の配分が増える）</MenuItem>
              </Select>
              <UserSelect
                users={props.users} value={target} onChange={setTarget}
                label="負担者／対象ユーザー" settingLabel="負担者" separator code="C07BB"
              />
              <TextSettingField
                label="メモ" code="C07BB" title="メモ設定" fieldLabel="メモ（任意）"
                emptyText="（未入力）" allowEmpty separator
                value={note} onChange={setNote}
              />
            </div>
          </div>
          <AmountKeypad
            label="調整額"
            value={amount}
            onChange={setAmount}
            onConfirm={goNext}
            confirmDisabled={!canNext}
          />
            </>
          ) : (
            <>
          <Typography variant="subtitle2">
            対象の金種の調整（調整額 {yen(amount)}）
          </Typography>
          <CountsEditor
            code="C07BB" label="対象の金種（提案が入っています）"
            value={counts}
            onChange={setCounts}
            maxCounts={sign < 0 ? props.drawer : undefined}
          />
            </>
          )}
        </Stack>
      </ScreenBody>
      <div className="tmsg-slot tmsg-slot-tall">
      {step === 1
        ? <ConfirmGuide action="次へ" />
        : <ConfirmGuide action={`調整を記録（${yen(sign * total)}）`} />}
      {step === 2 && overCounts ? (
        <Alert severity="error">レジ内にない金種が含まれています</Alert>
      ) : step === 2 && amount !== total ? (
        <Alert severity="error">
          レジ内の金種では {yen(amount)} をちょうど作れません。実際に動く金種を指定してください。
        </Alert>
      ) : null}
      </div>
      <ScreenActions>
        {step === 1 ? (
          <>
            <Button onClick={props.onClose}>戻る</Button>
            <Button
              variant="contained"
              className={canNext ? 'tbtn-set-blink' : undefined}
              disabled={!canNext}
              onClick={goNext}
            >
              次へ
            </Button>
          </>
        ) : (
          <>
            <Button className="tbtn-stage-back" onClick={goBack}>戻る</Button>
            <Button
              variant="contained"
              className={canConfirm ? 'tbtn-set-blink' : undefined}
              disabled={!canConfirm}
          onClick={() => {
            const delta: Counts = {};
            for (const d of DENOMINATIONS) delta[String(d)] = sign * (counts[String(d)] || 0);
            props.onConfirm({
              id: newId(), type: 'adjust', createdAt: Date.now(), actor: props.actor,
              target, deltaCounts: delta, amount: sign * total,
              note: note ? `${kindLabel}: ${note}` : kindLabel,
            });
          }}
        >
              調整を記録（{yen(sign * total)}）
            </Button>
          </>
        )}
      </ScreenActions>
    </FullScreen>
  );
}


function TransferScreen(props: {
  users: string[];
  actor: string;
  drawer: Counts;
  agg: Aggregate;
  fromMode: ModeId;
  /** 受け渡し先の候補モードと、そのイベント一覧（先頭がデフォルト） */
  counterparts: { mode: ModeId; events: EventInfo[] }[];
  onClose: () => void;
  onConfirm: (
    target: string,
    counts: Counts,
    toMode: ModeId,
    toEvent: EventInfo,
    note: string,
  ) => void;
  /** 集計・精算画面から開く場合の初期値（対象ユーザー固定・提案金種入り） */
  settlement?: { target: string; counts: Counts };
}) {
  const [target, setTarget] = useState(
    props.settlement?.target ??
      (props.users.includes(props.actor) ? props.actor : props.users[0] ?? props.actor),
  );
  const [amount, setAmount] = useState(
    props.settlement ? countsTotal(props.settlement.counts) : 0,
  );
  // 2段階: 1画面目=相手/対象/受渡額（テンキー）、2画面目=金種調整
  const [step, setStep] = useState<1 | 2>(1);
  const [counts, setCounts] = useState<Counts>(
    props.settlement ? normalizeCounts(props.settlement.counts) : emptyCounts(),
  );
  const [toMode, setToMode] = useState<ModeId>(
    props.counterparts[0]?.mode ?? props.fromMode,
  );
  const counterpart =
    props.counterparts.find((c) => c.mode === toMode) ?? props.counterparts[0];
  const counterpartEvents = counterpart?.events ?? [];
  const [toEventId, setToEventId] = useState(counterpartEvents[0]?.id ?? '');
  const [note, setNote] = useState(props.settlement ? '精算支払い' : '');
  const withdrawable = props.agg.users[target]?.withdrawable ?? 0;
  const allocation = props.agg.users[target]?.allocation ?? 0;
  const suggestion = useMemo(
    () => (amount > 0 ? makeChange(amount, props.drawer) : null),
    [amount, props.drawer],
  );
  const actual = counts;
  const actualTotal = countsTotal(actual);
  const overCounts = DENOMINATIONS.some(
    (d) => (actual[String(d)] || 0) > (props.drawer[String(d)] || 0),
  );
  const toEvent = counterpartEvents.find((e) => e.id === toEventId) ?? null;
  // 精算支払いでは金種差額で配分額より多く渡すこともあるため上限チェックを外し、
  // 差額は配分残高（未払い／渡し過ぎ）として残す
  const canNext =
    amount > 0 && (props.settlement || amount <= withdrawable) &&
    toEvent !== null && counterpart !== undefined;
  const canConfirm =
    canNext && actualTotal === amount && !overCounts;
  const goNext = () => {
    // 金種調整の初期値: 精算提案が額と一致していればそのまま、他は提案金種
    if (!(props.settlement && countsTotal(counts) === amount)) {
      setCounts(suggestion ?? emptyCounts());
    }
    triggerScanTransition();
    setStep(2);
  };
  const goBack = () => {
    triggerScanTransition();
    setStep(1);
  };
  return (
    <FullScreen code="C07BF" title="団体間調整" onClose={props.onClose}>
      <ScreenBody>
        <Stack spacing={1} className="tform-stack">
          {step === 1 ? (
            <>

          <div className="tsetting-table-wrap tsetting-table-wrap-wide">
            <div className="tsetting-table">
              <Select
                settingLabel="相手モード" title="相手モード選択"
              code="C07BF"
              label="相手モード"
              value={toMode}
              onChange={(e) => {
                const next = e.target.value as ModeId;
                setToMode(next);
                const nextEvents =
                  props.counterparts.find((c) => c.mode === next)?.events ?? [];
                setToEventId(nextEvents[0]?.id ?? '');
              }}
            >
              {props.counterparts.map((c) => (
                <MenuItem key={c.mode} value={c.mode}>{modeLabel(c.mode)}</MenuItem>
              ))}
              </Select>
          {counterpartEvents.length === 0 ? null : (
              <Select
                settingLabel="受け入れ先" separator title="受け入れ先選択"
                code="C07BF"
                label={`受け入れ先イベント（${modeLabel(toMode)}）`}
                value={toEventId}
                onChange={(e) => setToEventId(e.target.value)}
              >
                {counterpartEvents.map((ev) => (
                  <MenuItem key={ev.id} value={ev.id}>{ev.name}（{ev.date}）</MenuItem>
                ))}
              </Select>
          )}
          <UserSelect
            users={props.users}
            value={target}
            onChange={setTarget}
            label="配分を受け取る人（対象ユーザー）"
            settingLabel="受け取る人" separator
            disabled={!!props.settlement}
            code="C07BF"
          />
              <TextSettingField
                label="メモ" code="C07BF" title="メモ設定" fieldLabel="メモ（任意）"
                emptyText="（未入力）" allowEmpty separator
                value={note} onChange={setNote}
              />
            </div>
          </div>
          <AmountKeypad
            label="受け渡し額"
            value={amount}
            onChange={setAmount}
            onConfirm={goNext}
            confirmDisabled={!canNext}
          />
            </>
          ) : (
            <>
          <Typography variant="subtitle2">
            渡す金種の調整（受け渡し額 {yen(amount)}）
          </Typography>
          <CountsEditor
            code="C07BF" label={props.settlement ? '渡す金種（精算の提案が入っています）' : '渡す金種（提案が入っています）'}
            value={counts}
            onChange={setCounts}
            maxCounts={props.drawer}
          />
            </>
          )}
        </Stack>
      </ScreenBody>
      <div className="tmsg-slot tmsg-slot-tall">
      {step === 1
        ? <ConfirmGuide action="次へ" />
        : <ConfirmGuide action={`${yen(amount)} を受け渡す`} />}
      <ScreenNote>
        両モードにペアで記録します。{target} の{props.settlement ? '配分残高' : '出金可能額'}：<b>{yen(props.settlement ? allocation : withdrawable)}</b>
      </ScreenNote>
      {/* 警告は高さ予算のため同時表示せず、優先度順に1つだけ出す */}
      {step === 1 && counterpartEvents.length === 0 ? (
        <Alert severity="error">
          相手モードにイベントがありません。先にそのモードでイベントを作成してください。
        </Alert>
      ) : step === 1 && props.settlement && amount !== allocation ? (
        <Alert severity="warning">
          配分残高 {yen(allocation)} に対して {yen(amount)} を渡します。差額 {yen(Math.abs(amount - allocation))} は
          {amount < allocation ? '未払いとして残ります。' : '渡し過ぎとして残ります。'}
        </Alert>
      ) : step === 1 && !props.settlement && amount > withdrawable ? (
        <Alert severity="error">出金可能額を超えています</Alert>
      ) : step === 2 && overCounts ? (
        <Alert severity="error">レジ内にない金種が含まれています</Alert>
      ) : step === 2 && actualTotal !== amount ? (
        <Alert severity="warning">
          {suggestion === null
            ? 'レジ内の金種ではちょうど作れません。金種を調整してください。'
            : `金種の合計（${yen(actualTotal)}）が受け渡し額（${yen(amount)}）と一致していません`}
        </Alert>
      ) : null}
      </div>
      <ScreenActions>
        {step === 1 ? (
          <>
            <Button onClick={props.onClose}>戻る</Button>
            <Button
              variant="contained"
              className={canNext ? 'tbtn-set-blink' : undefined}
              disabled={!canNext}
              onClick={goNext}
            >
              次へ
            </Button>
          </>
        ) : (
          <>
            <Button className="tbtn-stage-back" onClick={goBack}>戻る</Button>
            <Button
              variant="contained"
              className={canConfirm ? 'tbtn-set-blink' : undefined}
              disabled={!canConfirm}
              onClick={() =>
                toEvent && counterpart &&
                props.onConfirm(target, normalizeCounts(actual), counterpart.mode, toEvent, note)
              }
            >
              {yen(amount)} を受け渡す
            </Button>
          </>
        )}
      </ScreenActions>
    </FullScreen>
  );
}

function ItemScreen(props: {
  users: string[];
  actor: string;
  initial: Item | null;
  /** 新規登録時にセットとして作るか（編集時は initial の種別を引き継ぐ） */
  initialKind?: 'set';
  /** 構成品候補を含む全商品 */
  items: Item[];
  onClose: () => void;
  onSave: (item: Item) => void;
}) {
  const isSet = props.initial ? isSetItem(props.initial) : props.initialKind === 'set';
  const [name, setName] = useState(props.initial?.name ?? '');
  const [price, setPrice] = useState(props.initial?.price ?? (isSet ? 0 : 1000));
  const [priceTouched, setPriceTouched] = useState(props.initial !== null);
  // 無料配布トグル: ONで価格0円（保存はprice=0のまま）。
  // 既存品が0円ならON表示。ON前の価格と自動追随状態を保持しOFFで復元する
  const [free, setFree] = useState(props.initial != null && props.initial.price === 0);
  const [priceBeforeFree, setPriceBeforeFree] = useState<
    { price: number; touched: boolean } | null
  >(null);
  const [unlimited, setUnlimited] = useState(props.initial != null && props.initial.stock == null);
  const [stock, setStock] = useState(props.initial?.stock ?? 10);
  const [recipients, setRecipients] = useState<string[]>(
    props.initial ? itemRecipients(props.initial) : [props.actor],
  );
  const [componentQty, setComponentQty] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const c of props.initial?.components ?? []) out[c.itemId] = c.qty;
    return out;
  });
  // 案内設定風フォーム: ラベルボタンから各入力画面へ遷移する
  const [variation, setVariation] = useState({
    group: props.initial?.variationGroup ?? '',
    axis1Name: props.initial?.variationAxis1Name ?? '',
    axis1: props.initial?.variationAxis1 ?? '',
    axis2Name: props.initial?.variationAxis2Name ?? '',
    axis2: props.initial?.variationAxis2 ?? '',
  });
  const [pendingVariation, setPendingVariation] = useState(variation);
  const [openField, setOpenField] = useState<
    null | 'name' | 'stock' | 'components' | 'variation'
  >(null);
  const [pendingName, setPendingName] = useState('');
  const [pendingStock, setPendingStock] = useState(0);
  const freshRef = useRef(true);
  const [pendingQty, setPendingQty] = useState<Record<string, number>>({});
  // 構成品候補: 単品のみ（入れ子セット不可）。選択済みのアーカイブ済み品も保持のため含める
  const candidates = props.items.filter(
    (i) => !isSetItem(i) && i.id !== props.initial?.id &&
      (!i.archived || (props.initial?.components ?? []).some((c) => c.itemId === i.id)),
  );
  const missingComponents = Object.entries(componentQty)
    .filter(([id, qty]) => qty > 0 && !props.items.some((i) => i.id === id));
  const selectedComponents = candidates
    .filter((i) => (componentQty[i.id] ?? 0) > 0)
    .map((i) => ({ item: i, qty: componentQty[i.id] }));
  const componentTotal = selectedComponents.reduce(
    (sum, { item, qty }) => sum + item.price * qty, 0,
  );
  const pendingSelected = candidates.filter((i) => (pendingQty[i.id] ?? 0) > 0);
  const pendingTotal = pendingSelected.reduce(
    (sum, i) => sum + i.price * (pendingQty[i.id] ?? 0), 0,
  );
  const componentPager = usePager(candidates.length, 44, { reservedHeight: 26 });
  const valid = name.trim().length > 0 && price >= 0 && recipients.length >= 1 &&
    (isSet
      ? selectedComponents.length > 0 && missingComponents.length === 0
      : unlimited || stock >= 0);
  const applyComponents = (next: Record<string, number>) => {
    setComponentQty(next);
    // 価格を手で触るまでは構成品合計に追随させる
    if (!priceTouched) {
      setPrice(candidates.reduce(
        (sum, i) => sum + i.price * (next[i.id] ?? 0), 0,
      ));
    }
  };
  const setPendingComponentQty = (item: Item, qty: number) => {
    setPendingQty((prev) => ({
      ...prev,
      [item.id]: Math.max(0, Math.min(99, qty)),
    }));
  };
  const componentsSummary = selectedComponents.length > 0
    ? `${selectedComponents.map(({ item, qty }) => `${item.name}×${qty}`).join('・')}（合計 ${yen(componentTotal)}）`
    : '未選択';
  return (
    <FullScreen code="C07AB" title="商品管理" onClose={props.onClose}>
      <ScreenBody>
        <div className="tsetting-table-wrap">
        <div className="tsetting-table">
          <SettingRow
            label="名称"
            value={name.trim() !== '' ? name : '（未入力）'}
            onOpen={() => {
              setPendingName(name);
              setOpenField('name');
            }}
          />
          <PriceField
            label="価格"
            title={isSet ? 'セット価格設定' : '価格設定'}
            code="C07AB"
            value={price}
            disabled={free}
            displayValue={free ? '無料配布' : undefined}
            onChange={(v) => {
              setPriceTouched(true);
              setPrice(v);
              // テンキーで0円にしたら無料配布ONと整合させる
              setFree(v === 0);
              setPriceBeforeFree(null);
            }}
            extra={
              <span className="tsetting-stock-ctrl">
                <ToggleButton
                  className="tsetting-free"
                  checked={free} label="無料配布"
                  onChange={(on) => {
                    if (on) {
                      setPriceBeforeFree({ price, touched: priceTouched });
                      setPrice(0);
                      // 無料配布中は構成品合計へ追随させない
                      setPriceTouched(true);
                      setFree(true);
                    } else {
                      setFree(false);
                      if (priceBeforeFree) {
                        setPriceTouched(priceBeforeFree.touched);
                        // 自動追随だった場合は現在の構成品合計へ戻す
                        setPrice(priceBeforeFree.touched ? priceBeforeFree.price : componentTotal);
                        setPriceBeforeFree(null);
                      }
                      // 元々0円（既存品・テンキー0円設定）は0円のまま
                    }
                  }}
                />
              </span>
            }
          />
          {isSet ? (
            <>
              <SettingRow
                separator
                label="構成品"
                value={componentsSummary}
                onOpen={() => {
                  setPendingQty({ ...componentQty });
                  setOpenField('components');
                }}
              />
              {missingComponents.length > 0 && (
                <Alert severity="error">
                  構成品が見つかりません（{missingComponents.length}件）。保存するには、見つからない構成品を取り除いてください。
                  <Button
                    size="small"
                    className="tbtn-immediate"
                    onClick={() => {
                      const next = { ...componentQty };
                      for (const [id] of missingComponents) delete next[id];
                      applyComponents(next);
                    }}
                  >
                    見つからない構成品を取り除く
                  </Button>
                </Alert>
              )}
            </>
          ) : (
            <>
              <SettingRow
                separator
                label="在庫数"
                value={unlimited ? '無制限' : `${stock.toLocaleString()}点`}
                disabled={unlimited}
                ariaLabel={
                  unlimited
                    ? '在庫数 無制限'
                    : `在庫数 ${stock}点。押してテンキーで変更`
                }
                onOpen={() => {
                  setPendingStock(stock);
                  freshRef.current = true;
                  setOpenField('stock');
                }}
                extra={
                  <span className="tsetting-stock-ctrl">
                    <IconButton
                      size="small" aria-label="在庫数を減らす"
                      disabled={unlimited || stock <= 0}
                      onClick={() => setStock(Math.max(0, stock - 1))}
                    >
                      <RemoveIcon />
                    </IconButton>
                    <IconButton
                      size="small" aria-label="在庫数を増やす"
                      disabled={unlimited}
                      onClick={() => setStock(stock + 1)}
                    >
                      <AddIcon />
                    </IconButton>
                    <ToggleButton
                      className="tsetting-unlimited"
                      checked={unlimited} label="在庫無制限" onChange={setUnlimited}
                    />
                  </span>
                }
              />
            </>
          )}
          <SettingRow
            separator
            label="バリエーション"
            value={variation.group.trim()
              ? `${variation.group.trim()}（${[variation.axis1, variation.axis2].filter(Boolean).join('・') || '軸未設定'}）`
              : 'なし'}
            onOpen={() => {
              setPendingVariation(variation);
              setOpenField('variation');
            }}
          />
          <UserMultiSelect
            users={props.users} values={recipients} onChange={setRecipients}
            label={isSet ? 'セット受取人（構成品価格が全て0円の場合）' : '売上を受け取る人'}
            settingLabel="受取人"
            code="C07AB"
          />
        </div>
        {isSet ? (
          <TableNote>
            ※セット在庫は構成品の残在庫から算出し、販売で構成品在庫が減ります。売上は構成品価格比で各受取人へ按分され、受取人は構成品価格が全て0円の場合に使われます。
          </TableNote>
        ) : props.initial ? (
          <TableNote>※価格・受取人の変更は過去の売上には遡及しません。</TableNote>
        ) : null}
        </div>
      </ScreenBody>
      <ConfirmGuide action="保存" />
      <ScreenActions>
        <Button onClick={props.onClose}>戻る</Button>
        <Button
          variant="contained"
          className={valid ? 'tbtn-set-blink' : undefined}
          disabled={!valid}
          onClick={() =>
            props.onSave({
              id: props.initial?.id ?? newId(),
              name: name.trim(),
              price,
              stock: isSet || unlimited ? null : stock,
              recipient: recipients[0],
              recipients,
              ...(isSet
                ? {
                    kind: 'set' as const,
                    components: selectedComponents.map(({ item, qty }) => ({
                      itemId: item.id, qty,
                    })),
                  }
                : {}),
              ...(variation.group.trim()
                ? {
                    variationGroup: variation.group.trim(),
                    variationAxis1Name: variation.axis1Name.trim() || undefined,
                    variationAxis1: variation.axis1.trim() || undefined,
                    variationAxis2Name: variation.axis2Name.trim() || undefined,
                    variationAxis2: variation.axis2.trim() || undefined,
                  }
                : {}),
              ...(props.initial?.paymentRestriction
                ? { paymentRestriction: props.initial.paymentRestriction }
                : {}),
              archived: props.initial?.archived ?? false,
              updatedAt: Date.now(),
              updatedBy: props.actor,
            })
          }
        >
          保存
        </Button>
      </ScreenActions>
      {openField === 'name' && (
        <SettingScreen
          code="C07AB"
          title={isSet ? 'セット名称設定' : '名称設定'}
          setDisabled={pendingName.trim() === ''}
          onClose={() => setOpenField(null)}
          onSet={() => setName(pendingName.trim())}
        >
          <TextField
            label={isSet ? 'セット名称' : '名称'}
            value={pendingName}
            autoFocus
            onChange={(e) => setPendingName(e.target.value)}
          />
        </SettingScreen>
      )}
      {openField === 'stock' && (
        <SettingScreen
          code="C07AB"
          title="在庫数設定"
          bodyClassName="tprice-keypad-body"
          onClose={() => setOpenField(null)}
          onSet={() => setStock(pendingStock)}
          onKeyDown={(e) => {
            if (/^[0-9]$/.test(e.key)) {
              const fresh = freshRef.current; freshRef.current = false;
              setPendingStock((v) => keypadNextValue(v, e.key, fresh) ?? v);
            } else if (e.key === 'Backspace') {
              freshRef.current = false;
              setPendingStock((v) => Math.trunc(v / 10));
            }
          }}
        >
          <AmountKeypad
            label="在庫数（初期在庫）" unit="点"
            value={pendingStock} onChange={setPendingStock}
          />
        </SettingScreen>
      )}
      {openField === 'variation' && (
        <SettingScreen
          code="C07AB"
          title="バリエーション設定"
          note="同じグループ名の商品はレジ画面で1項目に集約され、軸1（営業所等）と軸2（色等）の組み合わせで選べます。グループ名を空にすると通常の商品に戻ります。"
          onClose={() => setOpenField(null)}
          onSet={() => setVariation(pendingVariation)}
        >
          <div className="tvariation-fields">
            <TextField label="グループ名（例: バスステッカー）" value={pendingVariation.group}
              onChange={(e) => setPendingVariation({ ...pendingVariation, group: e.target.value })} />
            <TextField label="軸1の名前（例: 営業所）" value={pendingVariation.axis1Name}
              onChange={(e) => setPendingVariation({ ...pendingVariation, axis1Name: e.target.value })} />
            <TextField label="軸1の値（例: 高津）" value={pendingVariation.axis1}
              onChange={(e) => setPendingVariation({ ...pendingVariation, axis1: e.target.value })} />
            <TextField label="軸2の名前（例: 色）" value={pendingVariation.axis2Name}
              onChange={(e) => setPendingVariation({ ...pendingVariation, axis2Name: e.target.value })} />
            <TextField label="軸2の値（例: 白。色なしは空）" value={pendingVariation.axis2}
              onChange={(e) => setPendingVariation({ ...pendingVariation, axis2: e.target.value })} />
          </div>
        </SettingScreen>
      )}
      {openField === 'components' && (
        <SettingScreen
          code="C07AB"
          title="構成品設定"
          setDisabled={pendingSelected.length === 0}
          note={
            pendingSelected.length > 0
              ? `構成品合計 ${yen(pendingTotal)}`
              : '構成品を1つ以上選んでください'
          }
          actionsLeft={<PageNav pager={componentPager} />}
          onClose={() => setOpenField(null)}
          onSet={() => applyComponents(pendingQty)}
        >
          <div className="ttable-wrap tset-components-table" ref={componentPager.ref}>
            <table className="ttable">
              <thead>
                <tr>
                  <th>商品</th>
                  <th className="num col-price">単価</th>
                  <th className="ctr col-count-ctrl">数量</th>
                </tr>
              </thead>
              <tbody>
                {candidates.slice(componentPager.start, componentPager.end).map((item) => {
                  const qty = pendingQty[item.id] ?? 0;
                  return (
                    <tr key={item.id} className={qty > 0 ? 'tset-selected' : undefined}>
                      <td>
                        <span className="tset-name">{item.name}{item.archived ? '（アーカイブ済み）' : ''}</span>
                      </td>
                      <td className="num">{yen(item.price)}</td>
                      <td className="ctr">
                        <span className="tcount-ctrl">
                          <IconButton
                            size="small" aria-label={`${item.name}の構成数量を減らす`}
                            disabled={qty <= 0}
                            onClick={() => setPendingComponentQty(item, qty - 1)}
                          >
                            <RemoveIcon />
                          </IconButton>
                          <Typography component="span" sx={{ minWidth: 28, textAlign: 'center' }}>{qty}</Typography>
                          <IconButton
                            size="small" aria-label={`${item.name}の構成数量を増やす`}
                            onClick={() => setPendingComponentQty(item, qty + 1)}
                          >
                            <AddIcon />
                          </IconButton>
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {candidates.length === 0 && (
                  <tr><td colSpan={3}>構成品にできる単品商品がありません。先に単品を登録してください。</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </SettingScreen>
      )}
    </FullScreen>
  );
}
function EventScreen(props: {
  events: EventInfo[];
  sharedCatalog: boolean;
  onClose: () => void;
  onCreate: (name: string, date: string, copyFromId: string | null) => void;
}) {
  const nowLocal = new Date();
  const today = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`; // UTCではなく端末の暦日
  const [name, setName] = useState('');
  const [date, setDate] = useState(today);
  const [copyFrom, setCopyFrom] = useState<string>('');
  const copyData = copyFrom ? getEventData(copyFrom) : null;
  const copySourceItems = copyFrom ? getItemsOf(copyFrom) : [];
  const copyReferencedIds = new Set(
    copySourceItems.filter((i) => !i.archived && isSetItem(i))
      .flatMap((i) => (i.components ?? []).map((c) => c.itemId)),
  );
  const copyCount = copySourceItems.filter(
    (i) => !i.archived || copyReferencedIds.has(i.id),
  ).length;
  const copyLoading = copyFrom !== '' && copyData !== null && !copyData.loaded;
  return (
    <FullScreen code="C07AE" title="イベント作成" onClose={props.onClose}>
      <ScreenBody>
        <div className="tsetting-table-wrap">
          <div className="tsetting-table">
            <TextSettingField
              label="イベント名" code="C07AE" title="イベント名設定"
              fieldLabel="イベント名（例: 文化祭2026）"
              value={name} onChange={setName}
            />
            <DateSettingField
              label="日付" code="C07AE" separator
              value={date} onChange={setDate}
            />
            {!props.sharedCatalog && (
              <Select
                code="C07AE"
                label="商品をコピーする元イベント（任意）"
                title="コピー元選択"
                settingLabel="コピー元"
                separator
                value={copyFrom}
                onChange={(e) => setCopyFrom(e.target.value)}
              >
                <MenuItem value="">コピーしない</MenuItem>
                {props.events.map((ev) => (
                  <MenuItem key={ev.id} value={ev.id}>{ev.name}（{ev.date}）</MenuItem>
                ))}
              </Select>
            )}
          </div>
          {props.sharedCatalog ? (
            <TableNote>
              ※商品一覧は本部と支部で共通（共有カタログ）のため、
              イベント作成時のコピーは不要です。在庫の残数はこのイベントの
              売上から別々に計算されます。
            </TableNote>
          ) : copyFrom ? (
            <TableNote>
              ※{copyLoading ? '商品を読み込み中…' : `${copyCount}件の商品をコピーします（在庫数は登録値のまま）。`}
            </TableNote>
          ) : null}
        </div>
      </ScreenBody>
      <ConfirmGuide action="作成" />
      <ScreenActions>
        <Button onClick={props.onClose}>戻る</Button>
        <Button
          variant="contained"
          className={name.trim() && date && !copyLoading ? 'tbtn-set-blink' : undefined}
          disabled={!name.trim() || !date || copyLoading}
          onClick={() => props.onCreate(name.trim(), date, copyFrom || null)}
        >
          作成
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

// ---- 端末連携（ローカル版のみ） ----
// 方式A WebRTC手動ペアリング（サーバー不要）／方式B 親機サーバー（server.mjs）。
// どちらも子機の書き込みは親側で直列適用され、子機のlocalStorageは上書きされない。
//
// 画面構成（2026-12-13再設計）: 会計画面（レジ→数量→確認→金種→お釣り）と
// 同じく「1画面1目的」で分ける。最初に方式と役割を選び（選択画面様式:
// 格子＋選択→次へ点滅、注記は格子直下）、選んだ役割の画面だけを表示する
// （親機・子機セクションの同居は廃止）。各役割は手順を段階ごとに1画面ずつ
// 進め、進捗は黒地白罫線表で現在行を黄色にして示す。設定方法の長文も
// 話題別画面に分けて1画面に詰め込まない。
type PeerView = 'select' | 'host' | 'child' | 'server' | 'guide';
// 端末連携を開いた入口。初期選択から開いた場合は親機を選べない（下記）
type PeerOrigin = 'setup' | 'menu';
type GuideTopic = 'host' | 'child' | 'server' | 'notes';

const PEER_VIEW_OPTIONS: { id: Exclude<PeerView, 'select'>; label: string; desc: string }[] = [
  { id: 'host', label: 'WebRTC 親機', desc: 'この端末のデータが正' },
  { id: 'child', label: 'WebRTC 子機', desc: '親機のデータを表示・操作' },
  { id: 'server', label: '親機サーバーへ接続', desc: 'サーバーのデータが正' },
  { id: 'guide', label: '設定方法', desc: '手順と推奨構成' },
];

const GUIDE_TOPICS: { id: GuideTopic; label: string; desc: string }[] = [
  { id: 'host', label: 'WebRTC 親機の手順', desc: 'コード発行から接続まで' },
  { id: 'child', label: 'WebRTC 子機の手順', desc: 'コード受け取りから接続まで' },
  { id: 'server', label: '親機サーバーの設定', desc: '起動と子機の接続' },
  { id: 'notes', label: '回線と注意', desc: '文化祭での推奨構成' },
];

/** 手順表: 現在の段階の行を黄色（選択セル様式）で示す */
function PeerSteps(props: { steps: string[]; current: number }) {
  return (
    <table className="ttable tpeer-steps" aria-label="手順">
      <tbody>
        {props.steps.map((s, i) => (
          <tr key={s} className={i + 1 === props.current ? 'tpeer-step-current' : undefined}>
            <th className="tpeer-step-no">{i + 1}</th>
            <td>{s}{i + 1 < props.current ? '（済）' : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 接続コード／応答コードのQR表示。長すぎて描けない場合は注記を出す */
function PeerQrView(props: { text: string; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (!props.text || !canvasRef.current) return;
    const canvas = canvasRef.current;
    // QR生成ライブラリは連携画面でだけ要るので遅延読み込みする
    import('qrcode')
      .then((mod) => mod.default.toCanvas(canvas, props.text, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 320,
        color: { dark: '#000000', light: '#ffffff' },
      }))
      .catch(() => setFailed(true));
  }, [props.text]);
  if (!props.text) return null;
  if (failed) {
    return (
      <ScreenNote>
        コードが長くQR表示できません。下のコピー＆貼り付けで渡してください。
      </ScreenNote>
    );
  }
  return (
    <Box className="tpeer-qr-wrap">
      <canvas ref={canvasRef} className="tpeer-qr" role="img" aria-label={`${props.label}のQRコード`} />
      <ScreenNote>相手の端末で「QRコードを読み取る」からこのQRを読み取ってください。</ScreenNote>
    </Box>
  );
}

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<{ rawValue?: string }[]>;
}

/**
 * カメラでQRを読み取る。BarcodeDetector対応ブラウザではそれを、
 * 非対応ではjsQRで映像フレームを解析する。権限拒否・非対応時は
 * エラー表示してコピー＆貼り付けへ自然に戻れる。
 */
function PeerQrScanner(props: {
  label: string;
  onResult: (text: string) => void;
  onCancel: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState('');
  const doneRef = useRef(false);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const canvas = document.createElement('canvas');
    const Detector = (window as unknown as {
      BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
    }).BarcodeDetector;
    const detector = Detector ? new Detector({ formats: ['qr_code'] }) : null;
    const finish = (text: string) => {
      if (doneRef.current) return;
      doneRef.current = true;
      props.onResult(text.trim());
    };
    const tick = async () => {
      if (stopped || doneRef.current) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        try {
          if (detector) {
            const codes = await detector.detect(video);
            const value = codes.find((c) => c.rawValue)?.rawValue;
            if (value) { finish(value); return; }
          } else {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0);
              const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const { default: jsQR } = await import('jsqr');
              const found = jsQR(img.data, img.width, img.height);
              if (found?.data) { finish(found.data); return; }
            }
          }
        } catch { /* 次フレームで再試行 */ }
      }
      raf = requestAnimationFrame(() => { void tick(); });
    };
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('このブラウザではカメラを使えません');
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' }, audio: false,
        });
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        raf = requestAnimationFrame(() => { void tick(); });
      } catch (e) {
        setError(
          'カメラを使えませんでした（権限拒否または非対応）。' +
          '下の欄へコピー＆貼り付けで渡してください。' +
          (e instanceof Error && e.message ? `（${e.message}）` : ''),
        );
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Box className="tpeer-qr-wrap">
      {error ? <Alert severity="error">{error}</Alert> : (
        <>
          <video ref={videoRef} className="tpeer-qr-video" playsInline muted
            aria-label={`${props.label}のQR読み取りカメラ`} />
          <ScreenNote>{props.label}のQRコードをカメラに写してください。</ScreenNote>
        </>
      )}
      <Box className="tpeer-btn-row">
        <Button onClick={props.onCancel}>QR読み取りをやめる</Button>
      </Box>
    </Box>
  );
}

/** 親機サーバー server.mjs をアプリからダウンロードする */
function downloadServerFile() {
  const blob = new Blob([serverSource], { type: 'text/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'server.mjs';
  a.click();
  URL.revokeObjectURL(url);
}

function PeerScreen(props: { origin: PeerOrigin; onClose: () => void; onNotice: (s: string) => void; initialView?: PeerView; isGuest?: boolean }) {
  const [, setTick] = useState(0);
  useEffect(() => subscribePeer(() => setTick((t) => t + 1)), []);
  const peer = getPeerState();
  // 接続中なら、その役割の画面から開く（切断・追加の導線に直行できる）
  const [view, setView] = useState<PeerView>(() => {
    const r = getPeerState().role;
    return r === 'host' ? 'host' : r === 'child' ? 'child' : r === 'server-child' ? 'server'
      : props.initialView ?? 'select';
  });
  const [pendingView, setPendingView] = useState<Exclude<PeerView, 'select'> | null>(null);
  const [guideTopic, setGuideTopic] = useState<GuideTopic | null>(null);
  const [pendingGuide, setPendingGuide] = useState<GuideTopic | null>(null);
  // 段階: 親機 1発行→2渡す→3応答貼付→4完了／子機 1貼付→2生成・渡す→3接続待ち・完了
  const [hostStep, setHostStep] = useState(() => (getPeerState().role === 'host' ? 4 : 1));
  const [childStep, setChildStep] = useState(() => (getPeerState().role === 'child' ? 3 : 1));
  const [offerCode, setOfferCode] = useState('');
  const [answerInput, setAnswerInput] = useState('');
  const [offerInput, setOfferInput] = useState('');
  const [answerCode, setAnswerCode] = useState('');
  const [serverUrl, setServerUrl] = useState(() =>
    window.location.protocol === 'http:' ? window.location.origin : 'http://192.168.0.10:8787');
  const [serverCode, setServerCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  // QR読み取り中か（'offer'=子機が接続コードを読む／'answer'=親機が応答コードを読む）
  const [scanning, setScanning] = useState<'offer' | 'answer' | null>(null);
  // 各役割画面から設定方法へ行った場合の戻り先（元の段階に戻る）
  const [guideReturn, setGuideReturn] = useState<PeerView | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setLocalError('');
    try { await fn(); } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
      requestErrorBeep();
    } finally { setBusy(false); }
  };
  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      props.onNotice(`${label}をコピーしました`);
    } catch {
      setLocalError('コピーできませんでした。長押し等で選択してコピーしてください');
    }
  };
  // 画面内の段階・役割切替も遷移として走査ラグを出す
  const goView = (v: PeerView) => { setLocalError(''); setView(v); triggerScanTransition(); };
  const goHostStep = (n: number) => { setHostStep(n); triggerScanTransition(); };
  const goChildStep = (n: number) => { setChildStep(n); triggerScanTransition(); };

  const roleLabel = peer.role === 'host'
    ? `親機（子機${peer.peerCount}台接続中${peer.pendingCount ? `・接続待ち${peer.pendingCount}枠` : ''}）`
    : peer.role === 'child' ? '子機（親機に接続中）'
    : peer.role === 'server-child' ? '子機（親機サーバーに接続中）'
    : '未接続（この端末のデータ）';
  const title = view === 'host' ? '端末連携 親機'
    : view === 'child' ? '端末連携 子機'
    : view === 'server' ? '端末連携 サーバー接続'
    : view === 'guide' ? '端末連携 設定方法'
    : '端末連携';

  const statusTable = (
    <table className="ttable tpeer-status">
      <tbody>
        <tr><th>状態</th><td>{roleLabel}</td></tr>
        {peer.status && <tr><th>案内</th><td>{peer.status}</td></tr>}
      </tbody>
    </table>
  );
  const errorAlert = (localError || peer.error) ? (
    <Alert severity="error">{localError || peer.error}</Alert>
  ) : null;
  // 役割画面から選択画面へ戻る（画面自体は閉じないため段階戻し扱い）
  const backToSelect = (
    <Button className="tbtn-stage-back" onClick={() => goView('select')}>戻る</Button>
  );
  // 各方式・各役割画面から、その方式の設定方法へ直接行くリンク。
  // 戻ると元の役割画面・段階に戻る（段階stateは保持される）。
  const guideLink = (topic: GuideTopic, from: PeerView) => (
    <Box className="tpeer-btn-row">
      <Button onClick={() => {
        setGuideReturn(from);
        setGuideTopic(topic);
        goView('guide');
      }}>
        この方式の設定方法を見る
      </Button>
    </Box>
  );

  // ---------- 方式・役割の選択 ----------
  if (view === 'select') {
    return (
      <FullScreen code="C07CC" title={title} trackDirty={false} onClose={props.onClose}>
        <ScreenBody>
          <div className="tpeer-layout">
            {statusTable}
            {errorAlert}
            <Box className="tsetup-unit">
              <Grid container spacing={1}>
                {PEER_VIEW_OPTIONS.map((o) => {
                  const selected = pendingView === o.id;
                  // 初期選択から開いた場合は親機を選べない（モード未確定のまま
                  // この端末のデータを正にしない）。既に親機として接続中なら、
                  // 状態表示・終了のため親機画面へは戻れる。
                  const disabled = (o.id === 'host' && props.origin === 'setup' && peer.role !== 'host')
                    || (o.id === 'host' && (peer.role === 'child' || peer.role === 'server-child'))
                    || (o.id === 'child' && peer.role === 'host')
                    || (o.id === 'server' && (peer.role === 'host' || peer.role === 'child'));
                  return (
                    <Grid key={o.id} size={{ xs: 12, sm: 6 }}>
                      <Button
                        className={selected ? 'tchoice-btn tpeer-choice tbtn-immediate tbtn-selected' : 'tchoice-btn tpeer-choice tbtn-immediate'}
                        aria-pressed={selected}
                        disabled={disabled}
                        onClick={() => setPendingView(selected ? null : o.id)}
                      >
                        <span>{o.label}</span>
                        <span className="tpeer-choice-desc">{o.desc}</span>
                      </Button>
                    </Grid>
                  );
                })}
              </Grid>
              <ScreenNote>
                この端末の役割を選んでください。接続中の役割と両立しない選択は押せません
                （先に切断してください）。
                {props.origin === 'setup' && peer.role !== 'host' && (
                  <>初期選択から開いた場合は、モードが確定していないため
                  WebRTC親機は選べません（親機にする場合は、モード・イベント・
                  ユーザーを選んでメニューから開いてください）。</>
                )}
              </ScreenNote>
              <ConfirmGuide verb="選択後" action="次へ" />
            </Box>
          </div>
        </ScreenBody>
        <ScreenActions>
          <Button onClick={props.onClose}>戻る</Button>
          <Box sx={{ flex: 1 }} />
          <Button
            className={pendingView ? 'tbtn-set-blink' : undefined}
            disabled={!pendingView}
            onClick={() => {
              if (!pendingView) return;
              if (pendingView === 'guide') { setGuideReturn(null); setGuideTopic(null); }
              goView(pendingView);
            }}
          >
            次へ
          </Button>
        </ScreenActions>
      </FullScreen>
    );
  }

  // ---------- WebRTC 親機 ----------
  if (view === 'host') {
    const steps = ['接続コードを発行する', '子機へ接続コードを渡す', '子機の応答コードを貼り付ける', '接続完了'];
    return (
      <FullScreen code="C07CC" title={title} trackDirty={false} onClose={props.onClose}>
        <ScreenBody>
          <div className="tpeer-layout">
            {statusTable}
            <PeerSteps steps={steps} current={hostStep} />
            {guideLink('host', 'host')}
            {errorAlert}
            {hostStep === 1 && (
              <>
                <ScreenNote>
                  この端末のデータが正になります。子機1台につき接続コードを1つ発行してください。
                </ScreenNote>
                <Box className="tpeer-btn-row">
                  <Button
                    variant="contained" className="tbtn-set-blink"
                    disabled={busy || peer.role === 'child' || peer.role === 'server-child'}
                    onClick={() => run(async () => {
                      setOfferCode(await hostCreateOfferCode());
                      goHostStep(2);
                    })}
                  >
                    接続コードを発行
                  </Button>
                </Box>
              </>
            )}
            {hostStep === 2 && (
              <>
                <PeerQrView text={offerCode} label="接続コード" />
                <textarea className="tpeer-code" readOnly value={offerCode} rows={5}
                  aria-label="接続コード（子機へ渡す）" onFocus={(e) => e.target.select()} />
                <Box className="tpeer-btn-row">
                  <Button onClick={() => copyText(offerCode, '接続コード')}>接続コードをコピー</Button>
                </Box>
                <ScreenNote>
                  子機でQRを読み取るか、コピーしてメッセージ等で子機へ送ってください。コードを知る端末だけが接続でき、
                  データは端末間を直接流れます。
                </ScreenNote>
              </>
            )}
            {hostStep === 3 && (
              <>
                {scanning === 'answer' ? (
                  <PeerQrScanner label="応答コード" onCancel={() => setScanning(null)}
                    onResult={(text) => {
                      setScanning(null);
                      setAnswerInput(text);
                      run(async () => {
                        await hostAcceptAnswerCode(text);
                        setAnswerInput('');
                        setOfferCode('');
                        goHostStep(4);
                      });
                    }} />
                ) : (
                  <Box className="tpeer-btn-row">
                    <Button variant="contained" onClick={() => setScanning('answer')}>
                      応答コードをQRで読み取る
                    </Button>
                  </Box>
                )}
                <textarea className="tpeer-code" value={answerInput} rows={5}
                  aria-label="応答コード（子機から受け取る）"
                  placeholder="子機の応答コードをここに貼り付け"
                  onChange={(e) => setAnswerInput(e.target.value)} />
                <ConfirmGuide verb="貼り付け後" action="応答コードで接続" />
              </>
            )}
            {hostStep === 4 && (
              <>
                <ScreenNote>
                  子機の書き込みはこの端末で適用され、全子機へ配信されます。
                  子機を増やす場合は「もう1台追加」から台数分繰り返してください。
                  切断した子機は再ペアリングが必要です。
                </ScreenNote>
                <Box className="tpeer-btn-row">
                  <Button onClick={() => { setOfferCode(''); setAnswerInput(''); goHostStep(1); }}>
                    もう1台追加
                  </Button>
                  {peer.role === 'host' && (
                    <Button color="error" onClick={() => {
                      hostDisconnectAll();
                      setOfferCode('');
                      setAnswerInput('');
                      goHostStep(1);
                    }}>
                      親機を終了
                    </Button>
                  )}
                </Box>
              </>
            )}
          </div>
        </ScreenBody>
        <ScreenActions>
          {hostStep === 1 || hostStep === 4 ? backToSelect : (
            <Button className="tbtn-stage-back" onClick={() => goHostStep(hostStep - 1)}>戻る</Button>
          )}
          <Box sx={{ flex: 1 }} />
          {hostStep === 2 && (
            <Button variant="contained" className="tbtn-set-blink" onClick={() => goHostStep(3)}>
              子機へ渡した
            </Button>
          )}
          {hostStep === 3 && (
            <Button
              variant="contained"
              className={answerInput.trim() ? 'tbtn-set-blink' : undefined}
              disabled={busy || !answerInput.trim()}
              onClick={() => run(async () => {
                await hostAcceptAnswerCode(answerInput);
                setAnswerInput('');
                setOfferCode('');
                goHostStep(4);
              })}
            >
              応答コードで接続
            </Button>
          )}
        </ScreenActions>
      </FullScreen>
    );
  }

  // ---------- WebRTC 子機 ----------
  if (view === 'child') {
    const steps = ['親機の接続コードを貼り付ける', '応答コードを生成して親機へ渡す', '接続完了'];
    const connected = peer.role === 'child';
    return (
      <FullScreen code="C07CC" title={title} trackDirty={false} onClose={props.onClose}>
        <ScreenBody>
          <div className="tpeer-layout">
            {statusTable}
            <PeerSteps steps={steps} current={childStep} />
            {guideLink('child', 'child')}
            {errorAlert}
            {childStep === 1 && (
              <>
                {scanning === 'offer' ? (
                  <PeerQrScanner label="接続コード" onCancel={() => setScanning(null)}
                    onResult={(text) => {
                      setScanning(null);
                      setOfferInput(text);
                      run(async () => {
                        setAnswerCode(await childJoinWithOfferCode(text));
                        goChildStep(2);
                      });
                    }} />
                ) : (
                  <Box className="tpeer-btn-row">
                    <Button variant="contained" onClick={() => setScanning('offer')}>
                      接続コードをQRで読み取る
                    </Button>
                  </Box>
                )}
                <textarea className="tpeer-code" value={offerInput} rows={5}
                  aria-label="接続コード（親機から受け取る）"
                  placeholder="親機の接続コードをここに貼り付け"
                  onChange={(e) => setOfferInput(e.target.value)} />
                <ScreenNote>
                  親機のデータを表示・操作します。この端末自身のデータは上書きされません。
                </ScreenNote>
                <ConfirmGuide verb="貼り付け後" action="応答コードを生成" />
              </>
            )}
            {childStep === 2 && (
              <>
                <PeerQrView text={answerCode} label="応答コード" />
                <textarea className="tpeer-code" readOnly value={answerCode} rows={5}
                  aria-label="応答コード（親機へ渡す）" onFocus={(e) => e.target.select()} />
                <Box className="tpeer-btn-row">
                  <Button onClick={() => copyText(answerCode, '応答コード')}>応答コードをコピー</Button>
                </Box>
                <ScreenNote>
                  親機でQRを読み取るか、コピーしてメッセージ等で親機へ送ってください。親機が応答コードを受け付けると接続されます。
                </ScreenNote>
              </>
            )}
            {childStep === 3 && (
              <>
                <ScreenNote>
                  {connected
                    ? '親機に接続中です。書き込みは親機で適用されます。切断すると自分のデータ表示に戻ります。'
                    : '親機の受け付け待ちです。つながらない場合は、親機スマホのテザリング／同一Wi-Fiにこの端末をつないで、最初からやり直してください。'}
                </ScreenNote>
                <Box className="tpeer-btn-row">
                  {connected ? (
                    <Button color="error" onClick={() => {
                      disconnectChild('切断しました。自分のデータ表示に戻りました');
                      setOfferInput('');
                      setAnswerCode('');
                      goChildStep(1);
                    }}>
                      切断
                    </Button>
                  ) : (
                    <Button onClick={() => {
                      setOfferInput('');
                      setAnswerCode('');
                      goChildStep(1);
                    }}>
                      最初からやり直す
                    </Button>
                  )}
                </Box>
              </>
            )}
          </div>
        </ScreenBody>
        <ScreenActions>
          {childStep === 1 || childStep === 3 ? backToSelect : (
            <Button className="tbtn-stage-back" onClick={() => goChildStep(1)}>戻る</Button>
          )}
          <Box sx={{ flex: 1 }} />
          {childStep === 1 && (
            <Button
              variant="contained"
              className={offerInput.trim() ? 'tbtn-set-blink' : undefined}
              disabled={busy || !offerInput.trim() || peer.role === 'host'}
              onClick={() => run(async () => {
                setAnswerCode(await childJoinWithOfferCode(offerInput));
                goChildStep(2);
              })}
            >
              応答コードを生成
            </Button>
          )}
          {childStep === 2 && (
            <Button variant="contained" className="tbtn-set-blink" onClick={() => goChildStep(3)}>
              親機へ渡した
            </Button>
          )}
        </ScreenActions>
      </FullScreen>
    );
  }

  // ---------- 親機サーバーへ接続 ----------
  if (view === 'server') {
    const connected = peer.role === 'server-child';
    const steps = ['親機サーバーのURLとコードを入力する', '接続完了'];
    return (
      <FullScreen code="C07CC" title={title} trackDirty={false} onClose={props.onClose}>
        <ScreenBody>
          <div className="tpeer-layout">
            {statusTable}
            <PeerSteps steps={steps} current={connected ? 2 : 1} />
            {guideLink('server', 'server')}
            {errorAlert}
            {!connected && (
              <>
                <table className="ttable tpeer-status">
                  <tbody>
                    <tr>
                      <th>URL</th>
                      <td>
                        <input className="tpeer-input" value={serverUrl}
                          aria-label="親機サーバーURL"
                          onChange={(e) => setServerUrl(e.target.value)} />
                      </td>
                    </tr>
                    <tr>
                      <th>コード</th>
                      <td>
                        <input className="tpeer-input" value={serverCode} inputMode="numeric"
                          aria-label="ペアリングコード" placeholder="親機画面に表示される6桁"
                          onChange={(e) => setServerCode(e.target.value)} />
                      </td>
                    </tr>
                  </tbody>
                </table>
                <Box className="tpeer-btn-row">
                  <Button className={props.isGuest ? 'tguest-hidden' : undefined} aria-hidden={props.isGuest || undefined} disabled={props.isGuest} onClick={downloadServerFile}>server.mjs をダウンロード</Button>
                </Box>
                <ScreenNote>
                  親機PCに Node.js（18以上）を入れ、ダウンロードした server.mjs を
                  置いたフォルダで「node server.mjs」を実行してください。
                  サーバーのデータが正になります。httpsのページからはhttpのLANサーバーへ
                  直接つなげないため、子機は親機URL（http://親機IP:8787/）から開いてください。
                  起動方法は「設定方法」を参照してください。
                </ScreenNote>
                <ConfirmGuide action="接続" />
              </>
            )}
            {connected && (
              <>
                <ScreenNote>
                  書き込みはサーバーで適用されます。既存データの移行は下のボタンで行ってください。
                  切断すると自分のデータ表示に戻ります。
                </ScreenNote>
                <Box className="tpeer-btn-row">
                  <Button className={props.isGuest ? 'tguest-hidden' : undefined} aria-hidden={props.isGuest || undefined} disabled={busy || props.isGuest} onClick={() => run(serverUploadLocalDb)}>
                    この端末のデータをサーバーへ送る
                  </Button>
                  <Button className={props.isGuest ? 'tguest-hidden' : undefined} aria-hidden={props.isGuest || undefined} disabled={busy || props.isGuest} onClick={() => run(async () => {
                    const snap = getRemoteDbSnapshot();
                    if (!snap) throw new Error('サーバーのデータがありません');
                    importDbToLocal(snap);
                    props.onNotice('サーバーのデータをこの端末に取り込みました');
                  })}>
                    サーバーのデータをこの端末へ取り込む
                  </Button>
                  <Button color="error"
                    onClick={() => serverDisconnect('切断しました。自分のデータ表示に戻りました')}>
                    切断
                  </Button>
                </Box>
              </>
            )}
          </div>
        </ScreenBody>
        <ScreenActions>
          {backToSelect}
          <Box sx={{ flex: 1 }} />
          {!connected && (
            <Button
              variant="contained"
              className={serverUrl.trim() && serverCode.trim() ? 'tbtn-set-blink' : undefined}
              disabled={busy || !serverUrl.trim() || !serverCode.trim() || peer.role === 'host' || peer.role === 'child'}
              onClick={() => run(async () => serverConnect(serverUrl.trim(), serverCode))}
            >
              接続
            </Button>
          )}
        </ScreenActions>
      </FullScreen>
    );
  }

  // ---------- 設定方法（話題別） ----------
  const guideRows: Record<GuideTopic, [string, string][]> = {
    host: [
      ['相手との関係', '親機専用の相手を子機にはできない。相手のデータを使う場合は相手を親機、この端末を子機にする'],
      ['1', '「WebRTC 親機」を選び、接続コードを発行する（子機1台につき1つ）'],
      ['2', '接続コードのQRを子機で読み取る（またはコピーしてメッセージ等で送る）'],
      ['3', '子機の応答コードQRを読み取る（または貼り付けて「応答コードで接続」）'],
      ['4', '子機を増やす場合は「もう1台追加」から台数分繰り返す'],
      ['正のデータ', 'この端末のデータ。子機の書き込みはこの端末で適用され全子機へ配信される'],
    ],
    child: [
      ['親機について', '親機のデータをこの端末で使える。書き込みは親機経由で反映される。親機専用の相手を子機にすることはできない'],
      ['1', '「WebRTC 子機」を選び、親機の接続コードQRを読み取る（または貼り付ける）'],
      ['2', '応答コードを生成し、QRを親機で読み取ってもらう（またはコピーして送る）'],
      ['3', '親機が受け付けると接続完了し、初期選択へ移る。親機のモードを選んで使う'],
      ['自分のデータ', '上書きされない。切断すると自分のデータ表示に戻る'],
      ['切断時', '再ペアリングが必要（接続コードの発行からやり直し）'],
    ],
    server: [
      ['1', '親機PCにNode.js（18以上）を入れ、この画面の「server.mjs をダウンロード」で取得して置く'],
      ['2', '下のコマンドで起動すると、ペアリングコードと子機用URLが表示される'],
      ['3', '子機は同じWi-Fi／テザリング／Tailscale経由でそのURL（http://親機IP:8787/）を開く'],
      ['4', '「親機サーバーへ接続」でURLと6桁コードを入れて接続する。接続完了で初期選択へ移る'],
      ['正のデータ', 'サーバーの tims-db.json。移行は接続後の送る／取り込むボタンで'],
      ['注意', 'httpsページからはhttpのLANサーバーへ直接つなげない。子機は必ず親機URLから開く'],
    ],
    notes: [
      ['推奨構成', '文化祭では親機スマホ／PCのテザリングに子機をつなぐ構成が確実'],
      ['確実な回線', '同一Wi-Fi／テザリング／Tailscale内'],
      ['モバイル同士', '公開STUNで直接接続を試みるが、対称NAT等で直接経路が無い場合はつながらない'],
      ['安全性', 'コードを知る端末だけが接続でき、データは端末間（または親機サーバー）を直接流れる'],
      ['公開禁止', '親機サーバーをインターネットへ直接公開しない（コードを知る端末は読み書きできる）'],
    ],
  };
  if (guideTopic === null) {
    return (
      <FullScreen code="C07CC" title={title} trackDirty={false} onClose={props.onClose}>
        <ScreenBody>
          <div className="tpeer-layout">
            {statusTable}
            <Box className="tsetup-unit">
              <Grid container spacing={1}>
                {GUIDE_TOPICS.map((t) => {
                  const selected = pendingGuide === t.id;
                  return (
                    <Grid key={t.id} size={{ xs: 12, sm: 6 }}>
                      <Button
                        className={selected ? 'tchoice-btn tpeer-choice tbtn-immediate tbtn-selected' : 'tchoice-btn tpeer-choice tbtn-immediate'}
                        aria-pressed={selected}
                        onClick={() => setPendingGuide(selected ? null : t.id)}
                      >
                        <span>{t.label}</span>
                        <span className="tpeer-choice-desc">{t.desc}</span>
                      </Button>
                    </Grid>
                  );
                })}
              </Grid>
              <ScreenNote>読みたい話題を選んでください。</ScreenNote>
              <ConfirmGuide verb="選択後" action="次へ" />
            </Box>
          </div>
        </ScreenBody>
        <ScreenActions>
          {backToSelect}
          <Box sx={{ flex: 1 }} />
          <Button
            className={pendingGuide ? 'tbtn-set-blink' : undefined}
            disabled={!pendingGuide}
            onClick={() => { setGuideTopic(pendingGuide); triggerScanTransition(); }}
          >
            次へ
          </Button>
        </ScreenActions>
      </FullScreen>
    );
  }
  const topicLabel = GUIDE_TOPICS.find((t) => t.id === guideTopic)?.label ?? '';
  return (
    <FullScreen code="C07CC" title={title} trackDirty={false} onClose={props.onClose}>
      <ScreenBody>
        <div className="tpeer-layout">
          <Typography className="tpeer-head">{topicLabel}</Typography>
          <table className="ttable tpeer-guide">
            <tbody>
              {guideRows[guideTopic].map(([k, v]) => (
                <tr key={k}><th>{k}</th><td>{v}</td></tr>
              ))}
            </tbody>
          </table>
          {guideTopic === 'server' && (
            <>
              <Box className="tpeer-btn-row">
                <Button variant="contained" onClick={downloadServerFile}>
                  server.mjs をダウンロード
                </Button>
              </Box>
              <ScreenNote>
                親機PCに Node.js（18以上）を入れ、ダウンロードした server.mjs を
                置いたフォルダで下のコマンドを実行してください。
                ペアリングコードと子機用URLが表示されます。
              </ScreenNote>
              <Box className="tpeer-field-row">
                <input className="tpeer-input" readOnly value="node server.mjs"
                  aria-label="親機サーバー起動コマンド" onFocus={(e) => e.target.select()} />
                <Button onClick={() => copyText('node server.mjs', '起動コマンド')}>起動コマンドをコピー</Button>
              </Box>
            </>
          )}
        </div>
      </ScreenBody>
      <ScreenActions>
        <Button className="tbtn-stage-back" onClick={() => {
          // 役割画面から来た場合は元の役割画面・段階へ直接戻る
          if (guideReturn) { const back = guideReturn; setGuideReturn(null); setGuideTopic(null); goView(back); }
          else { setGuideTopic(null); triggerScanTransition(); }
        }}>
          戻る
        </Button>
      </ScreenActions>
    </FullScreen>
  );
}

// ---------------- 本体 ----------------

type SetupStep = 'mode' | 'user' | 'event' | null;
type TabId = 'menu' | 'register' | 'items' | 'discounts' | 'cash' | 'history' | 'summary';

export default function App() {
  useStoreTick();
  // シェル高さはvisualViewport実測に固定する。100dvhだけだとAndroidの
  // スタンドアロンPWAでナビバー分まで含み、下部黒帯が画面下にはみ出す。
  // 注記・警告の有無で全体高さが変わらないよう、本文域だけが縮む構造にする。
  useEffect(() => {
    const vv = window.visualViewport;
    const apply = () => {
      const h = vv ? vv.height : window.innerHeight;
      document.documentElement.style.setProperty('--app-height', `${h}px`);
    };
    apply();
    vv?.addEventListener('resize', apply);
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
    return () => {
      vv?.removeEventListener('resize', apply);
      window.removeEventListener('resize', apply);
      window.removeEventListener('orientationchange', apply);
    };
  }, []);
  const [soundOn, setSoundOn] = useState(() => {
    try {
      const saved = localStorage.getItem(SOUND_KEY);
      if (saved !== null) return saved === '1';
    } catch { /* ignore */ }
    return true;
  });
  const [brightnessIdx, setBrightnessIdx] = useState(() => {
    try {
      const v = Number(localStorage.getItem(BRIGHTNESS_KEY));
      if (v >= 0 && v < BRIGHTNESS_LEVELS.length) return v;
    } catch { /* ignore */ }
    return 0;
  });
  const [selection, setSelectionState] = useState<Selection>(loadSelection);
  const [setupStep, setSetupStep] = useState<SetupStep>(null);
  // メニュー画面から選択画面へ入った場合、「戻る」でメニューへ戻る
  const [setupFromMenu, setSetupFromMenu] = useState(false);
  // メニューの「イベント選択」から入った場合はイベント確定でメニューへ戻る
  const [setupEventOnly, setSetupEventOnly] = useState(false);
  // 選択画面はタップで選択状態（淡黄色）になり、下部帯の「次へ」で確定する（exe挙動）
  const [pendingMode, setPendingMode] = useState<ModeId | null>(null);
  const [pendingUser, setPendingUser] = useState<string | null>(null);
  const [pendingEvent, setPendingEvent] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>('menu');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState('');
  const [wakeLock, setWakeLock] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  // 会計確認画面（レジ「次へ」→確認→金種入力→お釣り）
  const [confirmOpen, setConfirmOpen] = useState(false);
  // 適用中の値引き（会計確認で登録値引きを選んで任意額入力。複数可）
  const [appliedDiscounts, setAppliedDiscounts] = useState<SaleDiscount[]>([]);
  const [discountSelectOpen, setDiscountSelectOpen] = useState(false);
  const [discountEditDef, setDiscountEditDef] = useState<Item | null>(null);
  const [discountDefScreen, setDiscountDefScreen] = useState<Item | 'new' | null>(null);
  // 数量設定画面の対象（レジ／会計確認のどちらからでも開く）
  const [qtyTargetId, setQtyTargetId] = useState<string | null>(null);
  // バリエーション選択画面の対象グループ名（レジ画面から開く）
  const [variationGroup, setVariationGroup] = useState<string | null>(null);
  // 会計確定後のお釣り表示画面（確定時点のスナップショット）
  const [changeResult, setChangeResult] = useState<ChangeResult | null>(null);
  const [reserveOpen, setReserveOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  // 集計・集計・精算画面からの配分支払い（本人へ出金／他モードへ受け渡し）
  const [settlementPay, setSettlementPay] = useState<{
    user: string;
    counts: Counts;
    method: 'withdraw' | 'transfer';
  } | null>(null);
  const [itemScreen, setItemScreen] = useState<Item | 'new' | 'new-set' | null>(null);
  const [eventScreenOpen, setEventScreenOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<LedgerEntry | null>(null);
  const [userManageOpen, setUserManageOpen] = useState(false);
  // ユーザー管理の戻り先は開いた画面で決める（下地の状態に暗黙依存しない）
  const [userManageOrigin, setUserManageOrigin] =
    useState<UserManageOrigin>('menu');
  const [userNameScreen, setUserNameScreen] = useState<{
    target: UserInfo | null;
    selectAfter: boolean;
  } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [showArchivedDiscounts, setShowArchivedDiscounts] = useState(false);
  const [modeAddOpen, setModeAddOpen] = useState(false);
  // 端末連携の入口（初期選択／メニュー）。nullで閉じている。
  // 初期選択から開いた場合は親機モードを選べない。
  const [peerOrigin, setPeerOrigin] = useState<PeerOrigin | null>(null);
  const [peerInitialView, setPeerInitialView] = useState<PeerView | undefined>(undefined);
  const peerOpen = peerOrigin !== null;
  const [, setPeerTick] = useState(0);
  useEffect(() => subscribePeer(() => setPeerTick((t) => t + 1)), []);
  const peerState = getPeerState();
  // 予期せぬ切断の告知が出たらエラー音（3回）を1回鳴らす
  const lastDisconnectSeq = useRef(0);
  useEffect(() => {
    if (peerState.disconnectSeq > lastDisconnectSeq.current) {
      lastDisconnectSeq.current = peerState.disconnectSeq;
      requestErrorBeep();
    }
  }, [peerState.disconnectSeq]);
  // 子機（WebRTC／サーバーとも）の接続が完了したら初期選択へ遷移する
  // （親機・サーバーのモード一覧から選び直す。選択済みでも同様）。
  // 接続完了表示を一瞬見せるため遷移待ち240msを置き、走査は
  // ScanTransition（画面キー変化）で出す。接続中画面を開き直しただけ
  // （役割が変わらない）では遷移しない。サーバー自動再接続（役割不変）も
  // 遷移しないが、切断画面の「再接続」でつなぎ直した場合は遷移する。
  const prevPeerRole = useRef(peerState.role);
  useEffect(() => {
    const prev = prevPeerRole.current;
    prevPeerRole.current = peerState.role;
    const wasChild = prev === 'child' || prev === 'server-child';
    const isChild = peerState.role === 'child' || peerState.role === 'server-child';
    if (wasChild || !isChild) return;
    const id = setTimeout(() => {
      const r = getPeerState().role;
      if (r !== 'child' && r !== 'server-child') return;
      setPeerOrigin(null);
      setPeerInitialView(undefined);
      setCheckoutOpen(false);
      setConfirmOpen(false);
      setQtyTargetId(null);
      setChangeResult(null);
      setReserveOpen(false);
      setWithdrawOpen(false);
      setAdjustOpen(false);
      setTransferOpen(false);
      setSettlementPay(null);
      setItemScreen(null);
      setEventScreenOpen(false);
      setCancelTarget(null);
      setUserManageOpen(false);
      setUserNameScreen(null);
      setModeAddOpen(false);
      setCart({});
        setAppliedDiscounts([]);
      setSetupFromMenu(false);
      setSetupEventOnly(false);
      setSetupStep('mode');
      setNotice('接続しました。モードを選んでください');
    }, 240);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peerState.role]);

  useWakeLock(wakeLock);

  // 結果表示は画面内の帯で伝える（浮遊要素は使わない）。数秒で自動消去
  useEffect(() => {
    if (notice === '') return;
    const id = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(id);
  }, [notice]);

  const { mode } = selection;
  const now = useClock();

  const cycleBrightness = () => {
    const next = (brightnessIdx + 1) % BRIGHTNESS_LEVELS.length;
    setBrightnessIdx(next);
    try { localStorage.setItem(BRIGHTNESS_KEY, String(next)); } catch { /* ignore */ }
  };
  // exe挙動: 遷移ボタン自体は点滅せず即遷移。点滅するのは選択時の「次へ/設定」のみ
  const blinkThen = (fn: () => void) => { fn(); };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    try { localStorage.setItem(SOUND_KEY, next ? '1' : '0'); } catch { /* ignore */ }
    if (next) beep();
  };

  // ボタン押下で TIMS 風ビープ（タッチパネルの操作音）
  useEffect(() => {
    if (!soundOn) return;
    const pressSound = (target: EventTarget | null) => {
      const btn = (target as HTMLElement | null)?.closest('button, [role="button"]');
      if (!btn) return;
      // 無効ボタン押下はエラー音（3回）、通常はタッチ音
      if (btn.getAttribute('aria-disabled') === 'true') errorBeep();
      else beep();
    };
    const onDown = (e: PointerEvent) => pressSound(e.target);
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
      pressSound(e.target);
    };
    const onErrorBeep = () => errorBeep();
    window.addEventListener('tims-error-beep', onErrorBeep);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('tims-error-beep', onErrorBeep);
    };
  }, [soundOn]);

  // 短いタップでも凹みが最低160ms見えるように（操作は遅らせない）
  useEffect(() => installPressHold(), []);

  const setSelection = (next: Selection) => {
    setSelectionState(next);
    try {
      localStorage.setItem(SELECTION_KEY, JSON.stringify(next));
    } catch { /* ignore */ }
  };

  const { user, eventId } = selection;
  // 全モードを購読しておく（モード選択画面のユーザー表示と初期化のため）
  const modesList = getModes();
  const modeIds = modesList.map((m) => m.id);
  const usersByMode: Record<ModeId, ReturnType<typeof getUsers>> =
    Object.fromEntries(modeIds.map((m) => [m, getUsers(m)]));
  // 子機接続で親機DBに切り替わると、保存済み選択のモードIDが親機側に
  // 存在しないことがある（端末ごとにモードIDが違う）。そのまま描画すると
  // usersByMode[mode] が undefined で例外→真っ黒になるため、存在しない
  // モードは未選択として初期選択へ戻す。
  const modeValid = mode !== null && modesList.some((m) => m.id === mode);
  const usersState = modeValid && mode
    ? usersByMode[mode] ?? { users: [], loaded: true }
    : { users: [], loaded: false };
  const savedUserNames = usersState.users.map((u) => u.name);
  const isYakiri = mode !== null && usesSharedCatalog(mode);
  // 受け渡し・未受け渡し残高の対象は自モード以外の全モード。
  // 共有カタログペアの相手支部を先頭に置き、従来のデフォルトを保つ
  const otherModes: ModeId[] = mode
    ? modeIds.filter((m) => m !== mode).sort(
        (a, b) =>
          Number(usesSharedCatalog(mode) && usesSharedCatalog(b)) -
          Number(usesSharedCatalog(mode) && usesSharedCatalog(a)),
      )
    : [];
  // ユーザー名の重複判定は全モード∪で行う
  // （台帳・共有カタログは名前文字列参照のため、モードを跨いだ同名は混線する）
  const allSavedNames = unionNames(
    ...modeIds.map((m) => usersByMode[m].users.map((u) => u.name)),
    mode ? getArchivedUsers(mode).map((u) => u.name) : [],
    [GUEST_NAME],
  );
  const eventsState = mode ? getEvents(mode) : { events: [], loaded: false };
  const currentEvent = eventsState.events.find((e) => e.id === eventId) ?? null;
  const eventData = eventId
    ? getEventData(eventId, mode ?? undefined)
    : { items: [], discounts: [], paymentRestrictions: [], entries: [], loaded: false };
  // 他モードのイベント別配分（未受け渡し残高の可視化用）
  const otherModeAggregates = otherModes.map((m) => {
    const savedNames = usersByMode[m].users.map((u) => u.name);
    const aggregates = getEvents(m).events
      .filter((e) => !e.archived)
      .map((ev) => {
        const data = getEventData(ev.id, m);
        const names = collectUserNames(savedNames, data.items, data.entries);
        return { event: ev, agg: aggregate(data.entries, names) };
      });
    return { mode: m, aggregates, latest: aggregates[0] ?? null };
  });
  // 集計・精算・各種選択肢は「保存済みユーザー ∪ 台帳/商品に現れる名前」で行い、
  // 改名伝播漏れや旧名エントリがあっても金額が消えないようにする
  const users = collectUserNames(savedUserNames, eventData.items, eventData.entries);
  // アーカイブ済みユーザー（全モードから除外。集計・精算の金額表示には残すが、
  // 受取人・対象などの選択肢には出さない）とゲスト判定
  const archivedUsers = mode ? getArchivedUsers(mode) : [];
  const archivedNames = archivedUsers.map((u) => u.name);
  const isGuest = user === GUEST_NAME;
  // 親機がゲストなら子機はゲストのみ（接続完了→初期選択でもユーザー固定）
  const guestOnlyChild = peerState.role === 'child' && peerState.hostGuest;
  // 親機として連携する際、自分のゲスト状態を子機へ伝える
  useEffect(() => { setHostGuest(isGuest); }, [isGuest]);
  useEffect(() => {
    if (guestOnlyChild && user !== GUEST_NAME) {
      setSelection({ mode, user: GUEST_NAME, eventId });
      setPendingUser(GUEST_NAME);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestOnlyChild, user, mode, eventId]);
  const selectableNames = (names: string[]) =>
    names.filter((n) => n !== GUEST_NAME && !archivedNames.includes(n));
  const dialogUsers = selectableNames(
    user && !users.includes(user) ? [...users, user] : users,
  );
  // 商品の受取人は、共有カタログ側では両支部∪（委託販売の共有ユーザー含む）、
  // maku では自モードのユーザーから選べる
  const recipientUsers = isYakiri
    ? unionNames(
        (usersByMode.yakiri?.users ?? []).map((u) => u.name),
        (usersByMode['yakiri-kansai']?.users ?? []).map((u) => u.name),
        dialogUsers,
      )
    : dialogUsers;
  // 受け渡しの対象ユーザーは全モード∪から選べる
  const transferUsers = selectableNames(unionNames(allSavedNames, dialogUsers));
  const transferCounterparts = otherModeAggregates.map(({ mode: m, aggregates }) => ({
    mode: m,
    events: aggregates.map((a) => a.event),
  }));

  // 他端末で自分が改名されていたら、保存済み選択を新名へ追随させる
  useEffect(() => {
    if (!mode || !user || !usersState.loaded) return;
    if (user === GUEST_NAME) return;
    if (archivedNames.includes(user)) {
      // 他端末で自分がアーカイブされたら未選択に戻して選び直す
      setSelection({ mode, user: null, eventId });
      setSetupFromMenu(true);
      setSetupStep('user');
      setNotice('アーカイブされたため、ユーザーを選び直してください');
      return;
    }
    if (savedUserNames.includes(user)) return;
    const renamed = usersState.users.find((u) => (u.previousNames ?? []).includes(user));
    if (renamed) {
      setSelection({ mode, user: renamed.name, eventId });
      setNotice(`ユーザー名が「${renamed.name}」に変更されました`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, user, eventId, usersState.loaded, JSON.stringify(usersState.users), archivedNames.join(',')]);
  const agg = useMemo(
    () => aggregate(eventData.entries, users),
    // eventData は毎レンダー新しい参照になるため entries の中身で判定する
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(eventData.entries), users.join(',')],
  );

  // 一覧ページング（exe前画面/次画面。スクロールさせず縦幅で1ページ行数を決める）
  const setupModePager = usePager(modesList.length + 2, // モード＋「＋ モード追加」＋「端末連携」
    // モードボタン高(.tmode-btn: exe S00AB 170x250比率)+格子間隔8
    (w) => (w < 600
      ? Math.min(108, Math.max(84, window.innerHeight * 0.15)) + 8
      : Math.min(260, Math.max(180, window.innerHeight * 0.36)) + 8),
    { columns: (w) => (w < 600 ? 1 : 3), reservedHeight: 56 }); // 格子直下の注記+確定案内分
  const setupUserPager = usePager(usersState.users.length + 2, // ユーザー＋ゲスト＋ユーザー追加
    (w) => (w < 600 ? 64 : w >= 900 ? 124 : 112), { columns: (w) => (w < 600 ? 1 : 3), reservedHeight: 56 }); // レジ商品ボタン同様: スマホ1列56px/タブレット104px/PC116px+格子間隔8、注記+確定案内分
  const setupEventPager = usePager(
    eventsState.events.filter((e) => !e.archived).length,
    (w) => (w >= 900 ? 96 : 68),
    { columns: (w) => (w < 600 ? 1 : w < 900 ? 2 : 3), reservedHeight: 56 }, // 格子直下の注記+確定案内分
  );
  // スマホ幅は1列縦並び（名前左・価格右の1行ボタン56px）、
  // タブレットは3列格子、PCはauto-fill格子。行高はCSSのボタン高に合わせる
  const registerPager = usePager(
    registerEntries(eventData.items.filter((i) => !i.archived)).length,
    () => (window.innerWidth < 600 ? 56 : window.innerWidth >= 900 ? 116 : 104),
    {
      gap: 8,
      columns: (w) => (window.innerWidth < 600
        ? 1
        : window.innerWidth < 900
          ? 3
          : Math.max(1, Math.floor((w + 8) / 238))),
    },
  );
  const itemsPager = usePager(
    eventData.items.filter((i) => showArchived || !i.archived).length,
    64, // 実測域は見出し行の下なので予約なし
  );
  const discountsPager = usePager(
    eventData.discounts.filter((i) => showArchivedDiscounts || !i.archived).length,
    64,
  );
  const historyPager = usePager(eventData.entries.length, 64); // 実測域は見出し行の下
  const cashPager = usePager(users.length, 64, { reservedHeight: 26 });
  // 集計はセクション単位ページング（高さ測定用にダミーcountで使う）
  const summaryPagerRaw = usePager(9999, 1);

  const effectiveStep: SetupStep =
    setupStep ??
    (!modeValid ? 'mode' : !eventId || (eventsState.loaded && !currentEvent) ? 'event' : !user ? 'user' : null);

  // 選択画面に入ったら保存済み選択を初期選択状態にする
  useEffect(() => {
    if (effectiveStep === 'mode') setPendingMode(modeValid ? mode : null);
    if (effectiveStep === 'user') setPendingUser(user);
    if (effectiveStep === 'event') setPendingEvent(eventId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveStep]);
  // 子機接続で親機DBに切り替わり、選択中（仮選択）のモードが一覧に
  // 無くなったら仮選択を外す（存在しないモードで「次へ」を押せないように）
  const modeIdsKey = modeIds.join(',');
  useEffect(() => {
    if (effectiveStep === 'mode' && pendingMode && !modeIds.includes(pendingMode)) {
      setPendingMode(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveStep, pendingMode, modeIdsKey]);

  const cartLines: SaleLine[] = Object.entries(cart)
    .map(([itemId, qty]) => {
      const item = eventData.items.find((i) => i.id === itemId);
      if (!item || qty <= 0) return null;
      return buildSaleLine(item, qty, eventData.items);
    })
    .filter((l): l is SaleLine => l !== null);
  const cartTotal = cartLines.reduce((s, l) => s + l.price * l.qty, 0);
  const cartCount = cartLines.reduce((s, l) => s + l.qty, 0);
  // 値引きの実差引額（適用対象の残額まで。超過分は釣銭なしで切り捨て）
  const discountAppliedAmounts = appliedDiscountAmounts(cartLines, appliedDiscounts);
  const discountAppliedTotal = discountAppliedAmounts.reduce((s, v) => s + v, 0);
  const discountInputTotal = appliedDiscounts.reduce((s, d) => s + d.amount, 0);
  // 台帳へ記録する値引きスナップショット（実差引額を確定させたもの）
  const discountSnapshot: SaleDiscount[] = appliedDiscounts.map((d, i) => ({
    ...d, applied: discountAppliedAmounts[i] ?? 0,
  }));
  const payableTotal = Math.max(0, cartTotal - discountAppliedTotal);

  const setCartQty = (itemId: string, qty: number) => {
    const next = { ...cart };
    if (qty <= 0) delete next[itemId];
    else next[itemId] = qty;
    setCart(next);
  };
  // 数量設定画面（レジ／会計確認の両方から開く。開いている間だけ生成する）
  const qtyItem = qtyTargetId
    ? eventData.items.find((i) => i.id === qtyTargetId) ?? null
    : null;
  const qtyScreenNode = qtyItem ? (
    <QuantityScreen
      key={qtyItem.id}
      item={qtyItem}
      initialQty={cart[qtyItem.id] ?? 1}
      maxQty={maxCartQty(qtyItem, cart, eventData.items, agg)}
      onClose={() => setQtyTargetId(null)}
      onSet={(qty) => {
        setCartQty(qtyItem.id, qty);
        setQtyTargetId(null);
      }}
    />
  ) : null;

  const addUser = async (name: string, modes: ModeId[], selectAfter: boolean) => {
    if (!mode) return;
    await saveUserWithModes({
      mode, target: null, name, modes, actor: user ?? name,
    });
    setNotice(`ユーザー「${name}」を追加しました`);
    if (selectAfter && modes.includes(mode)) {
      setPendingUser(name);
      setSetupStep('user');
    }
  };

  // 戻り値: 自分を現在モードから除外したか（呼び出し側は管理画面も閉じて
  // ユーザー選択へ戻す）
  const editUser = async (
    target: UserInfo,
    newName: string,
    modes: ModeId[],
  ): Promise<boolean> => {
    if (!mode) return false;
    const actor = user === target.name ? newName : user ?? newName;
    await saveUserWithModes({ mode, target, name: newName, modes, actor });
    const resolved = resolveUserEditSelection({
      targetName: target.name,
      newName,
      staysInMode: modes.includes(mode),
      currentUser: user,
      pendingUser,
    });
    setPendingUser(resolved.pendingUser);
    if (resolved.currentUser !== user) {
      setSelection({ mode, user: resolved.currentUser, eventId });
    }
    if (resolved.selfExcluded) {
      // 現在モードから自分を除外: ユーザー未選択に戻して選択画面へ
      setSetupFromMenu(true);
      setSetupStep('user');
      setNotice('現在のモードから除外したため、ユーザーを選び直してください');
      return true;
    }
    setNotice(`ユーザー「${newName}」を保存しました`);
    return false;
  };

  const openUserManage = (origin: UserManageOrigin) => {
    setUserManageOrigin(origin);
    setUserManageOpen(true);
  };
  // ユーザーのアーカイブ／復帰。自分をアーカイブしたら未選択に戻して
  // ユーザー選択へ（自分除外と同様）。復帰はアーカイブ前の所属を復元する。
  const archiveUserAction = async (target: UserInfo, archivedFlag: boolean) => {
    if (!mode) return;
    await archiveUser({
      mode, target, archived: archivedFlag, actor: user ?? target.name,
    });
    if (!archivedFlag) {
      setNotice(`ユーザー「${target.name}」を復帰しました（アーカイブ前の所属モードに戻りました）`);
      return;
    }
    if (pendingUser === target.name) setPendingUser(null);
    if (user === target.name) {
      setSelection({ mode, user: null, eventId });
      setUserManageOpen(false);
      setUserNameScreen(null);
      setSetupFromMenu(true);
      setSetupStep('user');
      setNotice('自分をアーカイブしたため、ユーザーを選び直してください');
      return;
    }
    setNotice(`ユーザー「${target.name}」をアーカイブしました`);
  };
  // 戻る・ブラウザ戻るのどちらでも、開いた画面（メニュー／ユーザー選択）へ戻す。
  // 編集中に自分を除外して未選択になった場合だけユーザー選択へ戻す
  const closeUserManage = () => {
    setUserManageOpen(false);
    const target = resolveUserManageClose(userManageOrigin, user !== null);
    if (target.tab) setTab(target.tab);
    setSetupStep(target.setupStep);
    if (target.tab === 'menu') {
      setSetupFromMenu(false);
      setSetupEventOnly(false);
    }
  };

  const createEvent = (name: string, date: string, copyFromId: string | null) => {
    if (!mode) return;
    const creator = user ?? pendingUser ?? '初期選択';
    const ev: EventInfo = {
      id: newId(), name, date, createdAt: Date.now(), createdBy: creator,
    };
    writeEvent(mode, ev);
    if (copyFromId && !usesSharedCatalog(mode)) {
      const sourceItems = getItemsOf(copyFromId, mode);
      // アーカイブ済みの構成品も、コピー対象セットから参照されていれば一緒にコピーする
      const referencedIds = new Set(
        sourceItems.filter((i) => !i.archived && isSetItem(i))
          .flatMap((i) => (i.components ?? []).map((c) => c.itemId)),
      );
      const copied = sourceItems.filter(
        (i) => !i.archived || referencedIds.has(i.id),
      );
      const idMap = new Map(copied.map((i) => [i.id, newId()]));
      for (const item of copied) {
        writeItem(ev.id, {
          ...item,
          id: idMap.get(item.id)!,
          ...(isSetItem(item)
            ? {
                components: (item.components ?? [])
                  .filter((c) => idMap.has(c.itemId))
                  .map((c) => ({ itemId: idMap.get(c.itemId)!, qty: c.qty })),
              }
            : {}),
          updatedAt: Date.now(), updatedBy: creator,
        }, mode);
      }
      // 値引き登録もコピーし、適用対象IDを新しい頒布物IDへ付け替える
      for (const def of getEventData(copyFromId, mode).discounts) {
        if (def.archived) continue;
        const targetIds = (def.discountItemIds ?? [])
          .filter((id) => idMap.has(id))
          .map((id) => idMap.get(id)!);
        writeItem(ev.id, {
          ...def,
          id: newId(),
          ...(targetIds.length > 0 ? { discountItemIds: targetIds } : { discountItemIds: undefined }),
          updatedAt: Date.now(), updatedBy: creator,
        }, mode);
      }
    }
    setPendingEvent(ev.id);
    setEventScreenOpen(false);
    setSetupStep('event');
    setNotice(`イベント「${name}」を作成しました`);
  };

  const downloadCsv = () => {
    const csv = ledgerToJournalCsv(eventData.entries, { modeLabel: mode ? modeLabel(mode) : '', eventName: currentEvent?.name ?? '' });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `journal-${currentEvent?.name ?? 'event'}-${currentEvent?.date ?? ''}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const settlement = useMemo(() => {
    const targets: Record<string, number> = {};
    for (const u of users) targets[u] = agg.users[u]?.allocation ?? 0;
    return settleAllocation(targets, agg.drawer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(agg.drawer), JSON.stringify(agg.users), users.join(',')]);

  const progress = settlementProgress(agg);
  // エラー風表示（exe案内データ未設定エラー様式: 赤帯・白文字）
  const noItems = eventData.loaded && eventData.items.filter((i) => !i.archived).length === 0;
  const lowCash = isLowCash(agg, eventData.loaded, progress.complete);
  const lowCashPrevRef = useRef<boolean | null>(null);
  useEffect(() => {
    // レジ金不足に「なった」時点でエラー音（初期表示では鳴らさない）
    if (lowCashPrevRef.current === false && lowCash) requestErrorBeep();
    lowCashPrevRef.current = lowCash;
  }, [lowCash]);

  // ゲスト制限ガード: ボタンを消すだけでなく、直接遷移・状態残留でも
  // 不可機能（商品/レジ金/ユーザー管理/イベント作成/取消/入出金等）に入れない。
  // 可能: レジ打ち・履歴閲覧・端末連携・イベント選択・集計閲覧。
  useEffect(() => {
    if (!isGuest) return;
    if (tab === 'items' || tab === 'discounts' || tab === 'cash') setTab('menu');
    setReserveOpen(false); setWithdrawOpen(false); setAdjustOpen(false);
    setTransferOpen(false); setSettlementPay(null); setItemScreen(null); setDiscountDefScreen(null);
    setEventScreenOpen(false); setCancelTarget(null);
    setUserManageOpen(false); setUserNameScreen(null);
    setModeAddOpen(false);
  }, [isGuest, tab]);

  // ---------- セットアップ画面 ----------
  const renderSetup = () => (
    <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', width: '100%', px: { xs: 1, md: 2 }, py: 1 }}>
      {effectiveStep === 'mode' && (
        <>
        <Box ref={setupModePager.ref} className="tsetup-pager" sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <Box className="tsetup-unit">
          <Grid container spacing={1}>
            {modesList.slice(setupModePager.start, setupModePager.end).map((def) => {
              const m = def.id;
              const selected = m === pendingMode;
              return (
                <Grid key={m} size={{ xs: 12, sm: 4 }}>
                  <Button
                    className={selected ? 'tchoice-btn tmode-btn tbtn-immediate tbtn-selected' : 'tchoice-btn tmode-btn tbtn-immediate'}
                    aria-pressed={selected}
                    onClick={() => setPendingMode(selected ? null : m)}
                  >
                    {def.label}
                  </Button>
                </Grid>
              );
            })}
            {setupModePager.end > modesList.length && (
              <Grid size={{ xs: 12, sm: 4 }}>
                <Button
                  className={`${modesList.length === 0 && !isGuest
                    ? 'tchoice-btn tmode-btn tbtn-set-blink'
                    : 'tchoice-btn tmode-btn'}${isGuest ? ' tguest-hidden' : ''}`}
                  aria-hidden={isGuest || undefined}
                  disabled={isGuest || (peerState.role === 'child' && peerState.hostEdition === 'comiket')}
                  onClick={() => setModeAddOpen(true)}
                >
                  ＋ モード追加
                </Button>
              </Grid>
            )}
            {setupModePager.end > modesList.length + 1 && (
              <Grid size={{ xs: 12, sm: 4 }}>
                <Button
                  className="tchoice-btn tmode-btn"
                  onClick={() => blinkThen(() => setPeerOrigin('setup'))}
                >
                  端末連携
                </Button>
              </Grid>
            )}
          </Grid>
        {modesList.length === 0 && (
          <ScreenNote>モードがありません。「＋ モード追加」から最初のモードを作成するか、「端末連携」で親機・サーバーのデータを使ってください</ScreenNote>
        )}
        {peerState.role === 'child' && peerState.hostEdition === 'comiket' && (
          <ScreenNote>親機に接続中です。親機のモードは固定のため、モード追加はできません。</ScreenNote>
        )}
        <ConfirmGuide verb="選択後" action="次へ" />
        </Box>
        </Box>
        </>
      )}
      {effectiveStep === 'user' && mode && (
        <>
          <Box ref={setupUserPager.ref} className="tsetup-pager" sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <Box className="tsetup-unit">
          <Grid container spacing={1}>
            {usersState.users.slice(setupUserPager.start, setupUserPager.end).map((u) => {
              const selected = u.name === pendingUser;
              return (
                <Grid key={u.id} size={{ xs: 12, sm: 4 }}>
                  <Box className="tuser-cell">
                    <Button
                      className={`${selected ? 'tchoice-btn tbtn-immediate tbtn-selected' : 'tchoice-btn tbtn-immediate'}${guestOnlyChild ? ' tguest-hidden' : ''}`}
                      aria-pressed={selected}
                      aria-hidden={guestOnlyChild || undefined}
                      disabled={guestOnlyChild}
                      onClick={() => setPendingUser(selected ? null : u.name)}
                    >
                      <span className="tuser-name" title={u.name}>{u.name}</span>
                    </Button>
                    <Tooltip title="名前を変更">
                      <IconButton
                        size="small"
                        transition
                        aria-label={`${u.name} の名前を変更`}
                        onClick={() => setUserNameScreen({ target: u, selectAfter: false })}
                        className={`tedit-btn tuser-edit-btn${(isGuest || guestOnlyChild) ? ' tguest-hidden' : ''}`}
                      >
                        <EditIcon />
                      </IconButton>
                    </Tooltip>
                  </Box>
                </Grid>
              );
            })}
            {setupUserPager.end > usersState.users.length && (
            <Grid size={{ xs: 12, sm: 4 }}>
              <Button
                className={pendingUser === GUEST_NAME ? 'tchoice-btn tuser-choice-btn tbtn-immediate tbtn-selected' : 'tchoice-btn tuser-choice-btn tbtn-immediate'}
                aria-pressed={pendingUser === GUEST_NAME}
                onClick={() => setPendingUser(pendingUser === GUEST_NAME ? null : GUEST_NAME)}
              >
                <span>{GUEST_NAME}</span>
              </Button>
            </Grid>
            )}
            {setupUserPager.end > usersState.users.length + 1 && (
            <Grid size={{ xs: 12, sm: 4 }}>
              <Button
                className={`${usersState.users.length === 0 && !isGuest && !guestOnlyChild
                  ? 'tchoice-btn tuser-choice-btn tbtn-set-blink'
                  : 'tchoice-btn tuser-choice-btn'}${isGuest || guestOnlyChild ? ' tguest-hidden' : ''}`}
                aria-hidden={isGuest || guestOnlyChild || undefined}
                disabled={isGuest || guestOnlyChild}
                onClick={() => setUserNameScreen({ target: null, selectAfter: true })}
              >
                ＋ ユーザー追加
              </Button>
            </Grid>
            )}
          </Grid>
          {!usersState.loaded && <ScreenNote>読み込み中…</ScreenNote>}
          <ConfirmGuide verb="選択後" action="次へ" />
          </Box>
          </Box>
        </>
      )}
      {effectiveStep === 'event' && mode && (
        <>
          {!eventsState.loaded && eventsState.events.length === 0 ? (
            <Box className="tsetup-pager" sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
              <Box className="tsetup-unit">
                <Stack alignItems="center" sx={{ py: 2 }}>
                  <CircularProgress />
                  <Typography variant="body2" color="info.main" sx={{ mt: 1 }}>
                    読み込み中…
                  </Typography>
                </Stack>
                <ConfirmGuide verb="選択後" action="次へ" />
              </Box>
            </Box>
          ) : (
            <>
              <Box ref={setupEventPager.ref} className="tsetup-pager" sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
              <Box className="tsetup-unit">
              <Grid container spacing={1}>
                {eventsState.events.filter((e) => !e.archived)
                  .slice(setupEventPager.start, setupEventPager.end).map((ev) => {
                  const selected = ev.id === pendingEvent;
                  return (
                    <Grid key={ev.id} size={{ xs: 12, sm: 6, md: 4 }}>
                      <Button
                        className={selected ? 'tchoice-btn tbtn-immediate tbtn-selected' : 'tchoice-btn tbtn-immediate'}
                        aria-pressed={selected}
                        onClick={() => setPendingEvent(selected ? null : ev.id)}
                      >
                        <span>{ev.name}</span>
                        <span className="tchoice-sub">{ev.date}</span>
                      </Button>
                    </Grid>
                  );
                })}
              </Grid>
              {eventsState.events.length === 0 && (
                <ScreenNote>イベントがありません</ScreenNote>
              )}
              <ConfirmGuide verb="選択後" action="次へ" />
              </Box>
              </Box>
            </>
          )}
        </>
      )}
    </Box>
  );

  // ---------- メイン画面 ----------
  const visibleItems = eventData.items.filter((i) => showArchived || !i.archived);
  const visibleDiscounts = eventData.discounts.filter((i) => showArchivedDiscounts || !i.archived);

  const confirmSetup = () => {
    if (effectiveStep === 'mode' && pendingMode) {
      if (pendingMode !== mode) {
        setSelection({ mode: pendingMode, user: null, eventId: null });
        setCart({});
        setAppliedDiscounts([]);
      }
      setSetupStep('event');
    } else if (effectiveStep === 'event' && mode && pendingEvent) {
      if (pendingEvent !== eventId) setCart({});
        setAppliedDiscounts([]);
      setSelection({ mode, user: selection.user, eventId: pendingEvent });
      if (setupEventOnly && selection.user) {
        setSetupStep(null);
        setSetupFromMenu(false);
        setSetupEventOnly(false);
        setTab('menu');
      } else {
        setSetupStep('user');
      }
    } else if (effectiveStep === 'user' && mode && pendingUser) {
      setSelection({ mode, user: pendingUser, eventId: selection.eventId });
      setSetupStep(null);
      setSetupFromMenu(false);
      // exe動線: 初期選択→イベント選択→ユーザー選択→メニュー画面
      setTab('menu');
    }
  };
  const setupNextDisabled =
    (effectiveStep === 'mode' && (!pendingMode || !modeIds.includes(pendingMode))) ||
    (effectiveStep === 'user' && !pendingUser) ||
    (effectiveStep === 'event' && !pendingEvent);
  const setupComplete = Boolean(mode && user && currentEvent);
  const setupBack = () => {
    // メニュー画面から入った選択画面は「戻る」でメニューへ帰る
    if (setupFromMenu && setupComplete && (effectiveStep === 'mode' || effectiveStep === 'event' || effectiveStep === 'user')) {
      setSetupStep(null);
      setSetupFromMenu(false);
      setSetupEventOnly(false);
      setTab('menu');
    }
    else if (effectiveStep === 'event') setSetupStep('mode');
    else if (effectiveStep === 'user') setSetupStep('event');
    else if (effectiveStep === 'mode' && setupComplete) { setSetupStep(null); setTab('menu'); }
  };
  const setupBackDisabled =
    effectiveStep === 'mode' && !setupComplete;
  // 操作ボタン段（最下部黒帯の上）: 選択画面の戻る/次へ のみ。
  // 機能遷移はタブ列ではなくメニュー画面（C00AA）のボタン格子で行う。
  const renderOperationRow = () =>
    effectiveStep ? (
      <Box component="nav" aria-label="操作" className="toperation-row toperation-compact">
        <Button onClick={() => blinkThen(setupBack)} disabled={setupBackDisabled}>
          戻る
        </Button>
        {effectiveStep === 'mode' && <PageNav pager={setupModePager} />}
        {effectiveStep === 'user' && <PageNav pager={setupUserPager} />}
        {effectiveStep === 'event' && <PageNav pager={setupEventPager} />}
        <Box sx={{ flex: 1 }} />
        {effectiveStep === 'mode' && (
          <Button onClick={() => blinkThen(() => setPeerOrigin('setup'))}>端末連携</Button>
        )}
        {effectiveStep === 'user' && (
          <Button className={(isGuest || guestOnlyChild) ? 'tguest-hidden' : undefined} aria-hidden={(isGuest || guestOnlyChild) || undefined} disabled={(isGuest || guestOnlyChild)} onClick={() => openUserManage('user')}>ユーザー管理</Button>
        )}
        {effectiveStep === 'event' && (
          <Button
            variant="contained"
            className={`${eventsState.events.filter((e) => !e.archived).length === 0 && !isGuest ? 'tbtn-set-blink' : ''}${isGuest ? ' tguest-hidden' : ''}`}
            aria-hidden={isGuest || undefined}
            disabled={isGuest}
            onClick={() => setEventScreenOpen(true)}
          >
            ＋ イベントを作成
          </Button>
        )}
        <Button
          className={setupNextDisabled ? undefined : 'tbtn-set-blink'}
          onClick={() => blinkThen(confirmSetup)}
          disabled={setupNextDisabled}
        >
          次へ
        </Button>
      </Box>
    ) : null;

  // 最下部黒帯（exe BottomPanel 800x101: 左ボタン90x65、中央表示域286x20×3行、
  // 右に音量・明るさ36x72）。ここはボタン2個＋エラー表示＋音/明るさのみ。
  const stateError = !notice && mode && currentEvent
    ? noItems
      ? '商品未登録　商品画面から登録してください'
      : lowCash
        ? 'レジ金不足　予備金を投入してください'
        : ''
    : '';
  const noticeIsError = /足りません|できません|エラー/.test(notice) || Boolean(stateError) || Boolean(peerState.disconnectNotice) || Boolean(peerState.error) || peerState.serverOutage;
  const storageWarning = getStorageWarning();
  // 10-300形風: 灰色表示行の中に状態ラベル（正常=緑地）
  const syncLabel = peerState.disconnectNotice && peerState.role === 'none'
    ? { text: '切断（自分のデータ）', cls: 'tmsg-label tmsg-label-error' }
    : peerState.serverOutage && peerState.role === 'server-child'
      ? { text: 'サーバー切断・再接続中', cls: 'tmsg-label tmsg-label-error' }
      : peerState.disconnectNotice && peerState.role === 'host'
        ? { text: `親機（子機${peerState.peerCount}台・切断あり）`, cls: 'tmsg-label tmsg-label-error' }
        : peerState.role === 'host'
    ? { text: `親機（子機${peerState.peerCount}台）`, cls: 'tmsg-label' }
    : peerState.role === 'child'
      ? { text: '子機（親機接続中）', cls: 'tmsg-label' }
      : peerState.role === 'server-child'
        ? { text: '子機（サーバー接続中）', cls: 'tmsg-label' }
        : isDemo
          ? { text: 'デモモード', cls: 'tmsg-label tmsg-label-warn' }
          : storageWarning
            ? { text: storageWarning, cls: 'tmsg-label tmsg-label-error' }
            : { text: 'ローカル保存', cls: 'tmsg-label' };
  // 全体ナビゲーション（右上「初期選択」・左下「メニュー」「レジ」）:
  // 画面がどんな状態でも現在の内容に引きずられず目的画面へ遷移する。
  // 入力途中は離脱ガードが入力破棄確認C07CBを挟み、破棄を選べば進む。
  // 会計途中の画面状態は全て閉じる（カート・適用値引きは保持し、
  // レジへ戻ればそのまま続けられる）。
  const closeAllSubScreens = () => {
    clearDisconnectNotice();
    setCheckoutOpen(false);
    setConfirmOpen(false);
    setDiscountSelectOpen(false);
    setDiscountEditDef(null);
    setDiscountDefScreen(null);
    setQtyTargetId(null);
    setVariationGroup(null);
    setChangeResult(null);
    setReserveOpen(false);
    setWithdrawOpen(false);
    setAdjustOpen(false);
    setTransferOpen(false);
    setSettlementPay(null);
    setItemScreen(null);
    setEventScreenOpen(false);
    setCancelTarget(null);
    setUserManageOpen(false);
    setUserNameScreen(null);
    setModeAddOpen(false);
    setPeerOrigin(null);
    setPeerInitialView(undefined);
  };
  const goBottom = (target: TabId) => {
    requestLeave(() => {
      closeAllSubScreens();
      if (!setupComplete) {
        setSetupFromMenu(false);
        setSetupEventOnly(false);
        setSetupStep(!mode ? 'mode' : !eventId || !currentEvent ? 'event' : 'user');
        return;
      }
      setSetupStep(null);
      setSetupFromMenu(false);
      setSetupEventOnly(false);
      setTab(target);
    });
  };
  const goInitial = () => {
    requestLeave(() => {
      closeAllSubScreens();
      setSetupFromMenu(setupComplete);
      setSetupEventOnly(false);
      setSetupStep('mode');
    });
  };
  const renderBottomBand = () => (
    <Box component="footer" aria-label="下部帯" className="tbottom-band">
      <Button
        className={setupComplete ? 'tbottom-btn' : 'tbottom-btn tbottom-btn-hidden'}
        aria-hidden={!setupComplete}
        tabIndex={setupComplete ? undefined : -1}
        aria-current={!effectiveStep && !subScreenOpen && qtyTargetId === null && tab === 'menu' ? 'page' : undefined}
        onClick={() => goBottom('menu')}
      >
        メニュー
      </Button>
      <Button
        className={setupComplete ? 'tbottom-btn tbottom-btn-register' : 'tbottom-btn tbottom-btn-register tbottom-btn-hidden'}
        aria-hidden={!setupComplete}
        tabIndex={setupComplete ? undefined : -1}
        aria-current={!effectiveStep && !subScreenOpen && qtyTargetId === null && tab === 'register' ? 'page' : undefined}
        onClick={() => goBottom('register')}
      >
        レジ
      </Button>
      <Box className="tmsg-area" role="status" aria-live="polite">
        <Box className={noticeIsError ? 'tmsg-row tmsg-row-error' : 'tmsg-row'}>
          {peerState.disconnectNotice || peerState.error || notice || stateError}
        </Box>
        <Box className="tmsg-row">
          <span className={syncLabel.cls}>{syncLabel.text}</span>
        </Box>
        <Box className="tmsg-row tmsg-context" title={[mode ? modeShort(mode) : '', user ?? '', currentEvent?.name ?? ''].filter(Boolean).join('・')}>
          {mode && <span className="tmsg-context-fixed">{modeShort(mode)}</span>}
          {mode && (user || currentEvent) && <span className="tmsg-context-sep">・</span>}
          {user && <span className="tmsg-context-fixed">{user}</span>}
          {user && currentEvent && <span className="tmsg-context-sep">・</span>}
          {currentEvent && <span className="tmsg-context-event">{currentEvent.name}</span>}
        </Box>
      </Box>
      <Button
        className={soundOn ? 'tbottom-toggle tbottom-toggle-on' : 'tbottom-toggle'}
        aria-label={soundOn ? '操作音を切る' : '操作音を入れる'}
        aria-pressed={soundOn}
        onClick={toggleSound}
      >
        <span>音</span>
      </Button>
      <Button
        className={wakeLock ? 'tbottom-toggle tbottom-toggle-wake tbottom-toggle-on' : 'tbottom-toggle tbottom-toggle-wake'}
        aria-label={wakeLock ? '画面消灯防止を切る' : '画面消灯防止を入れる'}
        aria-pressed={wakeLock}
        onClick={() => setWakeLock(!wakeLock)}
      >
        <span>消灯</span><span>防止</span>
      </Button>
      <Button
        className="tbottom-small"
        aria-label={`明るさ ${Math.round(BRIGHTNESS_LEVELS[brightnessIdx] * 100)}%（押すと切替）`}
        onClick={cycleBrightness}
      >
        ＊
      </Button>
    </Box>
  );


  // 集計・精算: ユーザー1人につき1画面（自分が先頭、以降は従来順）。
  // 商品別行が多い場合はユーザー画面自体を複数ページに分け（2ページ目以降は
  // 売上集計の続きのみ）、全体集計・他モード残高・後渡しもページングする。
  // 高さ予算: スマホ640pxで本文域約408px、固定部（見出し・全体行・配分表・
  // 金種提案・他モード1件）約350pxを引いた残りを22px行で割る
  const summaryUsers = orderUsersSelfFirst(users, user);
  const summaryItemRows = Object.values(agg.items);
  const summaryTableRows = Math.max(2, Math.floor((summaryPagerRaw.height - 190) / 26));
  const summaryUserItemRows = Math.max(
    1,
    Math.floor((summaryPagerRaw.height - (summaryPagerRaw.width < 600 ? 350 : 210)) / 25),
  );
  // 他モードに残っている配分（全体分。ユーザー画面ではその人の分だけ出す）
  const summaryOtherRows = otherModeAggregates.flatMap(({ mode: m, aggregates }) =>
    aggregates.flatMap(({ event: ev, agg: sAgg }) =>
      Object.values(sAgg.users)
        .filter((x) => x.allocation !== 0)
        .map((x) => ({ mode: m, event: ev, user: x.user, allocation: x.allocation })),
    ),
  );
  type SummaryPage =
    | { kind: 'user'; user: string; itemStart: number; itemEnd: number }
    | { kind: 'overall-items' | 'overall-other' | 'overall-transfers'; start: number; end: number };
  const summaryPages: SummaryPage[] = [];
  for (const u of summaryUsers) {
    const rows = userItemSales(agg, u).length;
    for (let st = 0; st < Math.max(1, rows); st += summaryUserItemRows) {
      summaryPages.push({
        kind: 'user', user: u,
        itemStart: st, itemEnd: Math.min(rows, st + summaryUserItemRows),
      });
    }
  }
  for (let st = 0; st < Math.max(1, summaryItemRows.length); st += summaryTableRows) {
    summaryPages.push({
      kind: 'overall-items', start: st,
      end: Math.min(summaryItemRows.length, st + summaryTableRows),
    });
  }
  for (let st = 0; st < summaryOtherRows.length; st += summaryTableRows) {
    summaryPages.push({
      kind: 'overall-other', start: st,
      end: Math.min(summaryOtherRows.length, st + summaryTableRows),
    });
  }
  for (let st = 0; st < settlement.transfers.length; st += summaryTableRows) {
    summaryPages.push({
      kind: 'overall-transfers', start: st,
      end: Math.min(settlement.transfers.length, st + summaryTableRows),
    });
  }
  const summaryPageIdx = Math.min(summaryPagerRaw.page, summaryPages.length - 1);
  const summaryPage = summaryPages[summaryPageIdx];
  const summaryPager = {
    ...summaryPagerRaw,
    page: summaryPageIdx,
    pageCount: summaryPages.length,
    prev: () => summaryPagerRaw.setPage(Math.max(0, summaryPageIdx - 1)),
    next: () => summaryPagerRaw.setPage(Math.min(summaryPages.length - 1, summaryPageIdx + 1)),
  };


  const renderMain = () => (
    <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', width: '100%', px: 1, py: 1 }}>
        {tab === 'menu' && (
          // 機能一覧（exe C00AA 車掌メニュー: 240x65ボタンの格子）
          <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <Grid container spacing={3} className="tmenu-grid">
            {([
              { label: 'レジ', onClick: () => setTab('register') },
              { label: '商品', guestHidden: true, onClick: () => setTab('items') },
              { label: '値引き', guestHidden: true, onClick: () => setTab('discounts') },
              { label: 'レジ金', guestHidden: true, onClick: () => setTab('cash') },
              { label: '履歴', onClick: () => setTab('history') },
              { label: '集計・精算', onClick: () => { summaryPagerRaw.setPage(0); setTab('summary'); } },
              { label: 'ユーザー管理', guestHidden: true, onClick: () => openUserManage('menu') },
              { label: '端末連携', onClick: () => setPeerOrigin('menu') },
              {
                label: 'イベント選択',
                onClick: () => { setSetupFromMenu(true); setSetupEventOnly(true); setSetupStep('event'); },
              },
              ...(isDemo ? [{
                label: 'デモ初期化',
                danger: true,
                guestHidden: true,
                onClick: () => { resetDemo(); setCart({}); setAppliedDiscounts([]); setNotice('デモデータを初期化しました'); },
              }] : []),
            ] as { label: string; danger?: boolean; guestHidden?: boolean; onClick: () => void }[]).map((item) => (
              <Grid key={item.label} size={{ xs: 6, md: 4 }}>
                <Button
                  fullWidth
                  color={item.danger ? 'error' : undefined}
                  onClick={() => blinkThen(item.onClick)}
                  aria-hidden={isGuest && item.guestHidden ? true : undefined}
                  disabled={isGuest && item.guestHidden}
                  className={`tmenu-btn${isGuest && item.guestHidden ? ' tguest-hidden' : ''}`}
                >
                  {item.label}
                </Button>
              </Grid>
            ))}
          </Grid>
          </Box>
        )}

        {tab === 'register' && (
          <>
          {lowCash && (
            <Alert severity="error" sx={{ mb: 1, flexShrink: 0 }}>レジ金不足　予備金を投入してください</Alert>
          )}
          <Box className="tregister-layout">
            <Box className="tregister-items" sx={{ display: 'flex', flexDirection: 'column' }}>
              <Box ref={registerPager.ref} sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
              {visibleItems.filter((i) => !i.archived).length === 0 ? (
                <Alert severity="error">
                  商品未登録　商品画面から登録してください
                </Alert>
              ) : (
                <Box className="titem-grid">
                  {registerEntries(visibleItems.filter((i) => !i.archived)).slice(registerPager.start, registerPager.end).map((entry) => {
                    if (entry.kind === 'group') {
                      const remainings = entry.items.map((i) => remainingStock(i, agg, eventData.items));
                      const remaining = remainings.some((r) => r === null)
                        ? null
                        : remainings.reduce((s: number, r) => s + Math.max(0, r ?? 0), 0);
                      const soldOut = remaining !== null && remaining <= 0;
                      const inCart = entry.items.reduce((s, i) => s + (cart[i.id] ?? 0), 0);
                      const prices = entry.items.map((i) => i.price);
                      const priceLabel = Math.min(...prices) === Math.max(...prices)
                        ? yen(prices[0])
                        : `${yen(Math.min(...prices))}〜${yen(Math.max(...prices))}`;
                      return (
                        <Button
                          key={`group-${entry.group}`}
                          className={inCart > 0 ? 'titem-btn tbtn-selected' : 'titem-btn'}
                          aria-pressed={inCart > 0}
                          aria-label={`${entry.group} バリエーションを選択`}
                          disabled={soldOut && inCart === 0}
                          onClick={() => setVariationGroup(entry.group)}
                        >
                          <span className="titem-title">
                            <span className="titem-name" title={entry.group}>{entry.group}</span>
                            {remaining !== null && (
                              <span className="titem-remaining">(残{remaining})</span>
                            )}
                          </span>
                          {soldOut && <span className="titem-soldout">完売</span>}
                          {inCart > 0 && <span className="titem-qty">×{inCart}</span>}
                          <span className="titem-price">{priceLabel}</span>
                        </Button>
                      );
                    }
                    const item = entry.item;
                    const remaining = remainingStock(item, agg, eventData.items);
                    const soldOut = remaining !== null && remaining <= 0;
                    const inCart = cart[item.id] ?? 0;
                    return (
                      <Button
                        key={item.id}
                        className={inCart > 0 ? 'titem-btn tbtn-selected' : 'titem-btn'}
                        aria-pressed={inCart > 0}
                        aria-label={`${item.name} 数量を設定`}
                        disabled={soldOut && inCart === 0}
                        onClick={() => setQtyTargetId(item.id)}
                      >
                        <span className="titem-title">
                          <span className="titem-name" title={item.name}>{item.name}</span>
                          {remaining !== null && (
                            <span className="titem-remaining">(残{Math.max(0, remaining)})</span>
                          )}
                        </span>
                        {soldOut && <span className="titem-soldout">完売</span>}
                        {inCart > 0 && <span className="titem-qty">×{inCart}</span>}
                        <span className="titem-price">{yen(item.price)}</span>
                      </Button>
                    );
                  })}
                </Box>
              )}
              </Box>
              <ScreenNote>
                商品を押して数量を設定してください。
              </ScreenNote>
              <Box className="toperation-row tregister-actions">
                <PageNav pager={registerPager} />
                <Box sx={{ flex: 1 }} />
                <div
                  className="tregister-total"
                  aria-label={`合計 ${yen(payableTotal)} ${cartCount}点${discountAppliedTotal > 0 ? `（小計${yen(cartTotal)}・値引き${yen(discountAppliedTotal)}）` : ''}`}
                >
                  <span>合計</span>
                  <span className="tregister-total-amount">{yen(payableTotal)}</span>
                  <span>（{cartCount}点）</span>
                </div>
                <Button
                  variant="contained"
                  className={cartCount > 0 ? 'tbtn-set-blink' : undefined}
                  disabled={cartCount === 0}
                  onClick={() => setConfirmOpen(true)}
                >
                  次へ
                </Button>
              </Box>
            </Box>
          </Box>
          </>
        )}

        {tab === 'items' && (
          <Stack spacing={1} sx={{ flex: 1, minHeight: 0 }}>
            <Paper variant="outlined" sx={{ overflow: 'hidden', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div className="tlist-head"><span style={{ flex: 1 }}>商品</span><span>操作</span></div>
            <Box ref={itemsPager.ref} className="tpaged-list">
            <List className="trows-64">
              {visibleItems.length === 0 && (
                <ListItem><ListItemText primary="商品未登録　商品画面から登録してください" /></ListItem>
              )}
              {visibleItems.slice(itemsPager.start, itemsPager.end).map((item) => {
                const remaining = remainingStock(item, agg, eventData.items);
                const sold = agg.items[item.id];
                const componentNames = isSetItem(item)
                  ? (item.components ?? []).map((c) => {
                      const target = eventData.items.find((i) => i.id === c.itemId);
                      return `${target?.name ?? '（不明）'}×${c.qty}`;
                    }).join('・')
                  : '';
                return (
                  <ListItem
                    key={item.id}
                    divider
                    secondaryAction={
                      <Stack direction="row">
                        <IconButton transition className="tedit-btn" aria-label={`${item.name}を編集`} onClick={() => setItemScreen(item)}><EditIcon /></IconButton>
                        <Button
                          size="small"
                          onClick={() => {
                            if (!eventId || !user) return;
                            writeItem(eventId, {
                              ...item, archived: !item.archived,
                              updatedAt: Date.now(), updatedBy: user,
                            }, mode ?? undefined);
                            setNotice(item.archived ? 'アーカイブを解除しました' : 'アーカイブしました');
                          }}
                        >
                          {item.archived ? '解除' : 'アーカイブ'}
                        </Button>
                      </Stack>
                    }
                  >
                    <ListItemText
                      primary={`${item.name}${isSetItem(item) ? '（セット）' : ''}${item.archived ? '（アーカイブ済み）' : ''}`}
                      secondary={isSetItem(item)
                        ? `${yen(item.price)}・受取 ${itemRecipients(item).join('・')}・構成 ${componentNames}・${remaining === null ? '在庫無制限' : `残り${remaining}セット`}・販売 ${sold?.soldQty ?? 0}点 ${yen(sold?.soldAmount ?? 0)}`
                        : `${yen(item.price)}・受取 ${itemRecipients(item).join('・')}・${remaining === null ? '在庫無制限' : `残り${remaining}（初期${item.stock}）`}・販売 ${sold?.soldQty ?? 0}点 ${yen(sold?.soldAmount ?? 0)}${(sold?.consumedQty ?? 0) > 0 ? `・セット消費 ${sold?.consumedQty}点` : ''}`}
                    />
                  </ListItem>
                );
              })}
            </List>
            </Box>
            </Paper>
            {noItems && (
              <Alert severity="error">商品未登録　商品を登録してください</Alert>
            )}
            <Box className="toperation-row toperation-compact titems-actions">
              <PageNav pager={itemsPager} />
              <Box sx={{ flex: 1 }} />
              <ToggleButton checked={showArchived} label={showArchived ? 'アーカイブ済み表示中' : 'アーカイブ済みも表示'} onChange={setShowArchived} />
              <Button onClick={() => setItemScreen('new-set')}>
                ＋ セットを登録
              </Button>
              <Button variant="contained" className={visibleItems.length === 0 ? 'tbtn-set-blink' : undefined} onClick={() => setItemScreen('new')}>
                ＋ 商品を登録
              </Button>
            </Box>
          </Stack>
        )}

        {tab === 'discounts' && (
          <Stack spacing={1} sx={{ flex: 1, minHeight: 0 }}>
            <Paper variant="outlined" sx={{ overflow: 'hidden', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div className="tlist-head"><span style={{ flex: 1 }}>値引き</span><span>操作</span></div>
            <Box ref={discountsPager.ref} className="tpaged-list">
            <List className="trows-64">
              {visibleDiscounts.length === 0 && (
                <ListItem><ListItemText primary="値引き未登録　下のボタンから登録してください" /></ListItem>
              )}
              {visibleDiscounts.slice(discountsPager.start, discountsPager.end).map((item) => (
                <ListItem
                  key={item.id}
                  divider
                  secondaryAction={
                    <Stack direction="row">
                      <IconButton transition className="tedit-btn" aria-label={`${item.name}を編集`} onClick={() => setDiscountDefScreen(item)}><EditIcon /></IconButton>
                      <Button
                        size="small"
                        onClick={() => {
                          if (!eventId || !user) return;
                          writeItem(eventId, {
                            ...item, archived: !item.archived,
                            updatedAt: Date.now(), updatedBy: user,
                          }, mode ?? undefined);
                          setNotice(item.archived ? 'アーカイブを解除しました' : 'アーカイブしました');
                        }}
                      >
                        {item.archived ? '解除' : 'アーカイブ'}
                      </Button>
                    </Stack>
                  }
                >
                  <ListItemText
                    primary={`${item.name}${item.archived ? '（アーカイブ済み）' : ''}`}
                    secondary={`適用対象 ${discountTargetLabel(item, eventData.items)}`}
                  />
                </ListItem>
              ))}
            </List>
            </Box>
            </Paper>
            <Box className="toperation-row toperation-compact titems-actions">
              <PageNav pager={discountsPager} />
              <Box sx={{ flex: 1 }} />
              <ToggleButton checked={showArchivedDiscounts} label={showArchivedDiscounts ? 'アーカイブ済み表示中' : 'アーカイブ済みも表示'} onChange={setShowArchivedDiscounts} />
              <Button variant="contained" className={visibleDiscounts.length === 0 ? 'tbtn-set-blink' : undefined} onClick={() => setDiscountDefScreen('new')}>
                ＋ 値引きを登録
              </Button>
            </Box>
          </Stack>
        )}

        {tab === 'cash' && (
          <Stack spacing={1} className="tcash-layout" sx={{ flex: 1, minHeight: 0 }}>
            <Paper variant="outlined" className="tcash-denom" sx={{ p: 1, flexShrink: 0 }}>
              <Typography variant="h6" sx={{ mb: 0.5 }}>レジ金 — 合計 {yen(agg.drawerTotal)}</Typography>
              <div className="ttable-wrap">
                <table className="ttable tcash-denom-table">
                  <thead><tr><th className="num col-denom">金種</th><th className="num col-count">枚数</th><th className="num col-amount">金額</th></tr></thead>
                  <tbody>
                    {DENOMINATIONS.map((d) => {
                      const n = agg.drawer[String(d)] || 0;
                      return (
                        <tr key={d}>
                          <td className="num tdenom-denom">{d.toLocaleString()}円</td>
                          <td className={n < 0 ? 'num tneg tdenom-count' : 'num tdenom-count'}>{n}枚</td>
                          <td className={n < 0 ? 'num tneg tdenom-amount' : 'num tdenom-amount'}>{yen(d * n)}</td>
                        </tr>
                      );
                    })}
                    <tr className="ttotal"><td className="tdenom-denom">合計</td><td className="tdenom-count" /><td className="num tdenom-amount">{yen(agg.drawerTotal)}</td></tr>
                  </tbody>
                </table>
              </div>
              {(lowCash || DENOMINATIONS.some((d) => (agg.drawer[String(d)] || 0) < 0)) && (
                <Alert severity="error" sx={{ mt: 1 }}>
                  {lowCash ? 'レジ金不足　予備金を投入してください' : ''}
                  {lowCash && DENOMINATIONS.some((d) => (agg.drawer[String(d)] || 0) < 0) ? '／' : ''}
                  {DENOMINATIONS.some((d) => (agg.drawer[String(d)] || 0) < 0)
                    ? 'マイナスの金種があります。記録漏れを確認してください。'
                    : ''}
                </Alert>
              )}
            </Paper>
            <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              <div className="ttable-wrap" ref={cashPager.ref} style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
                <table className="ttable tcash-user-table">
                  <thead>
                    <tr><th>ユーザー</th><th className="num col-amount">配分額</th><th className="num col-amount">出金可能</th></tr>
                  </thead>
                  <tbody>
                    {users.slice(cashPager.start, cashPager.end).map((u) => {
                      const st = agg.users[u];
                      const others = otherModeAggregates
                        .filter(({ latest }) => latest && (latest.agg.users[u]?.allocation ?? 0) !== 0)
                        .map(({ mode: m, latest }) =>
                          `他モード残 ${yen(latest!.agg.users[u].allocation)}（${modeLabel(m)}「${latest!.event.name}」）`);
                      const detail =
                        `準備金 ${yen(st?.reserve ?? 0)}・売上 ${yen(st?.sales ?? 0)}・出金済 ${yen(st?.withdrawn ?? 0)}・調整 ${yen(st?.adjust ?? 0)}` +
                        (((st?.transferredIn ?? 0) !== 0 || (st?.transferredOut ?? 0) !== 0)
                          ? `・受入 ${yen(st?.transferredIn ?? 0)}・送出 ${yen(st?.transferredOut ?? 0)}`
                          : '') +
                        (others.length > 0 ? `・${others.join('・')}` : '');
                      return (
                        <tr key={u}>
                          <td>
                            <span className="tcash-user-name">{u}</span>
                            <span className="tcash-user-detail" title={detail}>{detail}</span>
                          </td>
                          <td className="num">{yen(st?.allocation ?? 0)}</td>
                          <td className="num">{yen(st?.withdrawable ?? 0)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Box>
            <Box className="toperation-row tcash-actions">
              <PageNav pager={cashPager} />
              <Box className="toperation-spacer" />
              <Button variant="contained" disabled={isGuest} className={!isGuest && (eventData.entries.length === 0 || lowCash) ? 'tbtn-set-blink' : undefined} onClick={() => setReserveOpen(true)}>準備金・予備金を追加</Button>
              <Button variant="outlined" disabled={isGuest} onClick={() => setWithdrawOpen(true)}>途中出金</Button>
              <Button variant="outlined" disabled={isGuest} onClick={() => setAdjustOpen(true)}>調整（経費・過不足）</Button>
              <Button variant="outlined" color="secondary" disabled={isGuest} onClick={() => setTransferOpen(true)}>
                他モードへ受け渡し
              </Button>
            </Box>
          </Stack>
        )}

        {tab === 'history' && (
          <Stack spacing={1} sx={{ flex: 1, minHeight: 0 }}>
            <Paper variant="outlined" sx={{ overflow: 'hidden', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div className="tlist-head"><span style={{ flex: 1 }}>記録（{eventData.entries.length}件）</span><span>操作</span></div>
            <Box ref={historyPager.ref} className="tpaged-list">
            <List className="trows-64">
              {[...eventData.entries].reverse().slice(historyPager.start, historyPager.end).map((e) => {
                const cancelled = agg.cancelledIds.has(e.id);
                return (
                  <ListItem
                    key={e.id}
                    divider
                    secondaryAction={
                      e.type !== 'cancel' && !cancelled ? (
                        <Button size="small" color="error" className={isGuest ? 'tguest-hidden' : undefined} aria-hidden={isGuest || undefined} disabled={isGuest} onClick={() => setCancelTarget(e)}>
                          取消
                        </Button>
                      ) : undefined
                    }
                  >
                    <ListItemText
                      primary={
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Typography variant="body1">{ENTRY_LABEL[e.type]}</Typography>
                          <Typography
                            variant="body1"
                            sx={{ textDecoration: cancelled ? 'line-through' : undefined }}
                          >
                            {e.type === 'cancel' ? '' : yen(entryAmount(e))}
                          </Typography>
                          {cancelled && <Typography variant="body1" sx={{ color: TIMS.red }}>取消済み</Typography>}
                        </Stack>
                      }
                      secondary={`${formatDateTime(e.createdAt)}・操作 ${e.actor}${
                        e.target ? `・対象 ${e.target}` : ''
                      }${entryDetail(e) ? `・${entryDetail(e)}` : ''}`}
                    />
                  </ListItem>
                );
              })}
            </List>
            </Box>
            </Paper>
            {eventData.entries.length === 0 && (
              <ScreenNote>まだ記録がありません。</ScreenNote>
            )}
            <Box className="toperation-row">
              <PageNav pager={historyPager} />
              <Box sx={{ flex: 1 }} />
              <Button className={`tcsv-btn${isGuest ? ' tguest-hidden' : ''}`} aria-hidden={isGuest || undefined} onClick={downloadCsv} disabled={isGuest || eventData.entries.length === 0}>
                ↓ 複式簿記CSV
              </Button>
            </Box>
          </Stack>
        )}

        {tab === 'summary' && (
          <Stack spacing={1} sx={{ flex: 1, minHeight: 0 }}>
            <Box ref={summaryPagerRaw.ref} sx={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
            {summaryPage.kind === 'user' && (() => {
              const u = summaryPage.user;
              const st = agg.users[u];
              const allocation = st?.allocation ?? 0;
              const proposed = settlement.allocation[u] ?? emptyCounts();
              const proposedParts = DENOMINATIONS.filter(
                (d) => (normalizeCounts(proposed)[String(d)] || 0) !== 0,
              );
              const allItemRows = userItemSales(agg, u);
              const itemRows = allItemRows.slice(summaryPage.itemStart, summaryPage.itemEnd);
              const isFirstUserPage = summaryPage.itemStart === 0;
              const otherRows = summaryOtherRows.filter((r) => r.user === u);
              return (
                <Paper variant="outlined" className="tsummary-paper" sx={{ p: 1, height: '100%', overflow: 'hidden' }}>
                  <Typography variant="h6" sx={{ mb: 0.5 }}>
                    {u}{u === user ? '（自分）' : ''} — 配分 {yen(allocation)}
                    {!isFirstUserPage && '（売上集計の続き）'}
                    {allocation < 0 && '（渡し過ぎ）'}
                    {allocation === 0 && '（支払い済み）'}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" className="tsummary-overall" sx={{ mb: 1 }}>
                    全体：総売上 {yen(agg.totalSales)}（{agg.saleCount}会計）　レジ金 {yen(agg.drawerTotal)}　未払い配分 {yen(progress.unpaidTotal)}
                    {progress.overpaidTotal > 0 && (
                      <span style={{ color: TIMS.red }}>　渡し過ぎ {yen(progress.overpaidTotal)}</span>
                    )}
                  </Typography>
                  <div className="tsummary-user-layout">
                    <div className="tsummary-section">
                      <Typography variant="subtitle2" gutterBottom>売上集計（商品別）</Typography>
                      <div className="ttable-wrap">
                        <table className="ttable tsummary-compact">
                          <thead><tr><th>商品</th><th className="num col-salesqty">販売数</th><th className="num col-amount">売上</th></tr></thead>
                          <tbody>
                            {itemRows.map((r) => (
                              <tr key={r.itemId}>
                                <td>{r.name}</td>
                                <td className="num">{r.soldQty}点</td>
                                <td className="num">{yen(r.soldAmount)}</td>
                              </tr>
                            ))}
                            {itemRows.length === 0 && (
                              <tr><td colSpan={3}>まだ販売がありません</td></tr>
                            )}
                            <tr className="ttotal"><td>売上合計（このユーザー分）</td><td /><td className="num">{yen(st?.sales ?? 0)}</td></tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                    {isFirstUserPage && (
                    <div className="tsummary-section">
                      <Typography variant="subtitle2" gutterBottom>配分</Typography>
                      <div className="ttable-wrap">
                        <table className="ttable tsummary-compact">
                          <tbody>
                            <tr>
                              <td className="col-summary-label">準備金</td>
                              <td className="num col-amount">{yen(st?.reserve ?? 0)}</td>
                              <td className="col-summary-label">売上</td>
                              <td className="num col-amount">{yen(st?.sales ?? 0)}</td>
                            </tr>
                            <tr>
                              <td className="col-summary-label">出金</td>
                              <td className="num col-amount">{yen(-(st?.withdrawn ?? 0))}</td>
                              <td className="col-summary-label">調整</td>
                              <td className="num col-amount">{yen(st?.adjust ?? 0)}</td>
                            </tr>
                            {((st?.transferredIn ?? 0) !== 0 || (st?.transferredOut ?? 0) !== 0) && (
                              <tr>
                                <td className="col-summary-label">モード間受入</td>
                                <td className="num col-amount">{yen(st?.transferredIn ?? 0)}</td>
                                <td className="col-summary-label">モード間送出</td>
                                <td className="num col-amount">{yen(-(st?.transferredOut ?? 0))}</td>
                              </tr>
                            )}
                            <tr className="ttotal">
                              <td>配分額</td>
                              <td className="num">{yen(allocation)}</td>
                              <td>金種配分</td>
                              <td className="num">{yen(settlement.allocatedAmount[u] ?? 0)}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                      <Typography variant="subtitle2" sx={{ mt: 1, mb: 0.5 }}>
                        金種配分提案
                        {(settlement.deviation[u] ?? 0) !== 0 && (
                          <span style={{ color: TIMS.yellow }}>
                            （配分残高との差 {yen(settlement.deviation[u])}）
                          </span>
                        )}
                      </Typography>
                      <div className="tsummary-denom">
                        {proposedParts.length === 0
                          ? '（未入力）'
                          : proposedParts.map((d) => (
                            <span key={d} className="tsummary-denom-part">
                              {d.toLocaleString()}円×{normalizeCounts(proposed)[String(d)]}
                            </span>
                          ))}
                      </div>
                      {otherRows.length > 0 && (
                        <>
                          <Typography variant="subtitle2" sx={{ mt: 1, mb: 0.5 }}>
                            他モードに残っている配分
                            {otherRows.length > 1 && `（他${otherRows.length - 1}件は全体ページ）`}
                          </Typography>
                          {otherRows.slice(0, 1).map((r, i) => (
                            <Typography key={i} variant="body2">
                              {modeLabel(r.mode)}「{r.event.name}」（{r.event.date}） {yen(r.allocation)}
                            </Typography>
                          ))}
                        </>
                      )}
                    </div>
                    )}
                  </div>
                </Paper>
              );
            })()}
            {summaryPage.kind === 'overall-items' && (
              <Paper variant="outlined" sx={{ p: 1, height: '100%', overflow: 'hidden' }}>
                <Typography variant="h6" sx={{ mb: 0.5 }}>
                  全体集計 — 総売上 {yen(agg.totalSales)}（{agg.saleCount}会計）
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  レジ金 {yen(agg.drawerTotal)}　未払い配分 {yen(progress.unpaidTotal)}
                  {progress.overpaidTotal > 0 && (
                    <span style={{ color: TIMS.red }}>　渡し過ぎ {yen(progress.overpaidTotal)}</span>
                  )}
                </Typography>
                {progress.complete ? (
                  <Alert severity="success" sx={{ mb: 1 }}>
                    精算完了 — レジ残金は0円で、全ユーザーの配分が支払い済みです。
                  </Alert>
                ) : settlement.exact ? (
                  <Alert severity="success" sx={{ mb: 1 }}>
                    配分額どおりに金種を分けられます。各ユーザーの画面で「支払いを記録」すると、レジ残金が減っていきます。
                  </Alert>
                ) : (
                  <Alert severity="warning" sx={{ mb: 1 }}>
                    金種の都合でちょうど分けられないため、差額最小の配分を表示しています。差額は配分残高として残ります。
                  </Alert>
                )}
                <Typography variant="subtitle2" gutterBottom>商品別（全体）</Typography>
                <div className="ttable-wrap">
                  <table className="ttable tsummary-compact">
                    <thead><tr><th>商品</th><th className="num col-salesqty">販売数</th><th className="num col-amount">売上</th></tr></thead>
                    <tbody>
                      {summaryItemRows.slice(summaryPage.start, summaryPage.end).map((r) => (
                        <tr key={r.itemId}>
                          <td>{r.name}</td>
                          <td className="num">{r.soldQty}点</td>
                          <td className="num">{yen(r.soldAmount)}</td>
                        </tr>
                      ))}
                      {summaryItemRows.length === 0 && (
                        <tr><td colSpan={3}>まだ販売がありません</td></tr>
                      )}
                      {summaryPage.end >= summaryItemRows.length && (
                        <tr className="ttotal"><td>合計</td><td /><td className="num">{yen(agg.totalSales)}</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Paper>
            )}
            {summaryPage.kind === 'overall-other' && (
              <Paper variant="outlined" sx={{ p: 1, height: '100%', overflow: 'hidden' }}>
                <Typography variant="h6" sx={{ mb: 0.5 }}>他モードに残っている配分（全体）</Typography>
                <div className="ttable-wrap">
                  <table className="ttable tsummary-compact">
                    <thead><tr><th>モード／イベント</th><th>ユーザー</th><th className="num col-amount">配分額</th></tr></thead>
                    <tbody>
                      {summaryOtherRows.slice(summaryPage.start, summaryPage.end).map((r, i) => (
                        <tr key={`${r.mode}-${r.event.id}-${r.user}-${i}`}>
                          <td>{modeLabel(r.mode)}「{r.event.name}」（{r.event.date}）</td>
                          <td>{r.user}</td>
                          <td className="num">{yen(r.allocation)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ScreenNote>
                  あとで受け取る分は、受け渡し元のイベントで「他モードへ受け渡し」を
                  記録するとこちらの配分に移ります。
                </ScreenNote>
              </Paper>
            )}
            {summaryPage.kind === 'overall-transfers' && (
              <Paper variant="outlined" className="tsummary-paper" sx={{ p: 1, height: '100%', overflow: 'hidden' }}>
                <Typography variant="h6" sx={{ mb: 0.5 }}>後渡し</Typography>
                <Typography variant="body2" color="text.secondary" className="tsummary-overall" sx={{ mb: 1 }}>
                  金種の都合で生じた差額の、後日の受け渡し分です。
                </Typography>
                {settlement.transfers.slice(summaryPage.start, summaryPage.end).map((tr, i) => (
                  <Typography key={i} variant="body1" className="tsummary-transfer-row">
                    {tr.from} → {tr.to} に <b>{yen(tr.amount)}</b>
                  </Typography>
                ))}
              </Paper>
            )}
            </Box>
            <Box className="toperation-row tsummary-actions">
              <PageNav pager={summaryPager} />
              <Box sx={{ flex: 1 }} />
              {summaryPage.kind === 'user' && (
                <>
                  <Button
                    variant="contained"
                    className={isGuest ? 'tguest-hidden' : undefined}
                    aria-hidden={isGuest || undefined}
                    disabled={isGuest || (agg.users[summaryPage.user]?.allocation ?? 0) <= 0}
                    onClick={() => setSettlementPay({
                      user: summaryPage.user,
                      counts: settlement.allocation[summaryPage.user] ?? emptyCounts(),
                      method: 'withdraw',
                    })}
                  >
                    支払いを記録
                  </Button>
                  <Button
                    variant="outlined"
                    className={isGuest ? 'tguest-hidden' : undefined}
                    aria-hidden={isGuest || undefined}
                    disabled={isGuest || (agg.users[summaryPage.user]?.allocation ?? 0) <= 0}
                    onClick={() => setSettlementPay({
                      user: summaryPage.user,
                      counts: settlement.allocation[summaryPage.user] ?? emptyCounts(),
                      method: 'transfer',
                    })}
                  >
                    団体間調整
                  </Button>
                </>
              )}
            </Box>
          </Stack>
        )}
        {!eventData.loaded && (
          <ScreenNote>データを読み込み中…</ScreenNote>
        )}
      </Box>

    </Box>
  );

  const subScreenOpen = Boolean(
    checkoutOpen || confirmOpen || changeResult || reserveOpen || withdrawOpen || adjustOpen || transferOpen ||
    settlementPay || variationGroup || (qtyTargetId && !confirmOpen) || itemScreen || discountDefScreen || eventScreenOpen || cancelTarget ||
    userNameScreen || userManageOpen || modeAddOpen || peerOpen,
  );
  const renderSubScreen = () => (
    <>
  {peerOpen && (
    <PeerScreen isGuest={isGuest} origin={peerOrigin ?? 'menu'} initialView={peerInitialView} onClose={() => { setPeerOrigin(null); setPeerInitialView(undefined); }} onNotice={setNotice} />
  )}
  {variationGroup !== null && (
    <VariationSelectScreen
      group={variationGroup}
      items={eventData.items.filter((i) => !i.archived && itemVariation(i)?.group === variationGroup)}
      cart={cart}
      remainingOf={(item) => remainingStock(item, agg, eventData.items)}
      onClose={() => setVariationGroup(null)}
      onApply={(items) => {
        setCart(addVariationSelection(cart, items));
        setVariationGroup(null);
        if (items.length > 0) setNotice(`${variationGroup} ${items.length}点をカートへ登録しました`);
      }}
      onRemoveFromCart={(item) => setCartQty(item.id, 0)}
    />
  )}
  {!confirmOpen && variationGroup === null && qtyScreenNode}
  {confirmOpen && user && eventId && (
    <CartConfirmScreen
      lines={cartLines}
      total={cartTotal}
      discounts={discountSnapshot}
      count={cartCount}
      onDiscount={() => setDiscountSelectOpen(true)}
      discountScreen={discountEditDef ? (
        <DiscountScreen
          key={discountEditDef.id}
          name={discountEditDef.name}
          subtotal={(() => {
            const others = appliedDiscounts.filter((d) => d.discountId !== discountEditDef.id);
            const otherApplied = appliedDiscountAmounts(cartLines, others)
              .reduce((sum, v) => sum + v, 0);
            const ids = discountEditDef.discountItemIds ?? [];
            const targetSubtotal = cartLines
              .filter((l) => ids.length === 0 || ids.includes(l.itemId))
              .reduce((sum, l) => sum + l.price * l.qty, 0);
            return Math.max(0, Math.min(targetSubtotal, cartTotal - otherApplied));
          })()}
          initial={appliedDiscounts.find((d) => d.discountId === discountEditDef.id)?.amount ?? 0}
          onClose={() => setDiscountEditDef(null)}
          onSet={(amount) => {
            setAppliedDiscounts((prev) => {
              const rest = prev.filter((d) => d.discountId !== discountEditDef.id);
              if (amount <= 0) return rest;
              return [...rest, {
                discountId: discountEditDef.id,
                name: discountEditDef.name,
                amount,
                applied: 0,
                ...(discountEditDef.discountItemIds && discountEditDef.discountItemIds.length > 0
                  ? { itemIds: discountEditDef.discountItemIds }
                  : {}),
              }];
            });
            setDiscountEditDef(null);
          }}
        />
      ) : discountSelectOpen ? (
        <DiscountSelectScreen
          defs={eventData.discounts.filter((d) => !d.archived)}
          items={eventData.items}
          applied={appliedDiscounts}
          appliedAmounts={discountAppliedAmounts}
          onClose={() => setDiscountSelectOpen(false)}
          onSelect={(def) => setDiscountEditDef(def)}
          onRemove={(id) =>
            setAppliedDiscounts((prev) => prev.filter((d) => d.discountId !== id))}
        />
      ) : undefined}
      onClose={() => setConfirmOpen(false)}
      onNext={() => {
        setConfirmOpen(false);
        setCheckoutOpen(true);
      }}
      onClear={() => {
        setCart({});
        setAppliedDiscounts([]);
        setConfirmOpen(false);
      }}
      onEditQty={(itemId) => {
        if (soundOn) beep();
        setQtyTargetId(itemId);
      }}
      onRemove={(itemId) => setCartQty(itemId, 0)}
      qtyScreen={qtyScreenNode}
    />
  )}
  {checkoutOpen && user && eventId && (
    <CheckoutScreen
      lines={cartLines}
      total={payableTotal}
      discounts={discountSnapshot}
      drawer={agg.drawer}
      actor={user}
      onClose={() => {
        setCheckoutOpen(false);
        setConfirmOpen(true);
      }}
      onConfirm={(sale, adjust, result) => {
        writeEntry(eventId, sale);
        if (adjust) writeEntry(eventId, adjust);
        setCart({});
        setAppliedDiscounts([]);
        setCheckoutOpen(false);
        setChangeResult(result);
        if (soundOn) confirmBeep();
        setNotice(`会計を記録しました（${yen(sale.total ?? 0)}）`);
      }}
    />
  )}
  {changeResult && user && eventId && (
    <ChangeScreen
      result={changeResult}
      onClose={() => setChangeResult(null)}
      onCorrect={(adjust) => {
        writeEntry(eventId, adjust);
        setNotice('お釣り差額を調整として記録しました');
      }}
    />
  )}
  {reserveOpen && user && eventId && (
    <ReserveScreen
      users={dialogUsers}
      actor={user}
      onClose={() => setReserveOpen(false)}
      onConfirm={(e) => {
        writeEntry(eventId, e);
        setReserveOpen(false);
        setNotice('準備金を記録しました');
      }}
    />
  )}
  {withdrawOpen && user && eventId && (
    <WithdrawScreen
      users={dialogUsers}
      actor={user}
      drawer={agg.drawer}
      agg={agg}
      onClose={() => setWithdrawOpen(false)}
      onConfirm={(e) => {
        writeEntry(eventId, e);
        setWithdrawOpen(false);
        setNotice('出金を記録しました');
      }}
    />
  )}
  {adjustOpen && user && eventId && (
    <AdjustScreen
      users={dialogUsers}
      actor={user}
      drawer={agg.drawer}
      onClose={() => setAdjustOpen(false)}
      onConfirm={(e) => {
        writeEntry(eventId, e);
        setAdjustOpen(false);
        setNotice('調整を記録しました');
      }}
    />
  )}
  {itemScreen && user && eventId && (
    <ItemScreen
      users={recipientUsers}
      actor={user}
      items={eventData.items}
      initialKind={itemScreen === 'new-set' ? 'set' : undefined}
      initial={itemScreen === 'new' || itemScreen === 'new-set' ? null : itemScreen}
      onClose={() => setItemScreen(null)}
      onSave={(item) => {
        writeItem(eventId, item, mode ?? undefined);
        setItemScreen(null);
        setNotice('商品を保存しました');
      }}
    />
  )}
  {discountDefScreen && user && eventId && (
    <DiscountDefScreen
      actor={user}
      items={eventData.items}
      initial={discountDefScreen === 'new' ? null : discountDefScreen}
      onClose={() => setDiscountDefScreen(null)}
      onSave={(item) => {
        writeItem(eventId, item, mode ?? undefined);
        setDiscountDefScreen(null);
        setNotice('値引きを保存しました');
      }}
    />
  )}
  {eventScreenOpen && (
    <EventScreen
      events={eventsState.events.filter((e) => !e.archived)}
      sharedCatalog={isYakiri}
      onClose={() => setEventScreenOpen(false)}
      onCreate={createEvent}
    />
  )}
  {cancelTarget && user && eventId && (
    <FullScreen code="C07CA" title="記録取消確認" trackDirty={false} onClose={() => setCancelTarget(null)}>
      <ScreenBody>
        <Alert severity="error" sx={{ mb: 1 }}>この記録を取り消します</Alert>
        <Typography>
          {ENTRY_LABEL[cancelTarget.type]} {yen(entryAmount(cancelTarget))}
          {entryDetail(cancelTarget) ? `（${entryDetail(cancelTarget)}）` : ''}
        </Typography>
      </ScreenBody>
      <ScreenNote>
        取消は逆仕訳として記録され、元の記録は履歴に残ります。在庫・レジ金・売上は自動で戻ります。
        {(cancelTarget.type === 'transfer-out' || cancelTarget.type === 'transfer-in') &&
          ' モード間受け渡しのため、相手モードのペア記録も同時に取り消されます。'}
      </ScreenNote>
      <ConfirmGuide verb="内容を確認後" action="取り消す" />
      <ScreenActions>
        <Button onClick={() => setCancelTarget(null)}>戻る</Button>
        <Button
          color="error"
          variant="contained"
          className="tbtn-set-blink"
          onClick={() => {
            const paired = cancelEntry(eventId, cancelTarget, user);
            setCancelTarget(null);
            setNotice(paired ? 'ペア両方を取り消しました' : '取り消しました');
          }}
        >
          取り消す
        </Button>
      </ScreenActions>
    </FullScreen>
  )}
  {modeAddOpen && (
    <ModeAddScreen
      existingLabels={modesList.map((m) => m.label)}
      onClose={() => setModeAddOpen(false)}
      onSave={(name) => {
        const result = addMode(name);
        if (!result.ok) return result.error;
        setModeAddOpen(false);
        setPendingMode(result.mode.id);
        setSetupStep('mode');
        setNotice(`モード「${result.mode.label}」を追加しました`);
        return '';
      }}
    />
  )}
  {userNameScreen && mode && (
    <UserNameScreen
      title="ユーザー編集"
      initialName={userNameScreen.target?.name ?? ''}
      existingNames={allSavedNames}
      excludeName={userNameScreen.target?.name}
      initialModes={
        userNameScreen.target
          ? membershipModesOf(
              Object.fromEntries(modeIds.map((m) => [m, usersByMode[m].users])),
              mode,
              userNameScreen.target,
              modeIds,
            )
          : [mode]
      }
      onClose={() => setUserNameScreen(null)}
      onArchive={userNameScreen.target
        ? () => archiveUserAction(userNameScreen.target!, true)
        : undefined}
      onSave={async (name, modes) => {
        if (userNameScreen.target) {
          await editUser(userNameScreen.target, name, modes);
        } else {
          await addUser(name, modes, userNameScreen.selectAfter);
        }
      }}
    />
  )}
  {userManageOpen && mode && (
    <UserManageScreen
      mode={mode}
      users={usersState.users}
      usersByMode={Object.fromEntries(modeIds.map((m) => [m, usersByMode[m].users]))}
      existingNames={allSavedNames}
      archivedUsers={archivedUsers}
      onArchive={archiveUserAction}
      onClose={closeUserManage}
      onAdd={(name, modes) => addUser(name, modes, false)}
      onRename={async (u, name, modes) => {
        // 自分を除外したら管理画面に滞留せず、ユーザー選択へ戻す
        if (await editUser(u, name, modes)) setUserManageOpen(false);
      }}
    />
  )}
  {transferOpen && user && eventId && mode && currentEvent && (
    <TransferScreen
      users={transferUsers}
      actor={user}
      drawer={agg.drawer}
      agg={agg}
      fromMode={mode}
      counterparts={transferCounterparts}
      onClose={() => setTransferOpen(false)}
      onConfirm={(target, counts, toMode, toEvent, note) => {
        writeTransferPair({
          fromMode: mode,
          fromEventId: eventId,
          fromEventName: currentEvent.name,
          toMode,
          toEventId: toEvent.id,
          toEventName: toEvent.name,
          target,
          actor: user,
          counts,
          note: note || undefined,
        });
        setTransferOpen(false);
        setNotice(
          `${target} の配分 ${yen(countsTotal(counts))} を${modeLabel(toMode)}「${toEvent.name}」へ受け渡しました`,
        );
      }}
    />
  )}
  {settlementPay?.method === 'withdraw' && user && eventId && (
    <WithdrawScreen
      users={dialogUsers}
      actor={user}
      drawer={agg.drawer}
      agg={agg}
      settlement={{ target: settlementPay.user, counts: settlementPay.counts }}
      onClose={() => setSettlementPay(null)}
      onConfirm={(e) => {
        writeEntry(eventId, e);
        setSettlementPay(null);
        setNotice(
          `${settlementPay.user} への精算支払い ${yen(countsTotal(e.counts))} を記録しました`,
        );
      }}
    />
  )}
  {settlementPay?.method === 'transfer' && user && eventId && mode && currentEvent && (
    <TransferScreen
      users={transferUsers}
      actor={user}
      drawer={agg.drawer}
      agg={agg}
      fromMode={mode}
      counterparts={transferCounterparts}
      settlement={{ target: settlementPay.user, counts: settlementPay.counts }}
      onClose={() => setSettlementPay(null)}
      onConfirm={(target, counts, toMode, toEvent, note) => {
        writeTransferPair({
          fromMode: mode,
          fromEventId: eventId,
          fromEventName: currentEvent.name,
          toMode,
          toEventId: toEvent.id,
          toEventName: toEvent.name,
          target,
          actor: user,
          counts,
          note: note || undefined,
        });
        setSettlementPay(null);
        setNotice(
          `${target} の配分 ${yen(countsTotal(counts))} を${modeLabel(toMode)}「${toEvent.name}」へ受け渡しました`,
        );
      }}
    />
  )}
    </>
  );

  const screenKey = effectiveStep ?? tab;
  // 走査遷移の対象キー: サブ画面の種類まで含めて画面の同一性を表す
  const scanKey = subScreenOpen
    ? [
        'sub',
        checkoutOpen ? 'checkout' : '',
        confirmOpen ? 'confirm' : '',
        variationGroup ? `variation-${variationGroup}` : '',
        qtyTargetId ? `qty-${qtyTargetId}` : '',
        discountSelectOpen ? 'discount-select' : '',
        discountEditDef ? `discount-input-${discountEditDef.id}` : '',
        changeResult ? 'change' : '',
        reserveOpen ? 'reserve' : '',
        withdrawOpen ? 'withdraw' : '',
        adjustOpen ? 'adjust' : '',
        transferOpen ? 'transfer' : '',
        settlementPay ? `settlement-${settlementPay.method}` : '',
        itemScreen
          ? `item-${itemScreen === 'new' || itemScreen === 'new-set' ? itemScreen : itemScreen.id}`
          : '',
        discountDefScreen
          ? `discount-def-${discountDefScreen === 'new' ? 'new' : discountDefScreen.id}`
          : '',
        eventScreenOpen ? 'event' : '',
        cancelTarget ? `cancel-${cancelTarget.id}` : '',
        userNameScreen ? 'user-name' : '',
        userManageOpen ? 'user-manage' : '',
        modeAddOpen ? 'mode-add' : '',
        peerOpen ? 'peer' : '',
      ].join(':')
    : screenKey;
  const renderShell = () => (
    <Box
      className="tapp-shell"
      sx={{
        backgroundColor: TIMS.bezel,
        p: { xs: 0, sm: 1.5, md: 0 },
        display: 'flex',
        justifyContent: 'center',
      }}
    >
      <Box
        className="tapp-panel"
        sx={{
          flex: 1,
          minWidth: 0,
          maxWidth: '100%',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: TIMS.bg,
          overflow: 'hidden',
          position: 'relative',
          filter: `brightness(${BRIGHTNESS_LEVELS[brightnessIdx]})`,
        }}
      >
        {/* 上部帯（exe TopPanel_Digital 800x63 の要素配置:
            左224=通告等のボタン域→ユーザー/イベント表示、区切り線2px@224、
            時刻ブロック224-389（時分秒＋速度/キロ程の位置→売上/会計数）、
            区切り線@389、灰色パネル176x20x2段@508、初期選択54x55@746） */}
        <Box component="header" className="ttop-band">
          <Box className="ttop-left">
            <Box className="ttop-row">
              <span className="ttop-value ttop-value-cyan">{user ?? '----'}</span>
            </Box>
            <Box className="ttop-row">
              <span className="ttop-value">{currentEvent ? currentEvent.name : '----'}</span>
            </Box>
            <Box className="ttop-row">
              <span className="ttop-value ttop-value-dim">
                {mode ? modeLabel(mode) : 'モード未選択'}
              </span>
            </Box>
          </Box>
          <Box className="ttop-clock" aria-label="時刻">
            <Box className="ttop-time">
              {pad2(now.getHours())}<span className="ttop-colon">:</span>{pad2(now.getMinutes())}<span className="ttop-colon">:</span>{pad2(now.getSeconds())}
            </Box>
            <Box className="ttop-clock-sub">
              {currentEvent ? `売上 ${yen(agg.totalSales)}` : '売上 ----'}
            </Box>
            <Box className="ttop-clock-sub ttop-value-dim">
              {currentEvent ? `${agg.saleCount}会計` : '----'}
            </Box>
          </Box>
          <Box className="ttop-spacer" aria-hidden="true" />
          <Box className="ttop-panels" aria-hidden="true">
            <Box className="ttop-panel">
              {mode ? modeShort(mode) : 'モード未選択'}
            </Box>
            <Box className="ttop-panel">
              {isDemo ? 'デモモード' : currentEvent ? currentEvent.date : 'TIMSレジ'}
            </Box>
          </Box>
          <Box className="ttop-gap" aria-hidden="true" />
          <Box className="ttop-initial">
            <Button
              className="tinitial-btn"
              aria-label="初期選択（モード選択）"
              onClick={goInitial}
            >
              <span>初期</span><span>選択</span>
            </Button>
          </Box>
        </Box>
        <ScanTransition screenKey={scanKey}>
        {/* 画面タイトル行（画面コード＋緑タイトル）。サブ画面は自前の行を持つ */}
        {!subScreenOpen && (
        <Box
          sx={{
            flexShrink: 0,
            display: 'flex', alignItems: 'center', gap: { xs: 1.5, md: 4 },
            px: { xs: 1.5, md: 3 }, py: 0.25,
            borderBottom: `1px solid ${TIMS.lineDim}`,
          }}
        >
          <Typography data-halfwidth sx={{ fontSize: 16, color: '#ffffff' }}>
            {SCREEN_CODES[screenKey]}
          </Typography>
          <span className="ttitle" style={{ transform: `scaleX(${titleScale(SCREEN_TITLES[screenKey])})` }}>{SCREEN_TITLES[screenKey]}</span>
        </Box>
        )}
        {/* 本文領域（サブ画面は全画面遷移） */}
        {peerState.disconnectNotice && !peerOpen &&
          (peerState.disconnectKind === 'child' || peerState.disconnectKind === 'server') ? (
          <Box data-scan-screen="disconnect" sx={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <ScreenTitleRow code="C07CD" title="接続切断" />
            <ScreenBody>
              <Alert severity="error" sx={{ mb: 1 }}>接続が切れました</Alert>
              <Typography>{peerState.disconnectNotice}</Typography>
              <Typography sx={{ mt: 1 }}>
                {peerState.disconnectKind === 'server'
                  ? '再接続を試みています。「再接続」で今すぐつなぎ直すか、自分のデータで続けてください。'
                  : '再接続するには「再接続」を押して、親機の接続コードを読み取ってください。'}
              </Typography>
            </ScreenBody>
            <ScreenNote>
              ※再接続する場合は「再接続」を押してください。
              {setupComplete && '下部の「メニュー」「レジ」でも戻れます。'}
            </ScreenNote>
            <ScreenActions>
              <Button onClick={() => {
                if (peerState.disconnectKind === 'server') {
                  serverDisconnect('切断しました。自分のデータ表示に戻りました');
                }
                clearDisconnectNotice();
              }}>自分のデータで続ける</Button>
              <Button
                variant="contained" className="tbtn-set-blink"
                onClick={() => {
                  if (peerState.disconnectKind === 'server') {
                    void serverReconnect().catch(() => { /* 告知は残る */ });
                  } else {
                    clearDisconnectNotice();
                    setPeerInitialView('child');
                    setPeerOrigin(setupComplete ? 'menu' : 'setup');
                  }
                }}
              >再接続</Button>
            </ScreenActions>
          </Box>
        ) : subScreenOpen ? (
          <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>{renderSubScreen()}</Box>
        ) : (
          <>
            <Box sx={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              {effectiveStep ? renderSetup() : renderMain()}
            </Box>
            {renderOperationRow()}
          </>
        )}
        </ScanTransition>
        {peerState.disconnectNotice && peerState.disconnectKind === 'host' && (
          <Box className="talert talert-error tdisconnect-band" role="alert">
            <Box className="talert-body">{peerState.disconnectNotice}</Box>
            {!peerOpen && (
              <Button onClick={() => setPeerOrigin(setupComplete ? 'menu' : 'setup')}>
                端末連携
              </Button>
            )}
            <Button onClick={() => clearDisconnectNotice()}>確認</Button>
          </Box>
        )}
        {renderBottomBand()}
      </Box>
    </Box>
  );

  return renderShell();
}
