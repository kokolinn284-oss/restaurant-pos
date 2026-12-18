import React, { useEffect, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty, Seg, DateRangeField } from '../components/ui.jsx';
import { PRESETS, windowFor } from '../reportRange.js';

/* စွမ်းဆောင်ရည် — who sold, who discounted, who voided (per staff).
   Reads the verified order/audit ledgers; no new tables. */

export default function Performance({ staff, showToast }) {
  const allowed = staff.role === 'owner';
  const { t } = useI18n();
  const [preset, setPreset] = useState('week');
  const [range, setRange] = useState(windowFor('week'));
  const [staffRows, setStaffRows] = useState(null);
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
    api(`/reports/staff?${q}`)
      .then((d) => { if (live) setStaffRows(d); })
      .catch((e) => showToast?.(String(e.message || e), 'bad'))
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [allowed, range?.from, range?.to]);

  const maxTotal = Math.max(1, ...(staffRows || []).map((r) => r.total));

  if (!allowed) return <Empty text={t('ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ')} />;

  return (
    <div className="perf-page">
      <div className="page-head">
        <h2><Icon name="users" size={18} /> {t('စွမ်းဆောင်ရည်')}</h2>
        <div className="page-sub">{t('ဝန်ထမ်းအလိုက် လုပ်ဆောင်ချက်')}</div>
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

      {busy && !staffRows ? <Empty text={t('ဖတ်နေသည်…')} /> : null}

      {staffRows ? (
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
    </div>
  );
}
