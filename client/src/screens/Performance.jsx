import React, { useEffect, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty, Seg, DateRangeField } from '../components/ui.jsx';

/* စွမ်းဆောင်ရည် — two report tabs the beer garden actually wants:
   ① ဝန်ထမ်း — who sold, who discounted, who voided (per staff)
   ② အရက်/ဘီယာ — day-by-day alcohol share of revenue + top sellers
   Both read the same verified order/audit ledgers; no new tables. */

const ymd = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const addDays = (ymdStr, n) => new Date(new Date(`${ymdStr}T00:00:00`).getTime() + n * 86400000);

const PRESETS = [
  { key: 'today', label: 'ဒီနေ့' },
  { key: 'week', label: 'ဒီအပတ်' },
  { key: 'month', label: 'ဒီလ' },
  { key: 'd7', label: '၇ ရက်' },
  { key: 'd30', label: '၃၀ ရက်' },
  { key: 'custom', label: 'ရွေး…' },
];

function windowFor(preset) {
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

const fmtDay = (ymdStr) => ymdStr?.slice(5).replace('-', '/');

/* dual bar: total dim behind, alcohol solid in front */
function AlcBars({ series }) {
  const max = Math.max(1, ...series.map((d) => d.total));
  return (
    <div className="alch-bars">
      {series.map((d) => (
        <div className="alch-col" key={d.date} title={`${fmtDay(d.date)} · ရောင်းငွေ ${money(d.total)} · အရက် ${money(d.alcohol)}`}>
          <i className="dim" style={{ height: `${Math.max(3, (d.total / max) * 100)}%` }} />
          <i className={d.alcohol ? '' : 'zero'} style={{ height: `${Math.max(3, (d.alcohol / max) * 100)}%` }} />
        </div>
      ))}
    </div>
  );
}

export default function Performance({ staff, showToast }) {
  const allowed = staff.role === 'owner';
  const { t } = useI18n();
  const [tab, setTab] = useState('staff');
  const [preset, setPreset] = useState('week');
  const [range, setRange] = useState(windowFor('week'));
  const [staffRows, setStaffRows] = useState(null);
  const [alc, setAlc] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (preset === 'custom') return;
    setRange(windowFor(preset));
  }, [preset]);

  useEffect(() => {
    if (!allowed || !range?.from || !range?.to) return;
    let live = true;
    setBusy(true);
    const q = `from=${range.from}&to=${range.to}`;
    const load = tab === 'staff'
      ? api(`/reports/staff?${q}`).then((d) => { if (live) setStaffRows(d); })
      : api(`/reports/alcohol?${q}`).then((d) => { if (live) setAlc(d); });
    load.catch((e) => showToast?.(String(e.message || e), 'bad')).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [allowed, tab, range?.from, range?.to]);

  const maxTotal = Math.max(1, ...(staffRows || []).map((r) => r.total));

  if (!allowed) return <Empty text={t('ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ')} />;

  return (
    <div className="perf-page">
      <div className="page-head">
        <h2><Icon name="users" size={18} /> {t('စွမ်းဆောင်ရည်')}</h2>
        <div className="page-sub">{t('ဝန်ထမ်းလုပ်ဆောင်ချက်နဲ့ အရက်/ဘီယာ ရောင်းရမှု ရက်စဉ်')}</div>
      </div>

      <div className="cmp-panel cmp-presets">
        <Seg value={tab} onChange={setTab} options={[
          { value: 'staff', label: t('ဝန်ထမ်း') },
          { value: 'alcohol', label: t('အရက်/ဘီယာ') },
        ]} />
        <Seg value={preset} onChange={setPreset} options={PRESETS.map((p) => ({ value: p.key, label: p.label }))} />
        {preset === 'custom' ? (
          <div className="cmp-custom">
            <DateRangeField from={range?.from || ''} to={range?.to || ''}
              onFrom={(v) => setRange({ from: v, to: range?.to || '' })}
              onTo={(v) => setRange({ from: range?.from || '', to: v })} />
          </div>
        ) : null}
        {range?.from ? <span className="page-sub">{range.from === range.to ? range.to : `${range.from} – ${range.to}`}</span> : null}
      </div>

      {busy && !staffRows && !alc ? <Empty text={t('ဖတ်နေသည်…')} /> : null}

      {tab === 'staff' && staffRows ? (
        staffRows.length ? (
          <div className="cmp-panel">
            <div className="cmp-panel-title"><Icon name="users" size={15} /> {t('ဝန်ထမ်းအလိုက် လုပ်ဆောင်ချက်')}</div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr>
                  <th>{t('ဝန်ထမ်း')}</th><th>{t('ဘီလ်')}</th><th>{t('ရောင်းငွေ')}</th>
                  <th>{t('ပျမ်းမျှဘီလ်')}</th><th>{t('လျှော့ငွေ')}</th><th>{t('ဘီလ်ပယ်ဖျက်')}</th><th>{t('ဟင်းပယ်ဖျက်')}</th>
                </tr></thead>
                <tbody>
                  {staffRows.map((r, i) => (
                    <tr key={`${r.staff_id ?? 'x'}-${r.name}-${i}`}>
                      <td className="strong">{r.name}</td>
                      <td>{r.orders}</td>
                      <td className="perf-cogs-cell">
                        <span className="perf-bar-wrap"><i className="perf-bar" style={{ width: `${Math.max(3, (r.total / maxTotal) * 100)}%` }} /></span>
                        <span>{money(r.total)}</span>
                      </td>
                      <td>{r.orders ? money(Math.round(r.avg_ticket)) : '\u2014'}</td>
                      <td>{r.discount ? <span className="tag amb">{money(r.discount)}</span> : '\u2014'}</td>
                      <td>{r.void_orders ? <span className="tag red">{r.void_orders} · {money(r.void_amount)}</span> : '\u2014'}</td>
                      <td>{r.cancel_items ? <span className="tag amb">{r.cancel_items} · {money(r.cancel_amount)}</span> : '\u2014'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="cmp-foot" style={{ marginTop: 10 }}>
              <span className="tag">{t('Void = ဘီလ်တစ်ခုလုံး ဖျက်သိမ်း · ပယ်ဖျက် = ပစ္စည်းချက်ပယ်ဖျက်')}</span>
            </div>
          </div>
        ) : <Empty text={t('ဒီကာလအတွင်း မှတ်တမ်း မရှိပါ')} />
      ) : null}

      {tab === 'alcohol' && alc ? (
        <>
          <div className="stat-grid fluid">
            <div className="stat-card-modern amber">
              <div className="scm-top"><span className="scm-title">{t('အရက်/ဘီယာ ရောင်းငွေ')}</span><span className="scm-icon"><Icon name="bowl" size={18} /></span></div>
              <div className="scm-value">{money(alc.summary.alcohol_total)}</div>
              <div className="scm-sub"><span className="scm-desc">{t('ဘီလ်ပါ အရောင်းငွေ')} {money(alc.summary.total)}</span></div>
            </div>
            <div className="stat-card-modern cyan">
              <div className="scm-top"><span className="scm-title">{t('အရောင်း၏ %')}</span><span className="scm-icon"><Icon name="chart" size={18} /></span></div>
              <div className="scm-value">{alc.summary.pct != null ? `${alc.summary.pct}%` : '\u2014'}</div>
              <div className="scm-sub"><span className="scm-desc">{t('ဝယ်သူရှိတဲ့နေ့')} {alc.summary.days_sold} {t('နေ့')}</span></div>
            </div>
          </div>
          <div className="cmp-panel">
            <div className="cmp-panel-title"><Icon name="chart" size={15} /> {t('ရက်အလိုက် အရက်/ဘီယာ (%)')}</div>
            <div className="cmp-legend">
              <span><i className="dot dim" /> {t('ဒီနေ့ အရောင်းငွေ အားလုံး')}</span>
              <span><i className="dot" /> {t('အရက်/ဘီယာ')}</span>
            </div>
            <AlcBars series={alc.series} />
          </div>
          {alc.items.length ? (
            <div className="cmp-panel">
              <div className="cmp-panel-title"><Icon name="receipt" size={15} /> {t('အကြိုက်ဆုံး အရက်/ဘီယာ')}</div>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>{t('ပစ္စည်း')}</th><th>{t('အရေအတွက်')}</th><th>{t('ငွေ')}</th></tr></thead>
                  <tbody>
                    {alc.items.map((r) => (
                      <tr key={r.name}>
                        <td>{r.name}</td>
                        <td>{r.qty}</td>
                        <td className="strong">{money(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
