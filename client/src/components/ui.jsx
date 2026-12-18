import React, { useEffect, useRef, useState } from 'react';
import { getTheme, toggleTheme } from '../theme.js';
import { useI18n } from '../i18n.jsx';

const paths = {
  table: 'M3 9h18M5 9v10M19 9v10M4 5h16v4H4z',
  home: 'M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  fire: 'M12 3c1 4 4 5 4 9a4 4 0 0 1-8 0c0-2 1-3 2-4 0 2 1 3 2 3-1-3 0-6 0-8z',
  menu: 'M4 6h16M4 12h16M4 18h10',
  box: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8',
  users: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 20c0-3 3-5 6-5s6 2 6 5M16 11a3 3 0 1 0 0-6M18 15c2 .5 4 2 4 5',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-2-4-2 1a7 7 0 0 0-2-1l-.5-2h-5L9 7a7 7 0 0 0-2 1L5 7l-2 4 2 1a7 7 0 0 0 0 2l-2 1 2 4 2-1a7 7 0 0 0 2 1l.5 2h5l.5-2a7 7 0 0 0 2-1l2 1 2-4-2-1a7 7 0 0 0 0-2z',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  print: 'M6 9V3h12v6M6 18H4v-7h16v7h-2M8 14h8v7H8z',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M4 12l5 5L20 6',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  back: 'M15 5l-7 7 7 7',
  undo: 'M9 14L4 9l5-5M4 9h9a6 6 0 0 1 6 6v2',
  cash: 'M3 7h18v10H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6L4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z',
  moon: 'M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5z',
  lang: 'M3 5h12M9 3v2c0 5-3 8-6 9M5 9c0 4 3 6 7 7M13 21l4-10 4 10M15 17h6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  cart: 'M3 4h2l2.4 11h10.2L20 8H6M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM18 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
  tag: 'M20 13l-7 7-9-9V4h7l9 9zM7.5 7.5h.01',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  receipt: 'M5 3h14v18l-2-1.5L15 21l-3-1.5L9 21l-2-1.5L5 21zM8 8h8M8 12h8M8 16h5',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z',
  edit: 'M4 20h4L20 8l-4-4L4 16zM14 6l4 4',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  spark: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z',
  bowl: 'M4 11h16a8 8 0 0 1-16 0zM8 7c0-2 1-2 1-4M12 7c0-2 1-2 1-4M16 7c0-2 1-2 1-4',
  receipt2: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  shield: 'M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6zM9 12l2 2 4-4',
  calendar: 'M4 5h16v16H4zM8 3v4M16 3v4M4 10h16',
  wifi: 'M5 12.5a10 10 0 0 1 14 0M8.5 16a5.5 5.5 0 0 1 7 0M12 19.5h.01',
  beer: 'M6 8h10v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1zM16 10h3a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-3M9 4c0-1.2 1-1.2 1-2.4M13 4c0-1.2 1-1.2 1-2.4M9 12v5M13 12v5',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  compact: 'M4 6h16M4 10h16M4 14h16M4 18h16',
  filter: 'M22 3H2l8 9.46V19l4 2v-8.54L22 3z',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  sort: 'M7 15l5 5 5-5M7 9l5-5 5 5',
  sortAsc: 'M11 5h10M11 9h7M11 13h4M3 17l4 4 4-4M7 21V3',
  sortDesc: 'M11 5h10M11 9h7M11 13h4M3 7l4-4 4 4M7 3v18',
  image: 'M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21',
  checkSquare: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  square: 'M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z',
  chevronLeft: 'M15 18l-6-6 6-6',
  chevronRight: 'M9 18l6-6-6-6',
  chevronUp: 'M6 15l6-6 6 6',
  chevronDown: 'M6 9l6 6 6-6',
  chevronsLeft: 'M11 17l-5-5 5-5M18 17l-5-5 5-5',
  chevronsRight: 'M6 17l5-5-5-5M13 17l5-5-5-5',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
  camera: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  calculator: 'M4 3h16a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm4 4h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 18h.01M12 18h.01M16 18h.01',
  copy: 'M8 4v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7.5L16.5 4H10a2 2 0 0 0-2 2zm-4 4h2v12h10v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8z',
  volume: 'M11 5L6 9H2v6h4l5 4V5zM15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14',
  volumeMute: 'M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6',
  backspace: 'M21 6H9l-6 6 6 6h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1zM18 9l-6 6M12 9l6 6',
  wallet: 'M3 6h18v12H3zM16 12h.01'
};

export function Icon({ name, size = 20, strokeWidth = 1.8, className = '', style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} style={style}
      stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name] || paths.menu} />
    </svg>
  );
}

export function ThemeToggle({ className = '' }) {
  const [theme, setTheme] = useState(getTheme());
  const { t } = useI18n();
  useEffect(() => {
    const sync = (e) => setTheme(e.detail || getTheme());
    window.addEventListener('pos-theme', sync);
    return () => window.removeEventListener('pos-theme', sync);
  }, []);
  const flip = () => setTheme(toggleTheme());
  return (
    <button className={`icon-btn ${className}`} onClick={flip}
      title={theme === 'dark' ? t('အလင်း') : t('အမှောင်')}
      aria-label={theme === 'dark' ? t('အလင်း') : t('အမှောင်')}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  );
}

export const MyanmarFlag = ({ size = 20 }) => (
  <svg width={size} height={Math.round(size * 0.67)} viewBox="0 0 36 24" style={{ borderRadius: 2, verticalAlign: 'middle', flexShrink: 0, boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }}>
    <rect width="36" height="8" fill="#FECB00" />
    <rect y="8" width="36" height="8" fill="#34B233" />
    <rect y="16" width="36" height="8" fill="#EA2839" />
    <polygon points="18,4 20.4,11.3 28.1,11.3 21.9,15.8 24.3,23.1 18,18.6 11.7,23.1 14.1,15.8 7.9,11.3 15.6,11.3" fill="#FFFFFF" />
  </svg>
);

export const EnglishFlag = ({ size = 20 }) => (
  <svg width={size} height={Math.round(size * 0.67)} viewBox="0 0 36 24" style={{ borderRadius: 2, verticalAlign: 'middle', flexShrink: 0, boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }}>
    <clipPath id="uk-flag-clip">
      <rect width="36" height="24" rx="2" />
    </clipPath>
    <g clipPath="url(#uk-flag-clip)">
      <rect width="36" height="24" fill="#012169" />
      <path d="M0,0 L36,24 M36,0 L0,24" stroke="#FFFFFF" strokeWidth="4" />
      <path d="M0,0 L36,24 M36,0 L0,24" stroke="#C8102E" strokeWidth="2.4" />
      <path d="M18,0 V24 M0,12 H36" stroke="#FFFFFF" strokeWidth="6" />
      <path d="M18,0 V24 M0,12 H36" stroke="#C8102E" strokeWidth="3.6" />
    </g>
  </svg>
);

export const ChineseFlag = ({ size = 20 }) => (
  <svg width={size} height={Math.round(size * 0.67)} viewBox="0 0 36 24" style={{ borderRadius: 2, verticalAlign: 'middle', flexShrink: 0, boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }}>
    <rect width="36" height="24" fill="#DE2910" />
    <polygon points="6,3.6 7.1,7 10.7,7 7.8,9.1 8.9,12.5 6,10.4 3.1,12.5 4.2,9.1 1.3,7 4.9,7" fill="#FFDE00" />
    <polygon points="12,1.8 12.3,3 13.5,3 12.5,3.7 12.9,4.9 12,4.2 11.1,4.9 11.5,3.7 10.5,3 11.7,3" fill="#FFDE00" transform="rotate(23 12 3.3)" />
    <polygon points="14.4,4.2 14.7,5.4 15.9,5.4 14.9,6.1 15.3,7.3 14.4,6.6 13.5,7.3 13.9,6.1 12.9,5.4 14.1,5.4" fill="#FFDE00" transform="rotate(45 14.4 5.7)" />
    <polygon points="14.4,8.4 14.7,9.6 15.9,9.6 14.9,10.3 15.3,11.5 14.4,10.8 13.5,11.5 13.9,10.3 12.9,9.6 14.1,9.6" fill="#FFDE00" transform="rotate(0 14.4 9.9)" />
    <polygon points="12,11.4 12.3,12.6 13.5,12.6 12.5,13.3 12.9,14.5 12,13.8 11.1,14.5 11.5,13.3 10.5,12.6 11.7,12.6" fill="#FFDE00" transform="rotate(-20 12 12.9)" />
  </svg>
);

export function LangToggle({ className = '', showLabel = true }) {
  const { lang, setLang } = useI18n();
  const LANG_SEQ = ['my', 'en', 'zh'];
  const nextLang = LANG_SEQ[(LANG_SEQ.indexOf(lang) + 1) % LANG_SEQ.length] || 'my';
  const toggle = () => setLang(nextLang);

  const meta = {
    my: { flag: <MyanmarFlag size={19} />, label: 'မြန်မာ', title: 'Switch to English (EN)' },
    en: { flag: <EnglishFlag size={19} />, label: 'EN', title: '切换至中文 (ZH)' },
    zh: { flag: <ChineseFlag size={19} />, label: '中文', title: 'မြန်မာဘာသာသို့ ပြောင်းရန် (MY)' }
  }[lang] || { flag: <MyanmarFlag size={19} />, label: 'မြန်မာ', title: 'Switch Language' };

  return (
    <button
      type="button"
      className={`lang-toggle-btn ${className}`}
      onClick={toggle}
      title={meta.title}
      aria-label={meta.title}
    >
      {meta.flag}
      {showLabel && (
        <span className="lang-label-text">
          {meta.label}
        </span>
      )}
    </button>
  );
}

export function Seg({ value, onChange, options }) {
  return (
    <div className="seg">
      {options.map(o => (
        <button key={o.value} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={14} />}{o.label}
        </button>
      ))}
    </div>
  );
}

export function ModalFrame({ onClose, className = '', backdropClassName = '', children }) {
  return (
    <div className={`overlay ${backdropClassName}`.trim()}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal modal-frame ${className}`.trim()} role="dialog" aria-modal="true">
        {children}
      </div>
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }) {
  return (
    <ModalFrame onClose={onClose} className={wide ? 'wide' : ''}>
      <div className="modal-head">
        <h3>{title}</h3>
        <button className="icon-btn" onClick={onClose} aria-label="close"><Icon name="close" /></button>
      </div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-foot">{footer}</div>}
    </ModalFrame>
  );
}

export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="hint">{hint}</small>}
    </label>
  );
}

/* Styled replacement for window.confirm/window.prompt so destructive actions
   show the exact item and amount in the app's own voice. When `reason` is
   passed, the confirm button stays disabled until the owner types why. */
export function ConfirmDialog({ title, message, detail, confirmLabel, tone = 'danger', reason, onConfirm, onCancel }) {
  const { t } = useI18n();
  const [why, setWhy] = useState('');
  const needsReason = !!reason;
  const blocked = needsReason && !why.trim();
  const confirm = () => { if (!blocked) onConfirm(needsReason ? why.trim() : undefined); };
  return (
    <Modal
      title={title || t('အတည်ပြုပါ')}
      onClose={onCancel}
      footer={<>
        <button type="button" className="btn ghost" onClick={onCancel}>{t('မလုပ်တော့')}</button>
        <button type="button" className={`btn ${tone === 'danger' ? 'danger' : ''}`} disabled={blocked} onClick={confirm}>
          {confirmLabel || t('အတည်ပြုပါ')}
        </button>
      </>}
    >
      {message && <p className="confirm-msg">{message}</p>}
      {detail && <div className="confirm-detail">{detail}</div>}
      {needsReason && (
        <Field label={reason}>
          <input autoFocus value={why} onChange={(e) => setWhy(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirm(); } }} />
        </Field>
      )}
    </Modal>
  );
}

/* dropdown with a small ＋ button — add a missing option (unit / category /
   supplier) right inside the form instead of sending the owner to another page */
export function SelectAdd({ value, onChange, children, placeholder, onAdded }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    const name = text.trim();
    if (!name || busy) return;
    setBusy(true);
    setErr('');
    try {
      await onAdded(name);
      setOpen(false);
      setText('');
    } catch (e) {
      setErr(String(e.message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="select-add">
        <select value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
        <button
          type="button"
          className={`select-add-btn ${open ? 'on' : ''}`}
          title={t('အသစ် ထပ်ထည့်မည်')}
          aria-label={t('အသစ် ထပ်ထည့်မည်')}
          onClick={() => { setOpen(!open); setText(''); setErr(''); }}
        >
          <Icon name={open ? 'close' : 'plus'} size={13} />
        </button>
      </div>
      {open && (
        <div className="inline-add-row">
          <input
            autoFocus
            value={text}
            placeholder={placeholder || t('အမည် အသစ်')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); save(); }
              if (e.key === 'Escape') setOpen(false);
            }}
          />
          <button type="button" className="inline-add-ok" disabled={busy || !text.trim()}
            onClick={save} title={t('သိမ်းမည်')} aria-label={t('သိမ်းမည်')}>
            <Icon name="check" size={13} />
          </button>
        </div>
      )}
      {err ? <small className="hint inline-add-err">{err}</small> : null}
    </>
  );
}

export function Empty({ text }) {
  return <div className="empty">{text}</div>;
}

export function Switch({ on, onClick, label }) {
  return (
    <button type="button" className={`switch ${on ? 'on' : ''}`} onClick={onClick}
      role="switch" aria-checked={!!on} aria-label={label}><i /></button>
  );
}

export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = (e) => setMatches(e.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export function DateRangeField({ from, to, onFrom, onTo, className = '' }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={`date-field ${className}`.trim()} ref={ref}>
      <div className="date-range date-field-range">
        <input type="date" value={from} onChange={(e) => onFrom(e.target.value)} aria-label={t('မှ ရက်စွဲ')} />
        <span className="date-sep">~</span>
        <input type="date" value={to} onChange={(e) => onTo(e.target.value)} aria-label={t('အထိ ရက်စွဲ')} />
      </div>
      <button
        type="button"
        className={`search-toggle date-field-toggle ${open ? 'has-value' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-label={t('ရက်စွဲ ရွေးရန်')}
        title={t('ရက်စွဲ ရွေးရန်')}
        aria-expanded={open}
      >
        <Icon name="calendar" size={18} />
      </button>
      {open && (
        <div className="date-field-pop" role="dialog" aria-label={t('ရက်စွဲ ရွေးရန်')}>
          <label className="date-field-pop-row">
            <span>{t('မှ ရက်စွဲ')}</span>
            <input type="date" value={from} onChange={(e) => onFrom(e.target.value)} />
          </label>
          <label className="date-field-pop-row">
            <span>{t('အထိ ရက်စွဲ')}</span>
            <input type="date" value={to} onChange={(e) => onTo(e.target.value)} />
          </label>
          <button type="button" className="btn sm" onClick={() => setOpen(false)}>
            <Icon name="check" size={14} /> {t('ပြီးပါပြီ')}
          </button>
        </div>
      )}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, onSubmit, className = '' }) {
  const narrow = useMediaQuery('(max-width: 720px)');
  const [open, setOpen] = useState(false);
  const inputRef = useRef(null);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!narrow) setOpen(false);
  }, [narrow]);

  useEffect(() => {
    if (narrow && open) {
      const id = requestAnimationFrame(() => inputRef.current?.focus());
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, [narrow, open]);

  useEffect(() => {
    if (!narrow || !open) return undefined;
    const onOutside = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
    };
  }, [narrow, open]);

  if (narrow && !open) {
    return (
      <button
        type="button"
        className={`search-toggle ${value ? 'has-value' : ''}`}
        onClick={() => setOpen(true)}
        aria-label={placeholder}
        title={placeholder}
      >
        <Icon name="search" size={18} />
      </button>
    );
  }

  return (
    <div ref={rootRef} className={`search-box ${narrow ? 'expanded' : ''} ${className}`.trim()}>
      <Icon name="search" size={16} />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSubmit?.();
          if (e.key === 'Escape' && narrow) setOpen(false);
        }}
      />
      {value && (
        <button
          type="button"
          className="clear-btn"
          onClick={() => onChange('')}
          aria-label="clear"
          title="ရှင်းမည်"
        >
          <Icon name="close" size={14} />
        </button>
      )}
    </div>
  );
}

/* ============================================================
   PageToolbar — the single toolbar used by every list screen.

   Layout contract (shared CSS in datapos.css):
     .toolbar-row  one row: search field · filters · actions
     .toolbar-meta filter chips / selects, wrap to a second row
     .toolbar-end  right-aligned actions (exports, primary add)

   On phones the search box collapses into a 44px toggle that sits
   inline with the filter chips, so the bar never becomes two
   stacked full-width blocks.
   ============================================================ */
export function PageToolbar({ search, onSearch, onSubmit, placeholder, className = '', children, end }) {
  return (
    <div className={`toolbar-row page-toolbar ${className}`.trim()}>
      {onSearch && (
        <div className="toolbar-search-field">
          <SearchBox value={search} onChange={onSearch} onSubmit={onSubmit} placeholder={placeholder} />
        </div>
      )}
      {children && <div className="toolbar-meta">{children}</div>}
      {end && <div className="toolbar-end">{end}</div>}
    </div>
  );
}

const FALLBACK_STATIONS = {
  kitchen: { label: 'မီးဖိုချောင်', label_en: 'Kitchen' },
  bar: { label: 'ဘား', label_en: 'Bar' },
};

export function stationLabel(stations, value, lib = false) {
  const v = value || 'kitchen';
  const st = (stations || []).find(s => s.value === v);
  // `lib` mirrors isEn: any non-Burmese UI language should use the English label,
  // otherwise custom station names leak Burmese into Chinese/English screens.
  if (st) return (lib && st.label_en) ? st.label_en : (st.label || st.value);
  const fb = FALLBACK_STATIONS[v];
  if (fb) return lib ? fb.label_en : fb.label;
  return v;
}

export function AddableSelect({
  value,
  onChange,
  onAdd,
  children,
  addLabel,
  namePlaceholder,
  addText,
  className = '',
  disabled = false,
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const close = () => {
    setOpen(false);
    setName('');
    setError('');
  };

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t('အမည် ထည့်ပါ'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const next = await onAdd(trimmed);
      if (next !== undefined && next !== null) onChange(String(next));
      close();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const addTitle = addLabel || t('အသစ် ထည့်');

  return (
    <div className={`addable-select ${className}`.trim()}>
      <div className="addable-row">
        <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
          {children}
        </select>
        {onAdd && (
          <button
            type="button"
            className={`addable-btn ${open ? 'on' : ''}`}
            onClick={() => (open ? close() : setOpen(true))}
            aria-label={addTitle}
            title={addTitle}
            aria-expanded={open}
          >
            <Icon name={open ? 'close' : 'plus'} size={16} />
          </button>
        )}
      </div>
      {open && (
        <div className="addable-inline">
          <input
            ref={inputRef}
            value={name}
            placeholder={namePlaceholder || t('အမည် အသစ်')}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
              if (e.key === 'Escape') close();
            }}
          />
          <button
            type="button"
            className="btn sm"
            onClick={submit}
            disabled={busy || !name.trim()}
          >
            <Icon name="check" size={14} /> {addText || t('ထည့်မည်')}
          </button>
          {error && <p className="addable-error">{error}</p>}
        </div>
      )}
    </div>
  );
}