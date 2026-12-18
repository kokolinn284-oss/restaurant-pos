/* SQLite timestamps are naive server-local wall time. Every screen must read them
   as UTC and render in the shop's timezone (Asia/Yangon), otherwise a UTC host
   shows new kitchen tickets as hours old and audit rows in UTC. */

const TZ = 'Asia/Yangon';
const KEY = 'pos_server_tz_offset';

export function setServerOffsetMinutes(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return;
  try { localStorage.setItem(KEY, String(n)); } catch {}
}

function serverOffset() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null && Number.isFinite(Number(raw))) return Number(raw);
  } catch {}
  return 0;
}

function naiveParts(s) {
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?/);
  if (!m) return null;
  return {
    y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]),
    h: Number(m[4]), mi: Number(m[5]), s: Number(m[6] || 0),
    ms: Number((m[7] || '0').slice(0, 3).padEnd(3, '0'))
  };
}

export function parseServerTs(s) {
  if (!s) return null;
  if (s instanceof Date) return s;
  const str = String(s).trim();
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(str)) {
    const d = new Date(str);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const p = naiveParts(str);
  if (!p) {
    const d = new Date(str);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return new Date(Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s, p.ms) - serverOffset() * 60000);
}

const fmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

export function shopParts(s) {
  const date = parseServerTs(s);
  if (!date || Number.isNaN(date.getTime())) return null;
  const out = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  return { y: out.year, mo: out.month, d: out.day, h: out.hour, mi: out.minute, s: out.second };
}

const pad = (v) => String(v);

export function shopDate(s, dash = '-') {
  const p = shopParts(s);
  if (!p) return '';
  return `${p.y}${dash}${p.mo}${dash}${p.d}`;
}

export function shopTime(s) {
  const p = shopParts(s);
  if (!p) return '';
  return `${pad(p.h)}:${pad(p.mi)}`;
}

/* "2026-12-18 10:17" in shop time — the audit/table display format. */
export function shopDateTime(s, { seconds = false } = {}) {
  const p = shopParts(s);
  if (!p) return '';
  return `${p.y}-${p.mo}-${p.d} ${p.h}:${p.mi}${seconds ? `:${p.s}` : ''}`;
}

export function shopDateTime12(s) {
  const p = shopParts(s);
  if (!p) return '';
  let h = Number(p.h);
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${p.y}-${p.mo}-${p.d} ${h}:${p.mi} ${suffix}`;
}

export function agoFromNow(s) {
  const d = parseServerTs(s);
  if (!d) return null;
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
}
