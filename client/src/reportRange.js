/* Shared date-range presets for report screens (Performance, AlcoholReport, …). */

export const ymd = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export const addDays = (ymdStr, n) => new Date(new Date(`${ymdStr}T00:00:00`).getTime() + n * 86400000);

export const PRESETS = [
  { key: 'today', label: 'ဒီနေ့' },
  { key: 'week', label: 'ဒီအပတ်' },
  { key: 'month', label: 'ဒီလ' },
  { key: 'd7', label: '၇ ရက်' },
  { key: 'd30', label: '၃၀ ရက်' },
  { key: 'custom', label: 'ရွေး…' },
];

export function windowFor(preset) {
  const t = ymd(new Date());
  const dow = (new Date().getDay() + 6) % 7; // Monday = 0
  switch (preset) {
    case 'today': return { from: t, to: t };
    case 'week': return { from: ymd(addDays(t, -dow)), to: t };
    case 'month': return { from: t.slice(0, 8) + '01', to: t };
    case 'd7': return { from: ymd(addDays(t, -6)), to: t };
    case 'd30': return { from: ymd(addDays(t, -29)), to: t };
    default: return null;
  }
}

export const fmtDay = (ymdStr) => ymdStr?.slice(5).replace('-', '/');
