import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty, Seg, DateRangeField } from '../components/ui.jsx';

/* ကုန်ကျစရိတ် & စတော့ အနှစ်ချုပ် — where the money went between purchase and plate.
   One window, one glance: storeroom value, what was bought, which ingredients ate
   the most cash, waste/shortage leakage, and out-of-pocket expenses by category.
   Numbers come from the same stock_moves / GRN / expense ledgers the audit uses. */

const ymd = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const addDays = (ymdStr, n) => new Date(new Date(`${ymdStr}T00:00:00`).getTime() + n * 86400000);

const PRESETS = [
  { key: 'd7', label: '၇ ရက်' },
  { key: 'd30', label: '၃၀ ရက်' },
  { key: 'd90', label: '၃ လ' },
  { key: 'month', label: 'ဒီလ' },
  { key: 'custom', label: 'ရွေး…' },
];

function windowFor(preset) {
  const t = ymd(new Date());
  switch (preset) {
    case 'd7': return { from: ymd(addDays(t, -6)), to: t };
    case 'd30': return { from: ymd(addDays(t, -29)), to: t };
    case 'd90': return { from: ymd(addDays(t, -89)), to: t };
    case 'month': return { from: t.slice(0, 8) + '01', to: t };
    default: return null;
  }
}

export default function CostControl({ staff, showToast }) {
  const allowed = ['owner', 'cashier'].includes(staff.role);
  const { t } = useI18n();
  const [preset, setPreset] = useState('d30');
  const [range, setRange] = useState(windowFor('d30'));
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (preset === 'custom') return;
    setRange(windowFor(preset));
  }, [preset]);

  useEffect(() => {
    if (!allowed || !range?.from || !range?.to) return;
    let live = true;
    setBusy(true);
    api(`/analytics/costs?from=${range.from}&to=${range.to}`)
      .then((d) => { if (live) setData(d); })
      .catch((e) => showToast?.(String(e.message || e), 'bad'))
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [allowed, range?.from, range?.to]);

  const d = data;
  const maxExp = Math.max(1, ...(d?.expenses?.by_category || []).map((c) => c.total));
  const maxCogs = Math.max(1, ...(d?.top_items || []).map((r) => r.cogs));

  const Kpi = ({ label, value, sub, icon, tone, alarm }) => (
    <div className={`stat-card-modern ${tone}${alarm ? ' scm-alarm' : ''}`}>
      <div className="scm-top">
        <span className="scm-title">{label}</span>
        <span className="scm-icon"><Icon name={icon} size={18} /></span>
      </div>
      <div className="scm-value">{value}</div>
      {sub ? <div className="scm-sub"><span className="scm-desc">{sub}</span></div> : null}
    </div>
  );

  if (!allowed) return <Empty text={t('ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ')} />;

  return (
    <div className="cost-page">
      <div className="page-head">
        <h2>{Icon ? <Icon name="cash" size={18} /> : null} {t('ကုန်ကျစရိတ် & စတော့')}</h2>
        <div className="page-sub">{t('ဝယ်ထားတာ၊ သုံးလိုက်တာ၊ ကျန်ထားတာ — တစ်ကျက်စီမြင်ရအောင်')}</div>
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
        {d ? <span className="page-sub">{d.from === d.to ? d.to : `${d.from} – ${d.to}`}</span> : null}
        {busy ? <span className="tag">…</span> : null}
      </div>

      {!d && busy ? <Empty text={t('ဖတ်နေသည်…')} /> : null}

      {d ? (
        <>
          <div className="stat-grid fluid">
            <Kpi label={t('စတော့တန်ဖိုး (အခု)')} value={`${money(d.inventory.value)}`} icon="box" tone="amber"
              sub={t('ပစ္စည်း {n} မျိုး · လိုအပ်: {low} မျိုး', { n: d.inventory.items, low: d.inventory.low_count })} alarm={d.inventory.low_count > 0} />
            <Kpi label={t('အဝယ် (ကာလအတွင်း)')} value={`${money(d.purchase.total)}`} icon="cart" tone="emerald"
              sub={t('GRN {n} ခု · ယခုတိုင် မပေးရသေး: {unpaid}', { n: d.purchase.count, unpaid: money(d.purchase.unpaid) })} />
            <Kpi label={t('အသုံးကုန်ကျ (ဟင်းချက်)')} value={`${money(d.cogs)}`} icon="bowl" tone="cyan"
              sub={d.revenue > 0 ? `${t('အရောင်း၏')} ${Math.round((d.cogs / d.revenue) * 1000) / 10}%` : '\u2014'} />
            <Kpi label={t('အသုံးစရိတ်')} value={`${money(d.expenses.total)}`} icon="cash" tone="rose"
              sub={d.expenses.pct_of_revenue != null ? `${t('အရောင်း၏')} ${d.expenses.pct_of_revenue}%` : '\u2014'} />
          </div>

          <div className="stat-grid fluid">
            <Kpi label={t('ဖြုန်းတီးမှု')} value={`${money(d.waste_cost)}`} icon="trash" tone="rose"
              sub={t('ပျက်စီး/သက်ဆုံး ပစ္စည်း')} alarm={d.waste_cost > 0} />
            <Kpi label={t('လျော့နည်းမှု (ရေချက်)')} value={`${money(d.shortage_cost)}`} icon="minus" tone="amber"
              sub={t('ရေတွက်မှုနဲ့ ခြားနားချက်')} alarm={d.shortage_cost > 0} />
            <Kpi label={t('ဖြုန်း+လျော့ ပေါင်း')} value={`${money(d.loss_cost)}`} icon="chart" tone="rose"
              sub={d.loss_pct != null ? `${t('အရောင်း၏')} ${d.loss_pct}%` : '\u2014'} />
            <Kpi label={t('ကာလအတွင်း အရောင်းငွေ')} value={`${money(d.revenue)}`} icon="receipt" tone="sky" />
          </div>

          {d.inventory.low_count > 0 ? (
            <div className="cmp-panel">
              <div className="cmp-panel-title"><Icon name="box" size={15} /> {t('ဂိုဒေါင်း လိုအပ်နေသည်')} ({d.inventory.low_count})</div>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>{t('ပစ္စည်း')}</th><th>{t('ကျန်')}</th><th>{t('အနည်းဆုံး')}</th><th>{t('ယူနစ်ကုန်')}</th></tr></thead>
                  <tbody>
                    {d.inventory.low_list.map((r) => (
                      <tr key={r.id}>
                        <td>{r.name}</td>
                        <td><span className={`tag ${r.qty <= 0 ? 'red' : 'amb'}`}>{r.qty} {r.unit}</span></td>
                        <td>{r.reorder_level} {r.unit}</td>
                        <td>{money(r.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="cmp-panel">
            <div className="cmp-panel-title"><Icon name="bowl" size={15} /> {t('ကုန်ကျဆုံး ပစ္စည်းများ')} ({t('ကာလအတွင်း')})</div>
            {d.top_items.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>{t('ပစ္စည်း')}</th><th>{t('သုံး')}</th><th>{t('အဝယ်ဝင်')}</th><th>{t('ဖြုန်း')}</th><th>&nbsp;</th><th>{t('ကုန်ကျ')}</th></tr></thead>
                  <tbody>
                    {d.top_items.map((r) => (
                      <tr key={r.item_id}>
                        <td>{r.name} {r.waste_pct > 5 ? <span className="tag red">{r.waste_pct}%</span> : null}</td>
                        <td>{r.sale_qty} {r.unit}</td>
                        <td>{r.purchase_qty ? `+${r.purchase_qty}` : '\u2014'}</td>
                        <td>{r.waste_qty ? <span className="tag amb">{r.waste_qty} {r.unit}</span> : '\u2014'}</td>
                        <td className="cost-bar-cell"><i className="cost-bar" style={{ width: `${Math.max(3, (r.cogs / maxCogs) * 100)}%` }} /></td>
                        <td className="strong">{money(r.cogs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty text={t('ဒီကာလအတွင်း သုံးစွဲမှု မရှိပါ')} />}
          </div>

          <div className="cmp-panel">
            <div className="cmp-panel-title"><Icon name="cash" size={15} /> {t('အသုံးစရိတ် အမျိုးအစားအလိုက်')}</div>
            {d.expenses.by_category.length ? (
              <div className="cost-cats">
                {d.expenses.by_category.map((c) => (
                  <div className="cost-cat-row" key={c.category}>
                    <span className="cost-cat-name">{c.category || t('အခြား')}</span>
                    <i className="cost-bar" style={{ width: `${Math.max(3, (c.total / maxExp) * 100)}%` }} />
                    <span className="cost-cat-val">{money(c.total)}</span>
                  </div>
                ))}
              </div>
            ) : <Empty text={t('ဒီကာလအတွင်း အသုံးစရိတ် မရှိပါ')} />}
          </div>
        </>
      ) : null}
    </div>
  );
}
