import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n.jsx';
import { Icon } from './ui.jsx';

/* ============================================================
   DataPOS_Lite-style shared primitives.
   Everything is prop-driven — no screen names, no hardcoded copy.
   ============================================================ */

/** Soft-3D tactile chip (44dp) with a semantic tone.
 *  tone: sort | filter | view | page | excel | scan | summary | more | add */
export function Chip3D({
  tone, icon, label, badge, selected, onClick, title, className = '', iconOnly = false, children,
}) {
  const cls = [
    'dchip',
    iconOnly ? 'icon-only' : '',
    selected ? 'on' : '',
    className,
  ].filter(Boolean).join(' ');
  return (
    <button
      type="button"
      className={cls}
      data-tone={tone}
      onClick={onClick}
      title={title || label}
      aria-label={title || label}
      aria-pressed={selected === undefined ? undefined : !!selected}
    >
      {icon && <Icon name={icon} size={17} />}
      {!iconOnly && label && <span className="dchip-label">{label}</span>}
      {typeof badge === 'number' && badge > 0 && <span className="dchip-badge">{badge}</span>}
      {children}
    </button>
  );
}

/** Icon-only summary toggle for toolbar rows (chevron shows open state). */
export function SummaryChip({ open, onToggle, title }) {
  return (
    <Chip3D
      tone="summary"
      iconOnly
      icon={open ? 'chevronUp' : 'chevronDown'}
      selected={open}
      title={title}
      onClick={onToggle}
    />
  );
}

/* Per-screen memory for the toolbar summary chip: one JSON map at pos_summary,
   {"sales": false, …}. A missing key means "use defaultOpen". */
const SUMMARY_MAP_KEY = 'pos_summary';
const readSummaryMap = () => {
  try { return JSON.parse(localStorage.getItem(SUMMARY_MAP_KEY) || '{}') || {}; } catch { return {}; }
}

export function useSummaryToggle(screenKey, defaultOpen = true) {
  const [open, setOpen] = useState(() => {
    if (typeof window === 'undefined' || !screenKey) return defaultOpen;
    const v = readSummaryMap()[screenKey];
    return typeof v === 'boolean' ? v : defaultOpen;
  });
  const set = (next) => {
    const v = typeof next === 'function' ? next(open) : next;
    setOpen(v);
    try {
      const m = readSummaryMap();
      m[screenKey] = v;
      localStorage.setItem(SUMMARY_MAP_KEY, JSON.stringify(m));
    } catch { /* private mode / quota — the in-memory state still holds */ }
  };
  return [open, () => set((v) => !v), set];
}

/** Docked bottom sheet on phones (<720px), centered dialog on wider screens.
 *  Rounded top, drag handle, <=78% height, scrollable body, pinned footer
 *  with optional Reset / Apply actions (DataPOS_Lite showApp*Sheet pattern). */
export function QuerySheet({ title, tone = 'filter', icon = 'filter', onClose, onReset, onApply, dirty = false, children }) {
  const { t } = useI18n();
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="dsheet-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="dsheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="dsheet-handle" aria-hidden="true" />
        <div className="dsheet-head">
          <span className="dmed" data-tone={tone}><Icon name={icon} size={18} /></span>
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('ပိတ်')}>
            <Icon name="close" size={17} />
          </button>
        </div>
        <div className="dsheet-body">{children}</div>
        {(onReset || onApply) && (
          <div className="dsheet-foot">
            {onReset && (
              <button type="button" className="btn ghost" onClick={onReset}>{t('ရှင်းလင်းမည်')}</button>
            )}
            {onApply && (
              <button type="button" className="btn" disabled={!dirty} onClick={onApply}>{t('အသုံးပြုမည်')}</button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** One selectable row inside a QuerySheet.
 *  multi: render a checkbox square (multi-select) instead of a checkmark.
 *  icon: glyph for the tone medallion; falls back to the tone name. */
export function SheetOption({ label, count, selected, multi = false, onClick, tone, icon }) {
  return (
    <button
      type="button"
      className={`doption ${selected ? 'on' : ''}`}
      data-multi={multi ? 'multi' : 'single'}
      onClick={onClick}
      aria-pressed={!!selected}
    >
      {multi ? <span className="doption-box"><Icon name="check" size={13} /></span> : null}
      {tone && <span className="dmed" data-tone={tone}><Icon name={icon || tone} size={16} /></span>}
      <span className="doption-label">{label}</span>
      {typeof count === 'number' && <span className="doption-count">{count}</span>}
      {!multi && <span className="doption-check"><Icon name="check" size={16} /></span>}
    </button>
  );
}

/** Collapsible summary section.
 *  On phones (<720px) it starts collapsed behind an "အနှစ်ချုပ်" pill;
 *  on wide screens it stays open unless defaultOpen says otherwise.
 *  Uncontrolled: the choice lives only while the page is mounted — pass
 *  useSummaryToggle() output as open + onOpenChange (with bare) to persist it.
 *  Controlled mode: pass open + onOpenChange and render the toggle yourself
 *  (e.g. an icon-only Chip3D inside the toolbar row) with bare to hide this
 *  component's own toggle row. */
export function SummarySection({ label, children, defaultOpen, className = '', bare = false, open: openProp, onOpenChange }) {
  const { t } = useI18n();
  const narrowDefault = useNarrow();
  const [innerOpen, setInnerOpen] = useState(() =>
    typeof defaultOpen === 'boolean' ? defaultOpen : !narrowDefault
  );
  const open = openProp !== undefined ? openProp : innerOpen;
  const setOpen = (v) => {
    const next = typeof v === 'function' ? v(open) : v;
    setInnerOpen(next);
    onOpenChange?.(next);
  };
  if (bare) {
    if (!open) return null;
    return <div className={`dsummary ${className}`.trim()}><div className="dsummary-body">{children}</div></div>;
  }
  return (
    <div className={`dsummary ${className}`.trim()}>
      <div className="dsummary-toggle-row">
        <span className="dsummary-toggle">
          <Chip3D
            tone="summary"
            icon={open ? 'chevronUp' : 'chevronDown'}
            label={label || t('အနှစ်ချုပ်')}
            selected={open}
            onClick={() => setOpen(v => !v)}
          />
        </span>
      </div>
      {open && <div className="dsummary-body">{children}</div>}
    </div>
  );
}

/** Shared narrow-viewport check (matches dsheet breakpoint). */
export function useNarrow(breakpoint = '(max-width: 720px)') {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(breakpoint).matches : false
  );
  useEffect(() => {
    const mql = window.matchMedia(breakpoint);
    const onChange = (e) => setNarrow(e.matches);
    setNarrow(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [breakpoint]);
  return narrow;
}

/** Scroll-aware reveal helper for bottom navigation:
 *  hides on deliberate downward scrolling, reveals on upward scrolling
 *  or when the scroll container reaches its top / bottom edge.
 *  Watches the window by default, or a given scroll container ref. */
export function useScrollAwareNav(contentRef, enabled = true) {
  const [hidden, setHidden] = useState(false);
  const state = useRef({ lastY: 0, ticking: false });
  useEffect(() => {
    if (!enabled) { setHidden(false); return undefined; }
    const el = contentRef?.current || null;
    const getY = () => (el ? el.scrollTop : (window.scrollY || 0));
    const getMax = () => (el
      ? el.scrollHeight - el.clientHeight
      : Math.max(0, document.documentElement.scrollHeight - window.innerHeight));
    const target = el || window;
    const onScroll = () => {
      if (state.current.ticking) return;
      state.current.ticking = true;
      requestAnimationFrame(() => {
        const y = getY();
        const max = getMax();
        const delta = y - state.current.lastY;
        if (y <= 4 || y >= max - 8) setHidden(false);
        else if (delta > 6) setHidden(true);
        else if (delta < -6) setHidden(false);
        state.current.lastY = y;
        state.current.ticking = false;
      });
    };
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => target.removeEventListener('scroll', onScroll);
  }, [contentRef, enabled]);
  return hidden;
}
