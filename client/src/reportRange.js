/* Shared date-range presets — the only owner of the toolbar date slot.
   Standard set (identical on every screen): ဒီနေ့ / ၇ ရက် / ၃၀ ရက် / ဒီလ / ရွေး… */

import { useState } from 'react';

export const ymd = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export const addDays = (ymdStr, n) => new Date(new Date(`${ymdStr}T00:00:00`).getTime() + n * 86400000);

export const PRESETS = [
  { key: 'today', label: 'ဒီနေ့' },
  { key: 'd7', label: '၇ ရက်' },
  { key: 'd30', label: '၃၀ ရက်' },
  { key: 'month', label: 'ဒီလ' },
  { key: 'custom', label: 'ရွေး…' },
];

export function windowFor(preset) {
  const t = ymd(new Date());
  switch (preset) {
    case 'today': return { from: t, to: t };
    case 'month': return { from: t.slice(0, 8) + '01', to: t };
    case 'd7': return { from: ymd(addDays(t, -6)), to: t };
    case 'd30': return { from: ymd(addDays(t, -29)), to: t };
    default: return null;
  }
}

/** Inclusive day count of a window — feeds the endpoints that take `days` instead of from/to. */
export const windowDays = ({ from, to } = {}) => {
  if (!from || !to) return null;
  return Math.round((new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000) + 1;
};

/** Preset-driven {from,to} state. Manual date edits move the picker to `custom`.
 *  Returned shape drops straight into the toolbar `range` prop. */
export function useDatePreset(initial = 'd7') {
  const [preset, setPreset] = useState(initial);
  const [range, setRange] = useState(() => windowFor(initial) || { from: ymd(), to: ymd() });

  return {
    preset,
    defaultPreset: initial,
    from: range.from,
    to: range.to,
    onPreset: (key) => {
      setPreset(key);
      const w = windowFor(key);
      if (w) setRange(w);
    },
    onFrom: (v) => { setPreset('custom'); setRange((r) => ({ ...r, from: v })); },
    onTo: (v) => { setPreset('custom'); setRange((r) => ({ ...r, to: v })); },
  };
}

export const fmtDay = (ymdStr) => ymdStr?.slice(5).replace('-', '/');
