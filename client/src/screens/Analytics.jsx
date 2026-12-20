import React, { useEffect, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { downloadCsv } from '../csv.js';
import { Icon, Empty } from '../components/ui.jsx';
import { ReportToolbar } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { useDatePreset, windowDays } from '../reportRange.js';

const fmtQty = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000);

export default function Analytics({ showToast, go }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('analytics');
  const range = useDatePreset('d30');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const days = windowDays(range) || 30;

  const load = async () => {
    setLoading(true);
    try {
      setData(await api(`/analytics/summary?days=${days}`));
    } catch (e) { showToast(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [range.from, range.to]);

  const totals = data?.totals || {};
  const usage = data?.usage || [];
  const suppliers = data?.suppliers || [];
  const priceChanges = data?.price_changes || [];

  const exportCsv = () => downloadCsv(`analytics-${range.from}_${range.to}.csv`,
    ['item', 'sale_qty', 'waste_qty', 'shortage_qty', 'surplus_qty', 'loss_pct', 'loss_cost'],
    usage.map((r) => [r.name, r.sale_qty, r.waste_qty, r.shortage_qty, r.surplus_qty, r.loss_pct, r.loss_cost]));

  return (
    <div className="stack">
      <div className="page-head">
        <h2>{t('ခွဲခြမ်းစိတ်ဖြာ')}</h2>
      </div>

      <ReportToolbar range={range}
        tools={[{ key: 'refresh', icon: 'arrow', label: t('ပြန်ဖတ်'), onClick: load }]}
        onExportExcel={usage.length ? exportCsv : null} exportLabel="CSV"
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('ခွဲခြမ်းစိတ်ဖြာ အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stats-grid">
        <div className="stat-card">
          <span><Icon name="cash" size={14} /> {t('ရောင်းရငွေ')}</span>
          <strong>{money(totals.revenue)}</strong>
          <small className="muted">{totals.orders || 0} {t(totals.orders === 1 ? 'ဘောက်ချာ' : 'ဘောက်ချာများ')}</small>
        </div>
        <div className="stat-card indigo">
          <span><Icon name="box" size={14} /> {t('ကုန်ပစ္စည်း ကုန်ကျ (COGS)')}</span>
          <strong>{money(totals.cogs)}</strong>
          <small className="muted">{totals.cogs_missing > 0 ? t('{n} ဟင်း ဈေးနှုန်း မသတ်မှတ်ပါ — COGS နည်းနေနိုင်သည်', { n: totals.cogs_missing }) : t('အရောင်းမှ တွက်ချက်')}</small>
        </div>
        <div className="stat-card">
          <span><Icon name="chart" size={14} /> {t('အကြမ်းအမြတ်')}</span>
          <strong>{money(totals.gross_profit)}</strong>
          <small className="muted">{totals.gross_margin_pct || 0}% {t('အမြတ် ရာခိုင်နှုန်း')}</small>
        </div>
        <div className="stat-card rose">
          <span><Icon name="cash" size={14} /> {t('အသုံးစရိတ်')}</span>
          <strong>{money(totals.expenses)}</strong>
          <small className="muted">{totals.revenue > 0 ? `${Math.round((totals.expenses / totals.revenue) * 1000) / 10}% ${t('အရောင်း၏')}` : t('လစဉ် လည်ပတ်စရိတ်')}</small>
        </div>
        <div className="stat-card indigo">
          <span><Icon name="chart" size={14} /> {t('အသားတင် အမြတ်')}</span>
          <strong className={totals.net_profit < 0 ? 'neg' : ''}>{money(totals.net_profit)}</strong>
          <small className="muted">{totals.net_margin_pct || 0}% {t('အသားတင် အမြတ်နှုန်း')}</small>
        </div>
        <div className="stat-card rose">
          <span><Icon name="trash" size={14} /> {t('လွင့်ဆုံးရှုံး')}</span>
          <strong>{money(totals.loss_cost)}</strong>
          <small className="muted">
            {t('ပျက်စီး')} {money(totals.waste_cost)} · {t('ကွာဟ')} {money(totals.shortage_cost)}
          </small>
        </div>
        <div className="stat-card amber">
          <span>
            <Icon name="cart" size={14} /> {t('ဝယ်ယူငွေ')}
            <button type="button" className="link-btn scm-act" onClick={() => go('suppliers')}>{t('ငွေချေရန်')}</button>
          </span>
          <strong>{money(totals.purchases)}</strong>
          <small className="muted">{t('ကုန်သည် အကြွေး')} {money(totals.payable)}</small>
        </div>
      </div>
      </SummarySection>

      <section className="panel">
        <div className="panel-head">
          <h3><Icon name="chart" size={16} /> {t('အသုံးပြုမှု ကွာဟမှု')}</h3>
          <small className="muted">{t('အရောင်းမှ သုံးသည်နှင့် ပျက်စီး/ကွာဟ တို့ကို နှိုင်းယှဉ်')}</small>
        </div>
        {loading ? (
          <div className="empty">{t('တွက်ချက်နေသည်…')}</div>
        ) : usage.length === 0 ? (
          <Empty text={t('ဒီကာလအတွင်း လှုပ်ရှားမှု မရှိပါ')} />
        ) : (
          <>
          <div className="usage-cards only-narrow">
            {usage.map((r) => (
              <div className="usage-card" key={r.item_id}>
                <div className="usage-card-head">
                  <strong>{r.name}</strong>
                  <span className={`badge ${r.loss_pct >= 10 ? 'bad' : r.loss_pct > 0 ? 'amber' : 'ok'}`}>{r.loss_pct}%</span>
                </div>
                <div className="usage-card-grid">
                  <span><small>{t('အရောင်းမှ သုံး')}</small><b>{fmtQty(r.sale_qty)} {r.unit}</b></span>
                  <span><small>{t('ပျက်စီး')}</small><b>{fmtQty(r.waste_qty)}</b></span>
                  <span><small>{t('ကွာဟ (အနုတ်)')}</small><b>{fmtQty(r.shortage_qty)}</b></span>
                  <span><small>{t('ပိုလျှံ')}</small><b>{fmtQty(r.surplus_qty)}</b></span>
                  <span className="wide"><small>{t('ကုန်ကျ')}</small><b>{money(r.loss_cost)}</b></span>
                </div>
              </div>
            ))}
          </div>
          <div className="table-wrap only-wide">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('ပစ္စည်း')}</th>
                  <th className="right">{t('အရောင်းမှ သုံး')}</th>
                  <th className="right">{t('ပျက်စီး')}</th>
                  <th className="right">{t('ကွာဟ (အနုတ်)')}</th>
                  <th className="right">{t('ပိုလျှံ')}</th>
                  <th className="right">{t('လွင့်မှု')}</th>
                  <th className="right">{t('ကုန်ကျ')}</th>
                </tr>
              </thead>
              <tbody>
                {usage.map((r) => (
                  <tr key={r.item_id}>
                    <td><strong>{r.name}</strong> <small className="muted">{r.unit}</small></td>
                    <td className="right">{fmtQty(r.sale_qty)}</td>
                    <td className="right">{fmtQty(r.waste_qty)}</td>
                    <td className="right">{fmtQty(r.shortage_qty)}</td>
                    <td className="right">{fmtQty(r.surplus_qty)}</td>
                    <td className="right">
                      <span className={`badge ${r.loss_pct >= 10 ? 'bad' : r.loss_pct > 0 ? 'amber' : 'ok'}`}>
                        {r.loss_pct}%
                      </span>
                    </td>
                    <td className="right amount">{money(r.loss_cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      <div className="two-col">
        <section className="panel">
          <div className="panel-head">
            <h3><Icon name="users" size={16} /> {t('ကုန်သည် စွမ်းဆောင်ရည်')}</h3>
          </div>
          {suppliers.length === 0 ? (
            <Empty text={t('ကုန်သည် မရှိသေးပါ')} />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('ကုန်သည်')}</th>
                    <th className="right">{t('PO')}</th>
                    <th className="right">{t('ဝယ်ယူငွေ')}</th>
                    <th className="right">{t('ပေးပို့ရက်')}</th>
                    <th className="right">{t('အချိန်မှန်')}</th>
                  </tr>
                </thead>
                <tbody>
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.name}</strong>
                        {s.balance > 0 && <div><small className="muted">{t('အကြွေး')} {money(s.balance)}</small></div>}
                      </td>
                      <td className="right">{s.po_count}</td>
                      <td className="right">{money(s.purchased)}</td>
                      <td className="right">{s.avg_lead_days === null ? '—' : `${s.avg_lead_days}`}</td>
                      <td className="right">
                        {s.on_time_pct === null ? '—' : (
                          <span className={`badge ${s.on_time_pct >= 80 ? 'ok' : s.on_time_pct >= 50 ? 'amber' : 'bad'}`}>
                            {s.on_time_pct}%
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h3><Icon name="tag" size={16} /> {t('ဈေးနှုန်း ပြောင်းလဲမှု')}</h3>
          </div>
          {priceChanges.length === 0 ? (
            <Empty text={t('ဈေးပြောင်းလဲမှု မတွေ့ပါ')} />
          ) : (
            <div className="list">
              {priceChanges.map((p, i) => (
                <div className="list-row static" key={`${p.supplier}-${p.item}-${i}`}>
                  <div className="grow">
                    <strong>{p.item}</strong>
                    <small className="muted">{p.supplier} · {money(p.from_cost)} → {money(p.to_cost)}</small>
                  </div>
                  <span className={`amount ${p.pct > 0 ? 'badge bad' : 'badge ok'}`}>
                    {p.pct > 0 ? '+' : ''}{p.pct}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
