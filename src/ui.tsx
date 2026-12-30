// 自前UIコンポーネント（E233系TIMSモニタ再現）。MUI/Emotionは使わない。
// 見た目は tims.css の単色ベベルボタン・スレート地・黒帯で構成する。
import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fwDigits, keypadNextValue } from './lib/types';

/**
 * exeの_Blinkは押下ボタン自体の点滅ではない。選択肢を押すと設定ボタン
 * （次へ/設定）がBlink状態になり、400msタイマーで白⇔青に点滅し続ける。
 * ここでは互換のため何もしない（点滅は .tbtn-set-blink クラスで付ける）。
 */
export function blinkButton(_el: HTMLElement | null) { /* exe挙動に合わせ無効 */ }

/**
 * 遷移系ボタンの押下挙動: 凹んだ状態を短く見せ、凸に戻ってから遷移する。
 * 凹み160ms → 戻して80ms後に実行（合計240ms）。遷移待ち中の再押下は無視。
 * prefers-reduced-motion時は即実行。
 */
export function usePressTransition() {
  const [pressed, setPressed] = useState(false);
  const timers = useRef<number[]>([]);
  const busy = useRef(false);
  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);
  const run = (fn: () => void) => {
    if (busy.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { fn(); return; }
    busy.current = true;
    setPressed(true);
    timers.current.push(window.setTimeout(() => setPressed(false), 160));
    timers.current.push(window.setTimeout(() => { busy.current = false; fn(); }, 240));
  };
  return { pressed, run };
}

/** 短いタップでも凹みが見える最低保持時間（遷移系の凹み160msと揃える） */
export const PRESS_HOLD_MS = 160;

/**
 * 全ボタン共通の凹み保持: pointerdown で凹みクラスを付け、最低
 * PRESS_HOLD_MS の間保持してから戻す。操作自体は遅らせず（clickは通常通り）、
 * 連打時はタイマーを張り直すだけなので妨げない。
 * 遷移系ボタンは既存の凹み160ms→凸→遷移と重なるため見た目は変わらない。
 * prefers-reduced-motion 時は何もしない。
 */
export function installPressHold(): () => void {
  const timers = new WeakMap<HTMLElement, number>();
  const onDown = (e: PointerEvent) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button.tbtn, button.tcard-action');
    if (!el) return;
    el.classList.add('tbtn-pressed-hold');
    const prev = timers.get(el);
    if (prev !== undefined) window.clearTimeout(prev);
    timers.set(el, window.setTimeout(() => {
      el.classList.remove('tbtn-pressed-hold');
      timers.delete(el);
    }, PRESS_HOLD_MS));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button.tbtn, button.tcard-action');
    if (!el) return;
    el.classList.add('tbtn-pressed-hold');
    const prev = timers.get(el);
    if (prev !== undefined) window.clearTimeout(prev);
    timers.set(el, window.setTimeout(() => {
      el.classList.remove('tbtn-pressed-hold');
      timers.delete(el);
    }, PRESS_HOLD_MS));
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onKey, true);
  return () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
  };
}

/** 走査（スキャン）遷移の所要時間。exeの400ms周期より少し短く、操作を塞がない長さ */
export const SCAN_MS = 100;

/** 前画面/次画面のページング切替を走査遷移へ知らせるイベント名 */
const PAGE_SCAN_EVENT = 'tscan-page-change';

/** 画面内の段階切替（団体間調整の1画面目⇔2画面目等）でも走査ラグを出す */
export function triggerScanTransition(): void {
  window.dispatchEvent(new Event(PAGE_SCAN_EVENT));
}

/**
 * 下部帯「メニュー」「レジ」からの離脱ガード。
 * 入力画面（FullScreen）が登録し、入力途中なら破棄確認を挟んでから
 * navigate を実行する。ガードが無い画面ではそのまま遷移する。
 * 戻り値 true = ガードが処理した（呼び出し側は遷移しない）。
 */
export type LeaveGuard = (navigate: () => void) => boolean;
const leaveGuards: LeaveGuard[] = [];
export function registerLeaveGuard(guard: LeaveGuard): () => void {
  leaveGuards.push(guard);
  return () => {
    const i = leaveGuards.indexOf(guard);
    if (i >= 0) leaveGuards.splice(i, 1);
  };
}
export function requestLeave(navigate: () => void): void {
  // 入れ子の全画面すべてに内側から順に離脱を問い合わせる。
  // 未変更の画面は閉じて次のガードへ進み、入力途中の画面は
  // 破棄確認を挟む（破棄を選ぶと残りのガード→遷移先へ進む）。
  // これで下部帯・初期選択がどの深さの画面からでも必ず効く。
  const guards = [...leaveGuards].reverse();
  const step = (i: number): void => {
    if (i >= guards.length) { navigate(); return; }
    if (!guards[i](() => step(i + 1))) step(i + 1);
  };
  step(0);
}

/**
 * 古いディスプレイ風の走査更新: 画面遷移時に旧画面を保持し、
 * 上から下へクリップを進めて新画面を露出する（stepsで帯状に書き換わる）。
 * 旧画面は遷移直前のDOMクローンをオーバーレイ表示するだけで、
 * 新画面の操作は最初から可能（pointer-events:none）。
 * 高速遷移時はオーバーレイを最新分に差し替えて再開する。
 * prefers-reduced-motion 時は無効。
 */
export function ScanTransition(props: {
  screenKey: string;
  children: React.ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const prevCloneRef = useRef<HTMLElement | null>(null);
  const overlayCloneRef = useRef<HTMLElement | null>(null);
  const prevKeyRef = useRef(props.screenKey);
  const markerRef = useRef('');
  const lastCaptureRef = useRef(0);
  const [scanId, setScanId] = useState(0);
  const [scanning, setScanning] = useState(false);

  const reduced = () =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const capture = (force = false) => {
    const node = contentRef.current;
    if (!node) return;
    const now = performance.now();
    if (!force && now - lastCaptureRef.current < 400) return;
    lastCaptureRef.current = now;
    const clone = node.cloneNode(true) as HTMLElement;
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    clone.setAttribute('aria-hidden', 'true');
    clone.setAttribute('inert', '');
    prevCloneRef.current = clone;
  };

  const startScan = () => {
    if (reduced() || !prevCloneRef.current) return;
    overlayCloneRef.current = prevCloneRef.current;
    setScanning(true);
    setScanId((id) => id + 1);
  };

  // screenKey の変化＝画面遷移。描画直後（ペイント前）に旧画面を被せる
  useLayoutEffect(() => {
    if (prevKeyRef.current !== props.screenKey) {
      prevKeyRef.current = props.screenKey;
      startScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.screenKey]);

  // Select置換・入力破棄確認など、screenKey に現れない内部遷移も拾う
  useEffect(() => {
    const node = contentRef.current;
    if (!node) return;
    const markerOf = () => {
      // 入れ子全画面（会計確認内の値引き選択・入力等）の開閉・差し替えも
      // 画面遷移として拾う。最外の全画面は screenKey 側で拾うため除く
      const nested = Array.from(node.querySelectorAll('[data-fullscreen]'))
        .slice(1)
        .map((el) => el.getAttribute('data-fullscreen') ?? '')
        .join('/');
      const parts = [nested];
      if (node.querySelector('.tselect-screen')) parts.push('select');
      if (node.querySelector('[data-scan-screen]')) parts.push('discard');
      return parts.join(':');
    };
    markerRef.current = markerOf();
    const observer = new MutationObserver(() => {
      const marker = markerOf();
      if (marker !== markerRef.current) {
        markerRef.current = marker;
        startScan();
      }
    });
    observer.observe(node, { childList: true, subtree: true });
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 前画面/次画面のページング切替も画面遷移と同じ走査ラグにする。
  // 旧ページのクローンは pointerdown/keydown 時の capture(true) で保持済み。
  // 連打時は最新の旧ページに差し替えて再開するだけなので操作は塞がない。
  useEffect(() => {
    const onPageChange = () => startScan();
    window.addEventListener(PAGE_SCAN_EVENT, onPageChange);
    return () => window.removeEventListener(PAGE_SCAN_EVENT, onPageChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 旧画面クローンを定期更新（遷移直前の状態を保持する）
  useEffect(() => { capture(); });

  // オーバーレイへ旧画面クローンを差し込み、終了後に外す
  useLayoutEffect(() => {
    if (!scanning) return;
    const overlay = overlayRef.current;
    const clone = overlayCloneRef.current;
    if (overlay && clone) {
      overlay.replaceChildren(clone);
    }
    const timer = window.setTimeout(() => setScanning(false), SCAN_MS + 40);
    return () => window.clearTimeout(timer);
  }, [scanning, scanId]);

  return (
    <div
      className="tscan-wrap"
      onPointerDownCapture={() => capture(true)}
      onKeyDownCapture={() => capture(true)}
    >
      <div className="tscan-content" ref={contentRef}>
        {props.children}
      </div>
      {scanning && (
        <>
          <div key={scanId} className="tscan-overlay" ref={overlayRef} aria-hidden="true" />
        </>
      )}
    </div>
  );
}

type Sx = Record<string, unknown>;

const SPACE_KEYS: Record<string, string[]> = {
  p: ['padding'], px: ['paddingLeft', 'paddingRight'], py: ['paddingTop', 'paddingBottom'],
  pt: ['paddingTop'], pb: ['paddingBottom'], pl: ['paddingLeft'], pr: ['paddingRight'],
  m: ['margin'], mx: ['marginLeft', 'marginRight'], my: ['marginTop', 'marginBottom'],
  mt: ['marginTop'], mb: ['marginBottom'], ml: ['marginLeft'], mr: ['marginRight'],
  gap: ['gap'], rowGap: ['rowGap'], columnGap: ['columnGap'],
};
const COLOR_ALIASES: Record<string, string> = {
  'text.primary': '#ffffff', 'text.secondary': '#d6d6d9',
  'error.main': '#ff403c', error: '#ff403c',
  'warning.main': '#fffb3c', warning: '#fffb3c',
  'success.main': '#a9fcc3', success: '#a9fcc3',
  'info.main': '#41fbff', info: '#41fbff',
  'primary.main': '#41fbff', primary: '#41fbff',
  'secondary.main': '#41fbff', secondary: '#41fbff',
  divider: '#98a4b8', inherit: 'inherit',
};

function resolveResponsive(v: unknown): unknown {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if ('xs' in o || 'sm' in o || 'md' in o || 'lg' in o) {
      const w = typeof window !== 'undefined' ? window.innerWidth : 0;
      if (w >= 1200 && 'lg' in o) return o.lg;
      if (w >= 900 && 'md' in o) return o.md;
      if (w >= 600 && 'sm' in o) return o.sm;
      return o.xs;
    }
  }
  return v;
}

/** 旧sx指定（余白は8px単位）を通常のstyleへ変換する */
export function sxToStyle(sx?: Sx): React.CSSProperties {
  if (!sx) return {};
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(sx)) {
    const v = resolveResponsive(raw);
    if (v === undefined || v === null) continue;
    if (SPACE_KEYS[key]) {
      const val = typeof v === 'number' ? v * 8 : v === 'auto' ? 'auto' : v;
      for (const prop of SPACE_KEYS[key]) out[prop] = val;
    } else if (key === 'bgcolor' || key === 'backgroundColor' || key === 'color' || key === 'borderColor') {
      out[key === 'bgcolor' ? 'backgroundColor' : key] =
        typeof v === 'string' ? (COLOR_ALIASES[v] ?? v) : v;
    } else if (key === 'fontWeight') {
      out[key] = 'normal'; // ドット字形に太字が無いため合成太字を避ける
    } else {
      out[key] = v;
    }
  }
  return out as React.CSSProperties;
}

interface CommonProps {
  sx?: Sx;
  style?: React.CSSProperties;
  className?: string;
  children?: React.ReactNode;
  [key: string]: unknown;
}

function mergeStyle(props: CommonProps): React.CSSProperties {
  return { ...sxToStyle(props.sx), ...(props.style ?? {}) };
}

export function Box(props: CommonProps & { component?: string }) {
  const { sx, style, className, children, component, ...rest } = props;
  const Tag = (component ?? 'div') as React.ElementType;
  return (
    <Tag className={className} style={mergeStyle(props)} {...rest}>
      {children}
    </Tag>
  );
}

export function Stack(
  props: CommonProps & {
    direction?: 'row' | 'column';
    spacing?: number;
    alignItems?: string;
    justifyContent?: string;
    flexWrap?: string;
  },
) {
  const { sx, style, className, children, direction, spacing, alignItems, justifyContent, flexWrap, ...rest } = props;
  return (
    <div
      className={className}
      style={{
        display: 'flex',
        flexDirection: direction ?? 'column',
        gap: spacing !== undefined ? spacing * 8 : undefined,
        alignItems, justifyContent, flexWrap: flexWrap as React.CSSProperties['flexWrap'],
        ...mergeStyle(props),
      }}
      {...rest}
    >
      {children}
    </div>
  );
}

const VARIANT_SIZE: Record<string, number> = {
  h4: 32, h5: 32, h6: 16, subtitle1: 16, subtitle2: 16,
  body1: 16, body2: 16, caption: 16, button: 16,
};

export function Typography(
  props: CommonProps & {
    variant?: string; color?: string; gutterBottom?: boolean;
    noWrap?: boolean; component?: string;
  },
) {
  const { sx, style, className, children, variant, color, gutterBottom, noWrap, component, ...rest } = props;
  const Tag = (component ?? 'div') as React.ElementType;
  return (
    <Tag
      className={className}
      style={{
        fontSize: VARIANT_SIZE[variant ?? 'body1'] ?? 16,
        lineHeight: variant === 'h4' || variant === 'h5' ? 1.25 : 1.5,
        color: color ? (COLOR_ALIASES[color] ?? color) : undefined,
        marginBottom: gutterBottom ? 8 : undefined,
        ...(noWrap
          ? { whiteSpace: 'normal' as const, overflow: 'visible', overflowWrap: 'anywhere' as const }
          : {}),
        ...mergeStyle(props),
      }}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export function Button(
  props: CommonProps & {
    variant?: string; color?: string; size?: string; disabled?: boolean;
    fullWidth?: boolean; startIcon?: React.ReactNode;
    onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; type?: string;
  },
) {
  const { sx, style, className, children, variant: _v, color, size, disabled, fullWidth, startIcon, onClick, type, ...rest } = props;
  const { pressed, run } = usePressTransition();
  const immediate = /(tbottom-toggle|tbottom-small|tbtn-immediate)/.test(className ?? '');
  const cls = [
    'tbtn',
    color === 'error' ? 'tbtn-error' : '',
    size === 'small' ? 'tbtn-small' : size === 'large' ? 'tbtn-large' : '',
    fullWidth ? 'tbtn-full' : '',
    pressed ? 'tbtn-pressed' : '',
    className ?? '',
  ].join(' ');
  return (
    <button
      type={(type as 'button' | 'submit') ?? 'button'}
      className={cls}
      style={mergeStyle(props)}
      aria-disabled={disabled || undefined}
      onClick={(e) => {
        if (disabled) return;
        blinkButton(e.currentTarget);
        if (immediate) onClick?.(e);
        else run(() => onClick?.(e));
      }}
      {...rest}
    >
      {startIcon}
      {children}
    </button>
  );
}

export function ButtonBase(props: CommonProps & { onClick?: () => void; disabled?: boolean }) {
  const { sx, style, className, children, onClick, disabled, ...rest } = props;
  return (
    <button
      type="button"
      className={['tbtn', className ?? ''].join(' ')}
      style={mergeStyle(props)}
      onClick={(e) => { if (disabled) return; blinkButton(e.currentTarget); onClick?.(); }}
      aria-disabled={disabled || undefined}
      {...rest}
    >
      {children}
    </button>
  );
}

export function IconButton(
  props: CommonProps & {
    size?: string; disabled?: boolean; color?: string; transition?: boolean;
    onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  },
) {
  const { sx, style, className, children, size, disabled, color: _c, transition, onClick, ...rest } = props;
  const { pressed, run } = usePressTransition();
  return (
    <button
      type="button"
      className={['tbtn', 'ticon-btn', size === 'small' ? 'tbtn-small' : '', pressed ? 'tbtn-pressed' : '', className ?? ''].join(' ')}
      style={mergeStyle(props)}
      aria-disabled={disabled || undefined}
      onClick={(e) => {
        if (disabled) return;
        blinkButton(e.currentTarget);
        if (transition) run(() => onClick?.(e));
        else onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Paper(props: CommonProps & { variant?: string }) {
  const { sx, style, className, children, variant: _v, ...rest } = props;
  return (
    <div className={['tpaper', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </div>
  );
}

export function Card(props: CommonProps & { variant?: string }) {
  const { sx, style, className, children, variant: _v, ...rest } = props;
  return (
    <div className={['tcard', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </div>
  );
}

export function CardActionArea(
  props: CommonProps & { onClick?: () => void; disabled?: boolean },
) {
  const { sx, style, className, children, onClick, disabled, ...rest } = props;
  return (
    <button
      type="button"
      className={['tcard-action', className ?? ''].join(' ')}
      style={mergeStyle(props)}
      onClick={(e) => { if (disabled) return; blinkButton(e.currentTarget); onClick?.(); }}
      aria-disabled={disabled || undefined}
      {...rest}
    >
      {children}
    </button>
  );
}

export function CardContent(props: CommonProps) {
  const { sx, style, className, children, ...rest } = props;
  return (
    <div className={['tcard-content', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </div>
  );
}

export function Alert(
  props: CommonProps & { severity?: string; action?: React.ReactNode; onClick?: () => void },
) {
  const { sx, style, className, children, severity, action, onClick, ...rest } = props;
  return (
    <div
      className={['talert', `talert-${severity ?? 'info'}`, className ?? ''].join(' ')}
      style={mergeStyle(props)}
      onClick={onClick}
      {...rest}
    >
      <div className="talert-body">{children}</div>
      {action}
    </div>
  );
}

/** 画面注記（exe infoLabel: 本文下部・操作段直上、シアン185文字、高さ18、
 *  「※〜して下さい」形式。黒地帯・罫線は付けず地色に直接置く） */
export function ScreenNote(props: CommonProps) {
  const { sx, style, className, children, ...rest } = props;
  return (
    <div className={['tscreen-note', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      <span aria-hidden="true">※</span>{children}
    </div>
  );
}

/** 入力・選択画面の確定案内（全画面統一: 操作段直上の水色注記で
 *  「※入力後、「保存」を押してください」形式。verbは選択後/入力後など） */
export function ConfirmGuide(props: { action: string; verb?: string }) {
  return (
    <ScreenNote>
      {props.verb ?? '入力後'}、「{props.action}」を押してください。
    </ScreenNote>
  );
}

/** 案内設定表の表内注記（表下部・点線区切り。表の行に付随する説明・
 *  エラーは表内、画面全体の案内・警告は操作段直上のScreenNote/Alert） */
export function TableNote(
  props: { severity?: 'info' | 'error' | 'warning' | 'success'; children?: React.ReactNode },
) {
  const sev = props.severity ?? 'info';
  return (
    <div className={sev === 'info' ? 'tsetting-note' : `tsetting-note tsetting-note-${sev}`}>
      {props.children}
    </div>
  );
}

export function Divider(props: CommonProps) {
  const { sx, style, className, ...rest } = props;
  return <hr className={['tdivider', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest} />;
}

export function List(props: CommonProps & { dense?: boolean; disablePadding?: boolean }) {
  const { sx, style, className, children, dense: _d, disablePadding: _p, ...rest } = props;
  return (
    <ul className={['tlist', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </ul>
  );
}

export function ListItem(
  props: CommonProps & { secondaryAction?: React.ReactNode; onClick?: () => void },
) {
  const { sx, style, className, children, secondaryAction, onClick, ...rest } = props;
  return (
    <li
      className={['tlist-item', className ?? ''].join(' ')}
      style={mergeStyle(props)}
      onClick={onClick}
      {...rest}
    >
      {children}
      {secondaryAction}
    </li>
  );
}

export function ListItemText(
  props: CommonProps & { primary?: React.ReactNode; secondary?: React.ReactNode },
) {
  const { sx, style, className, primary, secondary, ...rest } = props;
  return (
    <div className={['tlist-item-main', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      <div>{primary}</div>
      {secondary !== undefined && secondary !== null && secondary !== '' && (
        <div className="tlist-secondary">{secondary}</div>
      )}
    </div>
  );
}

/**
 * トグルボタン（下部帯の消灯防止と同じ挙動）:
 * ONで黄色地＋凹みベベル＋ON表示、OFFで通常面＋OFF表示。押下で即切替。
 * 旧Checkbox/SwitchはFormControlLabelのcloneElementが子のchecked/onChangeを
 * 未指定props（undefined）で上書きし、押しても反応しなかったため廃止した。
 */
export function ToggleButton(
  props: {
    checked?: boolean; disabled?: boolean; label: React.ReactNode;
    onChange?: (checked: boolean) => void; className?: string;
  },
) {
  const on = !!props.checked;
  return (
    <button
      type="button"
      aria-pressed={on}
      className={[on ? 'tbtn ttoggle-btn tbtn-selected' : 'tbtn ttoggle-btn', props.className ?? ''].join(' ')}
      aria-disabled={props.disabled || undefined}
      onClick={() => { if (!props.disabled) props.onChange?.(!on); }}
    >
      <span className="ttoggle-label">{props.label}</span>
    </button>
  );
}

/**
 * SettingScreen内のテンキー「確定」配線用。AmountKeypadに onConfirm が
 * 無い場合は、SettingScreenの設定動作（閉じてonSet）を確定キーで実行する。
 */
const SettingConfirmContext = createContext<{ confirm: () => void; disabled?: boolean } | null>(null);

/**
 * 共通テンキー（2026-12-27 Ogawa指示で全画面統一）:
 * 都営10-300形行先設定（C02AA_T）の数字キー移植（55x48比率・全角数字）で
 * 3列×4行（１-９／左下「訂正」=全消去／中央０／右下「確定」）。
 * 00キー・←キーは無い。確定は遷移系（凹み→戻り→遷移の待ち）、
 * 数字入力は即時。配置はCSS側（スマホ中央、タブレット/PC右寄せ、下寄せ）。
 */
export function TenKey(
  props: {
    disabled?: boolean;
    confirmDisabled?: boolean;
    ariaLabel?: string;
    onDigit: (d: string) => void;
    onClear: () => void;
    onConfirm?: () => void;
  },
) {
  const press = usePressTransition();
  const keys: { text: string; aria: string; act: () => void; cls?: string; disabled?: boolean }[] = [
    ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => ({
      text: '０１２３４５６７８９'[Number(d)], aria: d, act: () => props.onDigit(d),
    })),
    { text: '訂正', aria: '訂正（入力クリア）', act: props.onClear, cls: 'tdkey-fn' },
    { text: '０', aria: '0', act: () => props.onDigit('0') },
    {
      text: '確定', aria: '確定',
      act: () => { if (props.onConfirm) press.run(props.onConfirm); },
      cls: ['tdkey-fn', props.confirmDisabled ? '' : 'tbtn-set-blink', press.pressed ? 'tbtn-pressed' : ''].join(' '),
      disabled: props.confirmDisabled,
    },
  ];
  return (
    <div className="ttenkey" role="group" aria-label={props.ariaLabel ?? 'テンキー'}>
      {keys.map((k) => (
        <button
          key={k.text}
          type="button"
          className={['tbtn', 'tkey', 'tdkey', k.cls ?? ''].join(' ')}
          aria-label={k.aria}
          aria-disabled={props.disabled || k.disabled || undefined}
          onClick={() => { if (!props.disabled && !k.disabled) k.act(); }}
        >
          {k.text}
        </button>
      ))}
    </div>
  );
}

/**
 * 金額・数量等の数値入力（値欄＋共通テンキー）。
 * 値欄は黄色地（C02AA_Tの入力値欄）。確定キーは画面側の
 * 設定/次へ動作（onConfirm）と同等で、操作段のボタンも併存する。
 */
export function AmountKeypad(
  props: {
    label: string; value: number; disabled?: boolean;
    /** 値欄の単位（省略時は円。在庫数などは「点」） */
    unit?: string;
    /** 値欄の表示形式（省略時は3桁区切り。日付など） */
    formatValue?: (value: number) => string;
    onChange: (value: number) => void;
    onConfirm?: () => void;
    confirmDisabled?: boolean;
    /** 値欄脇に−／＋増減ボタンを出す（数量設定用。表示は値欄1箇所） */
    onStep?: (delta: number) => void;
  },
) {
  const settingConfirm = useContext(SettingConfirmContext);
  // 開いた直後の初回数字入力は初期値を置換する（数量1で2→12になる問題の修正）。
  // −/+等の外部変更が先に来たら通常編集状態へ移る。
  const freshRef = useRef(true);
  const lastRef = useRef(props.value);
  useEffect(() => {
    if (props.value !== lastRef.current) { freshRef.current = false; lastRef.current = props.value; }
  });
  const append = (digits: string) => {
    const next = keypadNextValue(props.value, digits, freshRef.current);
    if (next !== null) { freshRef.current = false; lastRef.current = next; props.onChange(next); }
  };
  return (
    <div className="tkeypad">
      <div className={props.onStep ? 'tkeypad-panel tkeypad-panel-step' : 'tkeypad-panel'}>
        <span className="tkeypad-label">{props.label}</span>
        {props.onStep && <span className="tkeypad-step-spacer" />}
        {props.onStep && (
          <IconButton
            size="small"
            className="tkeypad-step"
            aria-label={`${props.label}を1${props.unit ?? ''}減らす`}
            disabled={props.disabled || props.value <= 0}
            onClick={() => { freshRef.current = false; props.onStep?.(-1); }}
          >
            <RemoveIcon />
          </IconButton>
        )}
        <span className="tkeypad-value" aria-label={`${props.label} ${props.value}${props.unit ?? '円'}`}>
          {props.formatValue ? props.formatValue(props.value) : fwDigits(props.value.toLocaleString())}{props.unit ?? '円'}
        </span>
        {props.onStep && (
          <IconButton
            size="small"
            className="tkeypad-step"
            aria-label={`${props.label}を1${props.unit ?? ''}増やす`}
            disabled={props.disabled}
            onClick={() => { freshRef.current = false; props.onStep?.(1); }}
          >
            <AddIcon />
          </IconButton>
        )}
      </div>
      <TenKey
        disabled={props.disabled}
        confirmDisabled={props.confirmDisabled ?? (props.onConfirm ? undefined : settingConfirm?.disabled)}
        ariaLabel={`${props.label}テンキー`}
        onDigit={append}
        onClear={() => { freshRef.current = false; lastRef.current = 0; props.onChange(0); }}
        onConfirm={props.onConfirm ?? settingConfirm?.confirm}
      />
    </div>
  );
}
export function FormControl(
  props: CommonProps & { fullWidth?: boolean; size?: string; disabled?: boolean },
) {
  const { sx, style, className, children, fullWidth, size: _s, disabled, ...rest } = props;
  return (
    <div
      className={className}
      // exeの無効表示は通常表示と同じため、半透明化しない
      style={{ width: fullWidth ? '100%' : undefined, ...mergeStyle(props) }}
      data-disabled={disabled || undefined}
      {...rest}
    >
      {children}
    </div>
  );
}

export function InputLabel(props: CommonProps) {
  const { sx, style, className, children, ...rest } = props;
  return (
    <span className={['tfield-label', className ?? ''].join(' ')} style={mergeStyle(props)} {...rest}>
      {children}
    </span>
  );
}

export function TextField(
  props: CommonProps & {
    label?: string; value?: string | number; type?: string; size?: string;
    variant?: string; error?: boolean; helperText?: string; autoFocus?: boolean;
    disabled?: boolean; fullWidth?: boolean;
    inputProps?: Record<string, unknown>;
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  },
) {
  const {
    sx, style, className, label, value, type, size, variant, error, helperText,
    autoFocus, disabled, fullWidth: _fw, inputProps, onChange, onKeyDown, ...rest
  } = props;
  const { style: inputStyle, ...restInputProps } = inputProps ?? {};
  return (
    <label
      className={[
        'tfield',
        size === 'small' ? 'tfield-small' : '',
        variant === 'standard' ? 'tfield-standard' : '',
        error ? 'tfield-error' : '',
        className ?? '',
      ].join(' ')}
      style={mergeStyle(props)}
      {...rest}
    >
      {label && <span className="tfield-label">{label}</span>}
      <input
        className="tfield-input"
        type={type ?? 'text'}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        disabled={disabled}
        style={inputStyle as React.CSSProperties}
        {...restInputProps}
      />
      {helperText && <span className="tfield-helper">{helperText}</span>}
    </label>
  );
}

export function MenuItem(props: { value: string; children?: React.ReactNode }) {
  return <>{props.children}</>;
}

// Select置換の選択画面が開いている間は、ブラウザの戻るを
// 「選択画面を閉じて入力画面へ戻る」として消費する。
// 入力画面（FullScreen）側はこのフラグを見て、同じpopstateで
// 入力画面ごと閉じてしまわないようにする。
let openSelectScreens = 0;
export function isSelectScreenOpen(): boolean {
  return openSelectScreens > 0;
}
let selectScreenSeq = 0;


/** 案内設定風の設定行（exe C07AA_T 10-300形3次車「案内設定」:
 * 黒地白罫の1つの表の行。左セルは110幅パネル内の105x46青ベベル
 * ラベルボタン、右セルは値表示欄。ラベルボタンを押すと入力画面へ
 * 遷移する。extra は値セル内の副セル（増減UI・トグルなど）。
 * 無効時も凹み＋音だけは出る。 */
export function SettingRow(
  props: {
    label: string; value: React.ReactNode; disabled?: boolean;
    extra?: React.ReactNode; ariaLabel?: string;
    /** 値をテキスト省略表示にせずそのまま置く（トグル群など） */
    rawValue?: boolean;
    /** exe splitPanel（点線区切り）をこの行の上に入れる */
    separator?: boolean;
    onOpen: () => void;
  },
) {
  const press = usePressTransition();
  return (
    <div className={props.separator ? 'tsetting-row tsetting-separator' : 'tsetting-row'}>
      <div className="tsetting-btncell">
        <button
          type="button"
          className={press.pressed ? 'tbtn tsetting-label tbtn-pressed' : 'tbtn tsetting-label'}
          aria-disabled={props.disabled || undefined}
          aria-label={props.ariaLabel ?? `${props.label}を設定`}
          style={props.label.length >= 9 ? { fontSize: 12, letterSpacing: -1 }
            : props.label.length >= 8 ? { fontSize: 13, letterSpacing: -1 } : undefined}
          onClick={() => { if (!props.disabled) press.run(props.onOpen); }}
        >
          {props.label}
        </button>
      </div>
      <div className="tsetting-value">
        <div className="tsetting-value-inner">
          {props.rawValue
            ? props.value
            : <span className="tsetting-value-text">{props.value}</span>}
          {props.extra}
        </div>
      </div>
    </div>
  );
}

/** 設定行から開く全画面の入力画面（Select置換・価格設定と同方式:
 * 上下帯はそのまま、画面コード＋平体タイトル、走査ラグ、
 * ブラウザの戻るで元のフォームへ戻る）。設定で反映、戻るで変更なし。
 * 設定ボタンは有効時のみ点滅誘導（無効時は凹み＋音のみ）。 */
export function SettingScreen(
  props: {
    code?: string; title: string; setDisabled?: boolean;
    note?: string; bodyClassName?: string;
    actionsLeft?: React.ReactNode;
    onClose: () => void; onSet: () => void;
    onKeyDown?: (e: KeyboardEvent) => void;
    children?: React.ReactNode;
  },
) {
  const press = usePressTransition();
  const [pressKey, setPressKey] = useState('');
  const idRef = useRef(0);
  const closedRef = useRef(false);
  const close = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    const s = window.history.state as { timsId?: number } | null;
    if (s?.timsId === idRef.current) {
      window.history.replaceState({ timsConsumed: true }, '');
    }
    props.onClose();
  };
  useEffect(() => {
    openSelectScreens += 1;
    idRef.current = -(++selectScreenSeq);
    window.history.pushState(
      { timsScreen: 'SETTING', timsId: idRef.current },
      '',
    );
    const onPop = () => {
      if (closedRef.current) return;
      closedRef.current = true;
      props.onClose();
    };
    window.addEventListener('popstate', onPop);
    const onKey = props.onKeyDown;
    if (onKey) window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (onKey) window.removeEventListener('keydown', onKey);
      openSelectScreens -= 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="tselect-screen" role="dialog" aria-label={props.title}>
      <div className="tselect-title-row">
        <span className="tselect-code" data-halfwidth>{props.code ?? 'C07AB'}</span>
        <span className="ttitle">{props.title}</span>
      </div>
      <div className={['tsetting-screen-body', props.bodyClassName ?? ''].join(' ')}>
        <SettingConfirmContext.Provider
          value={{
            confirm: () => { if (!props.setDisabled) { close(); props.onSet(); } },
            disabled: props.setDisabled,
          }}
        >
          {props.children}
        </SettingConfirmContext.Provider>
      </div>
      {props.note && <ScreenNote>{props.note}</ScreenNote>}
      <ConfirmGuide action="設定" />
      <div className="toperation-row">
        <button
          type="button"
          className={press.pressed && pressKey === 'back' ? 'tbtn tbtn-pressed' : 'tbtn'}
          onClick={() => { setPressKey('back'); press.run(close); }}
        >
          戻る
        </button>
        {props.actionsLeft}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className={[
            'tbtn',
            props.setDisabled ? '' : 'tbtn-set-blink',
            press.pressed && pressKey === 'set' ? 'tbtn-pressed' : '',
          ].join(' ')}
          aria-disabled={props.setDisabled || undefined}
          onClick={() => {
            if (props.setDisabled) return;
            setPressKey('set');
            press.run(() => {
              close();
              props.onSet();
            });
          }}
        >
          設定
        </button>
      </div>
    </div>
  );
}

/** 選択はドロップダウンではなく全画面の選択画面で行う（TIMS方式）。
 * シェル内（上部帯と下部黒帯の間）に画面コード＋平体タイトル付きで出し、
 * 選択肢はexeの選択画面同様ベベルボタンの格子、選択中は黄色地凹み。
 * 開くときに履歴へ1段積み、ブラウザの戻る／戻るボタン／設定のいずれでも
 * 元の入力画面へ戻る（履歴管理はFullScreenと同じ消費済み印方式）。 */
export function Select(
  props: {
    label?: string; value: string; disabled?: boolean; code?: string;
    /** 選択画面のタイトル（省略時はlabel。ユーザー選択は全て「ユーザー選択」に統一） */
    title?: string;
    onChange?: (e: { target: { value: string } }) => void;
    children?: React.ReactNode;
    /** 複数選択（トグル式・最低1つ）。values / onChangeMultiple と併用 */
    multiple?: boolean;
    values?: string[];
    onChangeMultiple?: (values: string[]) => void;
    /** 選択画面の下部（操作段の上）に出す水色注記（※は自動付与） */
    note?: string;
    /** 指定時は閉状態を案内設定風の設定行（ラベルボタン＋値欄）で表示 */
    settingLabel?: string;
    /** 設定行表示時に点線区切り（exe splitPanel）を上に入れる */
    separator?: boolean;
  },
) {
  const [open, setOpen] = useState(false);
  // 単一選択: undefined=未操作（現在値を表示）/ null=再押下で解除 / 文字列=選択中
  const [pending, setPending] = useState<string | null | undefined>(undefined);
  const [pendingMulti, setPendingMulti] = useState<string[]>([]);
  const press = usePressTransition();
  const [pressKey, setPressKey] = useState('');
  const items = React.Children.toArray(props.children)
    .filter((c): c is React.ReactElement<{ value: string; children?: React.ReactNode }> =>
      React.isValidElement(c))
    .map((c) => ({ value: c.props.value, label: c.props.children }));
  const current = items.find((i) => i.value === props.value);
  const multiValues = props.values ?? [];
  const closedLabel = props.multiple
    ? multiValues
        .map((v) => items.find((i) => i.value === v)?.label ?? v)
        .join('・')
    : current?.label ?? props.value;
  const setDisabled = props.multiple
    ? pendingMulti.length === 0
    : pending === null || pending === undefined;
  const pager = usePager(items.length, (w) => (w >= 600 ? 72 : 62), {
    gap: 8,
    columns: (w) => (w >= 600 ? 2 : 1),
    reservedHeight: 24,
  });
  const selectIdRef = useRef(0);
  // ボタンで閉じる場合は履歴を戻さず、自分のエントリに消費済みの印を付ける
  const closeSelect = () => {
    const s = window.history.state as { timsId?: number } | null;
    if (s?.timsId === selectIdRef.current) {
      window.history.replaceState({ timsConsumed: true }, '');
    }
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    openSelectScreens += 1;
    // FullScreen側のtimsIdと衝突しないよう負のIDを使う
    selectIdRef.current = -(++selectScreenSeq);
    window.history.pushState(
      { timsScreen: 'SELECT', timsId: selectIdRef.current },
      '',
    );
    const onPop = () => {
      // ブラウザの戻る = 選択画面だけ閉じて入力画面へ戻る
      setOpen(false);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      openSelectScreens -= 1;
    };
  }, [open ]);
  if (open) {
    return (
      <div className="tselect-screen" role="dialog" aria-label={props.title ?? props.label}>
        <div className="tselect-title-row">
          <span className="tselect-code" data-halfwidth>{props.code ?? 'C07AA'}</span>
          <span className="ttitle">{props.title ?? props.label ?? '選択'}</span>
        </div>
        <div className="tselect-screen-body" ref={pager.ref}>
          <div className="tselect-grid">
            {items.slice(pager.start, pager.end).map((i) => {
              const selected = props.multiple
                ? pendingMulti.includes(i.value)
                : i.value === (pending === undefined ? props.value : pending);
              return (
                <button
                  key={i.value}
                  type="button"
                  className={['tbtn', 'tselect-item', selected ? 'tbtn-selected' : ''].join(' ')}
                  aria-pressed={selected}
                  onClick={() => {
                    if (props.multiple) {
                      // もう一度押したら選択解除
                      setPendingMulti((prev) =>
                        prev.includes(i.value)
                          ? prev.filter((v) => v !== i.value)
                          : [...prev, i.value],
                      );
                    } else {
                      // 選択中をもう一度押したら選択解除
                      setPending((prev) => {
                        const cur = prev === undefined ? props.value : prev;
                        return cur === i.value
                          ? null
                          : i.value;
                      });
                    }
                  }}
                >
                  {i.label}
                </button>
              );
            })}
          </div>
        </div>
        {props.note && <ScreenNote>{props.note}</ScreenNote>}
        <ConfirmGuide verb="選択後" action="設定" />
        <div className="toperation-row">
          <button
            type="button"
            className={press.pressed && pressKey === 'back' ? 'tbtn tbtn-pressed' : 'tbtn'}
            onClick={() => { setPressKey('back'); press.run(closeSelect); }}
          >
            戻る
          </button>
          <PageNav pager={pager} />
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className={[
              'tbtn',
              setDisabled ? '' : 'tbtn-set-blink',
              press.pressed && pressKey === 'set' ? 'tbtn-pressed' : '',
            ].join(' ')}
            aria-disabled={setDisabled || undefined}
            onClick={() => {
              if (setDisabled) return;
              setPressKey('set');
              press.run(() => {
                closeSelect();
                if (props.multiple) {
                  if (pendingMulti.length > 0) {
                    props.onChangeMultiple?.(pendingMulti);
                  }
                } else if (pending !== null && pending !== undefined) {
                  props.onChange?.({ target: { value: pending } });
                }
              });
            }}
          >
            設定
          </button>
        </div>
      </div>
    );
  }
  const openSelect = () => {
    setPending(undefined);
    setPendingMulti([...multiValues]);
    setOpen(true);
  };
  if (props.settingLabel) {
    return (
      <SettingRow
        label={props.settingLabel}
        value={closedLabel}
        disabled={props.disabled}
        separator={props.separator}
        onOpen={openSelect}
      />
    );
  }
  return (
    <button
      type="button"
      className={press.pressed ? 'tbtn tselect-btn tbtn-pressed' : 'tbtn tselect-btn'}
      aria-disabled={props.disabled || undefined}
      onClick={() => { if (!props.disabled) press.run(openSelect); }}
    >
      <span>{closedLabel}</span>
      <span aria-hidden="true">▼</span>
    </button>
  );
}

/** 商品価格欄: ボタン状表示を押すと全画面テンキー画面が出る
 * （exe案内設定の女性専用車・10-300形行先設定の挙動）。
 * Select置換画面と同方式（画面コード＋平体タイトル、走査ラグ、
 * ブラウザの戻るで入力画面へ）。設定で反映、戻るで変更なし。
 * 0円可、上限はAmountKeypadの8桁。 */
export function PriceField(
  props: {
    label: string; value: number; code?: string;
    /** テンキー画面のタイトル（省略時はlabel） */
    title?: string;
    /** 無効時はテンキーを開かない（凹み＋音のみ） */
    disabled?: boolean;
    /** 値欄の表示（省略時は「○○円」。無料配布時など） */
    displayValue?: string;
    /** 値セル内の副セル（無料配布トグルなど） */
    extra?: React.ReactNode;
    onChange: (value: number) => void;
  },
) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(props.value);
  const freshRef = useRef(true);
  const press = usePressTransition();
  const [pressKey, setPressKey] = useState('');
  const idRef = useRef(0);
  const close = () => {
    const s = window.history.state as { timsId?: number } | null;
    if (s?.timsId === idRef.current) {
      window.history.replaceState({ timsConsumed: true }, '');
    }
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    freshRef.current = true;
    openSelectScreens += 1;
    idRef.current = -(++selectScreenSeq);
    window.history.pushState(
      { timsScreen: 'PRICE', timsId: idRef.current },
      '',
    );
    const onPop = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        const fresh = freshRef.current; freshRef.current = false;
        setPending((v) => keypadNextValue(v, e.key, fresh) ?? v);
      } else if (e.key === 'Backspace') {
        freshRef.current = false;
        setPending((v) => Math.trunc(v / 10));
      }
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
      openSelectScreens -= 1;
    };
  }, [open ]);
  if (open) {
    return (
      <div className="tselect-screen" role="dialog" aria-label={props.title ?? props.label}>
        <div className="tselect-title-row">
          <span className="tselect-code" data-halfwidth>{props.code ?? 'C07AB'}</span>
          <span className="ttitle">{props.title ?? props.label}</span>
        </div>
        <div className="tprice-keypad-body">
          <AmountKeypad label={props.label} value={pending} onChange={setPending} onConfirm={() => { close(); props.onChange(pending); }} />
        </div>
        <ConfirmGuide action="設定" />
        <div className="toperation-row">
          <button
            type="button"
            className={press.pressed && pressKey === 'back' ? 'tbtn tbtn-pressed' : 'tbtn'}
            onClick={() => { setPressKey('back'); press.run(close); }}
          >
            戻る
          </button>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className={[
              'tbtn tbtn-set-blink',
              press.pressed && pressKey === 'set' ? 'tbtn-pressed' : '',
            ].join(' ')}
            onClick={() => {
              setPressKey('set');
              press.run(() => {
                close();
                props.onChange(pending);
              });
            }}
          >
            設定
          </button>
        </div>
      </div>
    );
  }
  return (
    <SettingRow
      label={props.label}
      value={props.displayValue ?? `${fwDigits(props.value.toLocaleString())}円`}
      disabled={props.disabled}
      extra={props.extra}
      ariaLabel={props.disabled
        ? `${props.label} ${props.displayValue ?? `${fwDigits(props.value.toLocaleString())}円`}`
        : `${props.label} ${fwDigits(props.value.toLocaleString())}円。押してテンキーで変更`}
      onOpen={() => {
        setPending(props.value);
        setOpen(true);
      }}
    />
  );
}

/** 名称・メモ等のテキスト項目: 案内設定風の設定行（ラベルボタン＋値欄）から
 * 全画面の入力画面へ遷移する。設定で反映、戻るで変更なし。
 * validate はエラーメッセージ（空文字=可）を返し、エラー時は設定無効。 */
export function TextSettingField(
  props: {
    label: string; value: string; code?: string;
    /** 入力画面のタイトル（省略時は「<label>設定」） */
    title?: string;
    /** 入力欄のラベル（省略時はlabel） */
    fieldLabel?: string;
    /** 値が空のときの値欄表示 */
    emptyText?: string;
    /** 空文字での設定を許す（メモ等） */
    allowEmpty?: boolean;
    separator?: boolean;
    extra?: React.ReactNode;
    note?: string;
    validate?: (value: string) => string;
    onChange: (value: string) => void;
  },
) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(props.value);
  const error = props.validate ? props.validate(pending) : '';
  const setDisabled =
    error !== '' || (!props.allowEmpty && pending.trim() === '');
  return (
    <>
      <SettingRow
        label={props.label}
        value={props.value.trim() !== '' ? props.value : (props.emptyText ?? '（未入力）')}
        separator={props.separator}
        extra={props.extra}
        onOpen={() => {
          setPending(props.value);
          setOpen(true);
        }}
      />
      {open && (
        <SettingScreen
          code={props.code}
          title={props.title ?? `${props.label}設定`}
          setDisabled={setDisabled}
          note={props.note}
          onClose={() => setOpen(false)}
          onSet={() => props.onChange(pending.trim())}
        >
          <TextField
            label={props.fieldLabel ?? props.label}
            value={pending}
            autoFocus
            error={error !== ''}
            helperText={error || undefined}
            onChange={(e) => setPending(e.target.value)}
          />
        </SettingScreen>
      )}
    </>
  );
}

/** 日付項目: 設定行から全画面テンキーでYYYYMMDDの8桁入力
 * （exe行先設定の数字入力の挙動）。実在する日付のみ設定可。 */
export function DateSettingField(
  props: {
    label: string; value: string; code?: string;
    separator?: boolean;
    onChange: (value: string) => void;
  },
) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState('');
  const freshRef = useRef(true);
  const parsed = (() => {
    if (!/^\d{8}$/.test(pending)) return null;
    const y = Number(pending.slice(0, 4));
    const m = Number(pending.slice(4, 6));
    const d = Number(pending.slice(6, 8));
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 ||
      dt.getUTCDate() !== d
    ) return null;
    return { y, m, d };
  })();
  const formatDigits = (v: number) => {
    const digits = v === 0 ? '' : String(v);
    if (digits.length <= 4) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
  };
  return (
    <>
      <SettingRow
        label={props.label}
        value={props.value ? props.value : '（未入力）'}
        separator={props.separator}
        onOpen={() => {
          setPending(props.value.replace(/-/g, ''));
          freshRef.current = true;
          setOpen(true);
        }}
      />
      {open && (
        <SettingScreen
          code={props.code}
          title={`${props.label}設定`}
          bodyClassName="tprice-keypad-body"
          setDisabled={parsed === null}
          note={
            parsed
              ? `${parsed.y}年${parsed.m}月${parsed.d}日に設定します`
              : 'YYYYMMDDの8桁で入力してください（例: 20261231）'
          }
          onClose={() => setOpen(false)}
          onSet={() => {
            if (parsed) {
              props.onChange(
                `${pending.slice(0, 4)}-${pending.slice(4, 6)}-${pending.slice(6, 8)}`,
              );
            }
          }}
          onKeyDown={(e) => {
            if (/^[0-9]$/.test(e.key)) {
              if (freshRef.current) { freshRef.current = false; setPending(e.key); }
              else setPending((v) => (v.length < 8 ? v + e.key : v));
            } else if (e.key === 'Backspace') {
              freshRef.current = false;
              setPending((v) => v.slice(0, -1));
            }
          }}
        >
          <AmountKeypad
            label={`${props.label}（YYYYMMDD）`}
            unit=""
            value={Number(pending || 0)}
            formatValue={formatDigits}
            onChange={(v) => setPending(v === 0 ? '' : String(v).slice(0, 8))}
          />
        </SettingScreen>
      )}
    </>
  );
}

export function Tooltip(props: { title?: string; children?: React.ReactNode }) {
  return <span title={props.title}>{props.children}</span>;
}

export function CircularProgress(props: { size?: number }) {
  return (
    <span
      className="tprogress"
      role="progressbar"
      aria-label="読み込み中"
      style={props.size ? { width: props.size, height: props.size } : undefined}
    />
  );
}

export function Grid(
  props: CommonProps & {
    container?: boolean; spacing?: number;
    size?: number | { xs?: number; sm?: number; md?: number; lg?: number };
  },
) {
  const { sx, style, className, children, container, spacing, size, ...rest } = props;
  if (container) {
    return (
      <div
        className={['tgrid', className ?? ''].join(' ')}
        style={{
          margin: spacing ? -spacing * 4 : undefined,
          ...mergeStyle(props),
        }}
        {...rest}
      >
        {React.Children.map(children, (child) =>
          React.isValidElement(child)
            ? React.cloneElement(child as React.ReactElement<Record<string, unknown>>, {
                __gridSpacing: spacing,
              })
            : child,
        )}
      </div>
    );
  }
  const sizes = typeof size === 'number' ? { xs: size } : (size ?? {});
  const pct = (n?: number) => (n === undefined ? undefined : `${(n / 12) * 100}%`);
  const spacingPad = (props as Record<string, unknown>).__gridSpacing as number | undefined;
  return (
    <div
      className={['tgrid-item', className ?? ''].join(' ')}
      style={
        {
          '--xs': pct(sizes.xs) ?? '100%',
          '--sm': pct(sizes.sm),
          '--md': pct(sizes.md),
          '--lg': pct(sizes.lg),
          padding: spacingPad ? spacingPad * 4 : undefined,
          ...mergeStyle(props),
        } as React.CSSProperties
      }
      {...rest}
    >
      {children}
    </div>
  );
}

/** 旧useMediaQuery相当 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches,
  );
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

// ---- アイコン代替（文字のみ） ----
function Glyph(props: { text: string; sx?: Sx }) {
  return <span style={{ lineHeight: 1, ...sxToStyle(props.sx) }} aria-hidden="true">{props.text}</span>;
}
export const AddIcon = (p: { sx?: Sx }) => <Glyph text="＋" sx={p.sx} />;
export const RemoveIcon = (p: { sx?: Sx }) => <Glyph text="−" sx={p.sx} />;
export const EditIcon = (p: { sx?: Sx }) => <Glyph text="編集" sx={p.sx} />;
export const PersonAddIcon = (p: { sx?: Sx }) => <Glyph text="＋" sx={p.sx} />;
export const ArrowBackIcon = (p: { sx?: Sx }) => <Glyph text="←" sx={p.sx} />;
export const ShoppingCartIcon = (p: { sx?: Sx }) => <Glyph text="カート" sx={p.sx} />;
export const ManageAccountsIcon = (p: { sx?: Sx }) => <Glyph text="管理" sx={p.sx} />;
export const ScreenLockPortraitIcon = (p: { sx?: Sx; color?: string }) => (
  <Glyph text="消灯防止" sx={p.sx} />
);
export const VolumeUpIcon = (p: { sx?: Sx }) => <Glyph text="音ON" sx={p.sx} />;
export const VolumeOffIcon = (p: { sx?: Sx }) => <Glyph text="音OFF" sx={p.sx} />;
export const DeleteIcon = (p: { sx?: Sx }) => <Glyph text="削除" sx={p.sx} />;
export const DownloadIcon = (p: { sx?: Sx }) => <Glyph text="↓" sx={p.sx} />;

/**
 * ページング（exe MainPanel の previousButton/nextButton 105x46 が
 * 操作段右側 (460,389)/(565,389) に並ぶ方式）。
 * 一覧はスクロールさせず、表示域の縦幅から1ページの行数を決めて
 * 「前画面/次画面」で送る。ページ表示は n/m。
 */
export interface Pager {
  ref: React.RefCallback<HTMLDivElement>;
  page: number;
  pageCount: number;
  pageSize: number;
  start: number;
  end: number;
  width: number;
  height: number;
  prev: () => void;
  next: () => void;
  setPage: (p: number) => void;
}

export function usePager(
  count: number,
  rowHeight: number | ((width: number) => number),
  opts?: {
    gap?: number;
    /** 列数。表示域の横幅から決める場合は関数 */
    columns?: number | ((width: number) => number);
    /** 見出し行など、行以外で消費する縦幅 */
    reservedHeight?: number;
  },
): Pager {
  // callback ref: 条件付きマウントでも実測が始まり、注記・警告の出現で
  // 一覧域が縮んだ場合もResizeObserverが追随して1ページ行数を減らす
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const ref = React.useCallback((node: HTMLDivElement | null) => setEl(node), []);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [page, setPageState] = useState(0);
  useEffect(() => {
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize((s) =>
        Math.abs(s.width - r.width) < 1 && Math.abs(s.height - r.height) < 1
          ? s
          : { width: r.width, height: r.height },
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  const gap = opts?.gap ?? 0;
  const columns =
    typeof opts?.columns === 'function'
      ? Math.max(1, opts.columns(size.width))
      : Math.max(1, opts?.columns ?? 1);
  const usable = Math.max(0, size.height - (opts?.reservedHeight ?? 0));
  const rh = typeof rowHeight === 'function' ? rowHeight(size.width) : rowHeight;
  // 初回測定前は画面高から概算（測定後に即補正される）
  const rows =
    size.height > 0
      ? Math.max(1, Math.floor((usable + gap) / (rh + gap)))
      : Math.max(1, Math.floor((window.innerHeight * 0.45) / (rh + gap)));
  const pageSize = rows * columns;
  const pageCount = Math.max(1, Math.ceil(count / pageSize));
  const clamped = Math.min(page, pageCount - 1);
  useEffect(() => {
    if (page !== clamped) setPageState(clamped);
  }, [page, clamped]);
  return {
    ref,
    page: clamped,
    pageCount,
    pageSize,
    start: clamped * pageSize,
    end: Math.min(count, (clamped + 1) * pageSize),
    width: size.width,
    height: size.height,
    prev: () => setPageState((p) => Math.max(0, p - 1)),
    next: () => setPageState((p) => Math.min(pageCount - 1, p + 1)),
    setPage: (p: number) => setPageState(Math.min(Math.max(0, p), pageCount - 1)),
  };
}

/** 前画面/次画面ボタン＋ページ表示（操作段に置く。端では無効=通常面のまま）。
 *  ページが実際に変わる時だけ走査ラグを発火する（端では無効なので発火しない） */
export function PageNav(props: { pager: Pager }) {
  const { pager } = props;
  const press = usePressTransition();
  const [pressKey, setPressKey] = useState('');
  // ページングも画面遷移として、凹み→戻り→切替の待ちと走査ラグを適用する
  const go = (move: () => void, key: string) => () => {
    setPressKey(key);
    press.run(() => {
      move();
      window.dispatchEvent(new Event(PAGE_SCAN_EVENT));
    });
  };
  return (
    <span className="tpage-nav">
      <span className="tpage-indicator" aria-label={`${pager.pageCount}ページ中${pager.page + 1}ページ`}>
        {pager.page + 1}/{pager.pageCount}
      </span>
      <button
        type="button"
        className={press.pressed && pressKey === 'prev' ? 'tbtn tpage-btn tbtn-pressed' : 'tbtn tpage-btn'}
        aria-disabled={pager.page <= 0 || undefined}
        onClick={() => { if (pager.page > 0) go(pager.prev, 'prev')(); }}
      >
        前画面
      </button>
      <button
        type="button"
        className={press.pressed && pressKey === 'next' ? 'tbtn tpage-btn tbtn-pressed' : 'tbtn tpage-btn'}
        aria-disabled={pager.page >= pager.pageCount - 1 || undefined}
        onClick={() => { if (pager.page < pager.pageCount - 1) go(pager.next, 'next')(); }}
      >
        次画面
      </button>
    </span>
  );
}


/**
 * 画面表示の英数字を全て全角にする（画面コードはdata-halfwidthで半角維持。2026-12-27 Ogawa指示）。
 * 金額等の共通整形（yen/fwDigits）を通らない個別表示（数量・時刻・画面コード・
 * 注記中の数字・名称中の数字等）の漏れを防ぐため、表示テキストノードを
 * MutationObserverで一括変換する。入力欄・接続コード（textarea）・URLを含む
 * テキスト・data-halfwidth指定要素は対象外で、保存値やCSVには影響しない。
 */
export function installFullWidthDigits(root: HTMLElement): void {
  const skipTags = new Set(['TEXTAREA', 'INPUT', 'SELECT', 'SCRIPT', 'STYLE']);
  const convertNode = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement;
      if (!parent || skipTags.has(parent.tagName)) return;
      if (parent.closest('[data-halfwidth]')) return;
      const text = node.nodeValue ?? '';
      if (!/[0-9A-Za-z]/.test(text) || /https?:\/\//.test(text)) return;
      node.nodeValue = fwDigits(text);
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (skipTags.has(el.tagName) || el.hasAttribute('data-halfwidth')) return;
      el.childNodes.forEach(convertNode);
    }
  };
  convertNode(root);
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'characterData') convertNode(m.target);
      m.addedNodes.forEach(convertNode);
    }
  });
  observer.observe(root, { childList: true, characterData: true, subtree: true });
}
