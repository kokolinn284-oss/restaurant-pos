import React, { useEffect, useMemo, useState } from 'react';
import { api, money, METHOD_KEY } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty, Seg, DateRangeField } from '../components/ui.jsx';

/* ကာလနှိုင်းယှဉ်စာရင်း — the owner's at-a-glance trend screen.
   Pick a window; the server returns the matching window right before it, so
   every card can show ▲▼ against a like-for-like period. Pure CSS bars — no
   chart dependency; the numbers come from the same ledgers the shift close
   uses (verified against a full simulated business day). */

const ymd = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const addDays = (ymdStr, n) => new Date(new Date(`${ymdStr}T00:00:00`).getTime() + n * 86400000);
/* Monday-start week, the way the shop reads it */
const weekStart = (d) => {
  const x = new Date(d);
  const dow = (x.getDay() + 6) % 7; // Monday = 0
  x.setDate(x.getDate() - dow);
  return x;
};

const PRESETS = [
  { key: 'today', label: 'ဒီနေ့' },
  { key: 'yesterday', label: 'မနေ့' },
  { key: 'week', label: 'ဒီအပတ်' },
  { key: 'month', label: 'ဒီလ' },
  { key: 'd7', label: '၇ ရက်' },
  { key: 'd30', label: '၃၀ ရက်' },
  { key: 'custom', label: 'ရွေး…' },
];

function windowFor(preset) {
  const now = new Date();
  const t = ymd(now);
  switch (preset) {
    case 'today': return { from: t, to: t };
    case 'yesterday': return { from: ymd(addDays(new Date(`${t}T00:00:00`), -1)), to: ymd(addDays(new Date(`${t}T00:00:00`), -1)) };
    case 'week': return { from: ymd(weekStart(now)), to: t };
    case 'month': return { from: `${t.slice(0, 7)}-01`, to: t };
    case 'd7': return { from: ymd(addDays(new Date(`${t}T00:00:00`), -6)), to: t };
    case 'd30': return { from: ymd(addDays(new Date(`${t}T00:00:00`), -29)), to: t };
    default: return null;
  }
}

const fmtDay = (s) => (s || '').slice(5).replace('-', '/');
const deltaTone = (v) => (v === null || v === undefined ? 'gra' : v >= 0 ? 'grn' : 'red');
const deltaText = (v) => (v === null || v === undefined ? '—' : `${v >= 0 ? '▲' : '▼'} ${Math.abs(v)}%`);

function Kpi({ tone, icon, title, value, sub, delta, invert }) {
  const good = invert ? (delta ?? 0) <= 0 : (delta ?? 0) >= 0;
  return (
    <div className={`stat-card-modern ${tone}`}>
      <div className="scm-top">
        <span className="scm-title">{title}</span>
        <span className="scm-icon"><Icon name={icon} size={18} /></span>
      </div>
      <div className="scm-value">{value}</div>
      <div className="scm-sub">
        <span className={`scm-pill ${delta === null || delta === undefined ? '' : good ? 'positive' : 'rose'}`}>
          {deltaText(delta)}
        </span>
        {sub && <span className="scm-desc">{sub}</span>}
      </div>
    </div>
  );
}

/* one bar strip: previous window dimmed, current window solid */
function Bars({ series, t }) {
  const all = [...series.previous, ...series.current];
  const max = Math.max(1, ...all.map((d) => d.total));
  if (!all.length) return <Empty text={t('ဒီကာလအတွင်း မှတ်တမ်း မရှိပါ')} />;
  return (
    <>
      <div className="cmp-bars">
        {series.previous.map((d) => (
          <i key={d.date} className={`dim${d.total ? '' : ' zero'}`} style={{ height: `${Math.max(4, (d.total / max) * 100)}%` }}
            title={`${fmtDay(d.date)} · ${money(d.total)}`} />
        ))}
        {series.current.map((d) => (
          <i key={d.date} className={d.total ? '' : 'zero'} style={{ height: `${Math.max(4, (d.total / max) * 100)}%` }}
            title={`${fmtDay(d.date)} · ${money(d.total)}`} />
        ))}
      </div>
      <div className="cmp-bars-x">
        <span>{fmtDay(series.previous[0]?.date)} – {fmtDay(series.previous[series.previous.length - 1]?.date)}</span>
        <span>{fmtDay(series.current[0]?.date)} – {fmtDay(series.current[series.current.length - 1]?.date)}</span>
      </div>
    </>
  );
}

export default function Compare({ staff, showToast }) {
  const { t } = useI18n();
  const [preset, setPreset] = useState('week');
  const [custom, setCustom] = useState({ from: today(), to: today() });
  const [data, setData] = useState(null);

  const win = useMemo(() => (preset === 'custom' ? custom : windowFor(preset)), [preset, custom]);
  const range = win ? `${win.from}~${win.to}` : '';

  useEffect(() => {
    if (!win || win.from > win.to) return;
    let live = true;
    api(`/analytics/compare?from=${win.from}&to=${win.to}`)
      .then((d) => { if (live) setData(d); })
      .catch((e) => showToast?.(e.message));
    return () => { live = false; };
  }, [range]); // eslint-disable-line react-hooks/exhaustive-deps

  const c = data?.current, p = data?.previous, d = data?.delta;
  const canEdit = ['owner', 'cashier'].includes(staff?.role);
  if (!canEdit) return <Empty text={t('ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ')} />;

  return (
    <div className="cmp-page">
      <div className="page-head">
        <h2><Icon name="chart" size={18} /> {t('နှိုင်းယှဉ်စာရင်း')}</h2>
        <div className="page-sub">{t('ကာလနှစ်ခု ထပ်တူယှဉ်ခြင်း — ဒီကာလ vs ရှေ့ကာလ')}</div>
      </div>

      <Seg
        value={preset}
        onChange={(v) => setPreset(v)}
        options={PRESETS.map((p) => ({ value: p.key, label: t(p.label) }))}
      />

      {preset === 'custom' && (
        <div className="cmp-custom">
          <DateRangeField from={custom.from} to={custom.to}
            onFrom={(v) => setCustom({ ...custom, from: v })} onTo={(v) => setCustom({ ...custom, to: v })} />
        </div>
      )}

      {!data ? <Empty text={t('ဖတ်နေသည်…')} /> : (
        <>
          <div className="stat-grid">
            <Kpi tone="emerald" icon="cash" title={t('ရောင်းငွေ')}
              value={money(c.total)} delta={d.total}
              sub={`${t('ပျမ်းမျှဘီလ်')} ${money(c.avg_ticket)}`} />
            <Kpi tone="indigo" icon="receipt" title={t('ဘီလ်အရေအတွက်')}
              value={c.orders} delta={d.orders}
              sub={`${t('လျှော့ငွေ')} ${money(c.discount)}`} />
            <Kpi tone="cyan" icon="bowl" title={t('အကြမ်းအမြတ်')}
              value={money(c.gross_profit)} delta={d.gross_profit}
              sub={`${c.gross_margin_pct}% · ကုန်ကျ ${money(c.cogs)}`} />
            <Kpi tone="rose" icon="undo" title={t('ခန့်မှန်း အသားတင် အမြတ်')}
              value={money(c.net)} delta={d.net}
              sub={`${t('အသုံးစရိတ်')} ${money(c.expenses)}`} invert />
          </div>

          <div className="cmp-panel">
            <div className="cmp-legend">
              <span><i className="dot dim" /> {t('ရှေ့ကာလ')} ({fmtDay(data.prev_from)} – {fmtDay(data.prev_to)}) · {money(p.total)}</span>
              <span><i className="dot" /> {t('ဒီကာလ')} ({fmtDay(data.from)} – {fmtDay(data.to)}) · {money(c.total)}</span>
            </div>
            <Bars series={data.series} t={t} />
          </div>

          <div className="cmp-panel">
            <div className="cmp-panel-title"><Icon name="cash" size={15} /> {t('ငွေပေးချေမှုနည်းလမ်း')}</div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>{t('နည်းလမ်း')}</th><th className="num">{t('ဒီကာလ')}</th><th className="num">{t('ရှေ့ကာလ')}</th><th className="num">%</th></tr>
                </thead>
                <tbody>
                  {data.methods.map((m) => (
                    <tr key={m.method}>
                      <td>{m.name || METHOD_KEY[m.method] || m.method}</td>
                      <td className="num">{money(m.amount)}</td>
                      <td className="num">{money(m.prev_amount)}</td>
                      <td className="num"><span className={`tag ${deltaTone(m.pct)}`}>{deltaText(m.pct)}</span></td>
                    </tr>
                  ))}
                  {!data.methods.length && <tr><td colSpan={4}><Empty text={t('ဒီကာလအတွင်း မှတ်တမ်း မရှိပါ')} /></td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="cmp-foot">
            <span className="tag red">Void: {c.voided_orders} {t('ဘီလ်')} · {money(c.voided_amount)} ({deltaText(d.voided_amount)})</span>
            <span className="tag amb">{t('ကုန်ကျစရိတ်')}: {money(c.expenses)} ({deltaText(d.expenses)})</span>
            <span className="tag gra">{t('ပျမ်းမျှဘီလ်')}: {money(c.avg_ticket)} ({deltaText(d.avg_ticket)})</span>
          </div>
        </>
      )}
    </div>
  );
}

function today() { return ymd(); }
