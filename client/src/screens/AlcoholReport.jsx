import React, { useEffect, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty, Seg, DateRangeField } from '../components/ui.jsx';
import { PRESETS, windowFor, fmtDay } from '../reportRange.js';

/* အရက်/ဘီယာ အစီရင်ခံစာ — day-by-day alcohol share of revenue + top sellers.
   Reads the verified order ledger; no new tables. */

/* dual bar: total dim behind, alcohol solid in front */
function AlcBars({ series }) {
  const max = Math.max(1, ...series.map((d) => d.total));
  return (
    <div className="alch-bars">
      {series.map((d) => (
        <div className="alch-col" key={d.date} title={`${fmtDay(d.date)} · ${money(d.total)} · ${money(d.alcohol)}`}>
          <i className="dim" style={{ height: `${Math.max(3, (d.total / max) * 100)}%` }} />
          <i className={d.alcohol ? '' : 'zero'} style={{ height: `${Math.max(3, (d.alcohol / max) * 100)}%` }} />
        </div>
      ))}
    </div>
  );
}

export default function AlcoholReport({ staff, showToast }) {
  const allowed = staff.role === 'owner';
  const { t } = useI18n();
  const [preset, setPreset] = useState('week');
  const [range, setRange] = useState(windowFor('week'));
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
    api(`/reports/alcohol?${q}`)
      .then((d) => { if (live) setAlc(d); })
      .catch((e) => showToast?.(String(e.message || e), 'bad'))
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [allowed, range?.from, range?.to]);

  if (!allowed) return <Empty text={t('ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ')} />;

  return (
    <div className="perf-page">
      <div className="page-head">
        <h2><Icon name="beer" size={18} /> {t('အရက်/ဘီယာ အစီရင်ခံစာ')}</h2>
        <div className="page-sub">{t('အရက်/ဘီယာ ရောင်းရမှု ရက်စဉ်')}</div>
      </div>

      <div className="cmp-panel cmp-presets">
        <Seg value={preset} onChange={setPreset} options={PRESETS.map((p) => ({ value: p.key, label: t(p.label) }))} />
        {preset === 'custom' ? (
          <div className="cmp-custom">
            <DateRangeField from={range?.from || ''} to={range?.to || ''}
              onFrom={(v) => setRange({ from: v, to: range?.to || '' })}
              onTo={(v) => setRange({ from: range?.from || '', to: v })} />
          </div>
        ) : null}
        {range?.from ? <span className="page-sub">{range.from === range.to ? range.to : `${range.from} – ${range.to}`}</span> : null}
      </div>

      {busy && !alc ? <Empty text={t('ဖတ်နေသည်…')} /> : null}

      {alc ? (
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
