import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty } from '../components/ui.jsx';
import { DataTableToolbar } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { downloadCsv } from '../csv.js';

const fmtQty = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000);
const RANGES = [7, 30, 90];
const FILTERS = [
  { key: 'all', label: 'အားလုံး' },
  { key: 'overdue', label: 'လွန်ပြီး' },
  { key: '7', label: '၇ ရက်အတွင်း' },
  { key: '30', label: '၃၀ ရက်အတွင်း' }
];

export default function ExpiringItems({ showToast }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('expiring');
  const [days, setDays] = useState(30);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');

  const load = async () => {
    setLoading(true);
    try {
      const d = await api(`/analytics/expiring?days=${days}&limit=200`);
      setRows(d.rows || []);
    } catch (e) {
      showToast(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [days]);

  const counts = useMemo(() => ({
    all: rows.length,
    overdue: rows.filter(r => r.days_left < 0).length,
    '7': rows.filter(r => r.days_left >= 0 && r.days_left <= 7).length,
    '30': rows.filter(r => r.days_left >= 0 && r.days_left <= 30).length
  }), [rows]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(r => {
      if (filter === 'overdue' && !(r.days_left < 0)) return false;
      if (filter === '7' && !(r.days_left >= 0 && r.days_left <= 7)) return false;
      if (filter === '30' && !(r.days_left >= 0 && r.days_left <= 30)) return false;
      if (!needle) return true;
      return (r.name || '').toLowerCase().includes(needle)
        || (r.supplier_name || '').toLowerCase().includes(needle)
        || (r.grn_no || '').toLowerCase().includes(needle);
    });
  }, [rows, q, filter]);

  const exportCsv = () => {
    downloadCsv(`expiring-${days}d.csv`,
      [t('ပစ္စည်း'), t('ကုန်သည်'), t('GRN'), t('သက်တမ်းကုန်'), t('အရေအတွက်'), t('ကျန်ရက်')],
      list.map(e => [
        e.name, e.supplier_name || '', e.grn_no || '', e.expiry_date,
        `${fmtQty(e.qty)} ${e.unit || ''}`.trim(),
        e.days_left < 0 ? `${t('လွန်ပြီး')} (${Math.abs(e.days_left)})` : e.days_left
      ]));
    showToast(t('CSV ရယူပြီးပါပြီ'));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h2>{t('သက်တမ်း နီးကပ်နေသော ပစ္စည်းများ')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        searchPlaceholder={t('ပစ္စည်း / ကုန်သည် / GRN ရှာ')}
        filterGroups={[
          {
            key: 'horizon',
            icon: 'calendar',
            label: t('သက်တမ်း ကာလ'),
            sheetTitle: t('သက်တမ်း ကာလ ရွေးရန်'),
            allValue: String(RANGES[0]),
            value: String(days),
            onChange: (v) => setDays(Number(v)),
            options: RANGES.map((d) => ({ value: String(d), label: `${d} ${t('ရက်')}` })),
          },
          {
            key: 'status',
            icon: 'alert',
            label: t('အခြေအနေ'),
            sheetTitle: t('အခြေအနေ ရွေးရန်'),
            allLabel: t('အားလုံး'),
            allValue: 'all',
            value: filter,
            onChange: setFilter,
            totalCount: counts.all,
            options: FILTERS.filter((f) => f.key !== 'all')
              .map((f) => ({ value: f.key, label: t(f.label), count: counts[f.key] })),
          },
        ]}
        onExportExcel={list.length ? exportCsv : null}
        exportLabel="CSV"
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('သက်တမ်း အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stat-grid compact">
        <div className="stat-card">
          <span>{t('သက်တမ်း နီးကပ်')}</span>
          <strong>{counts.all}</strong>
          <small className="muted">{days} {t('ရက်')}</small>
        </div>
        <div className="stat-card rose">
          <span>{t('လွန်ပြီး')}</span>
          <strong>{counts.overdue}</strong>
          <small className="muted">{t('ပစ္စည်း')}</small>
        </div>
        <div className="stat-card amber">
          <span>{t('၇ ရက်အတွင်း')}</span>
          <strong>{counts['7']}</strong>
          <small className="muted">{t('ပစ္စည်း')}</small>
        </div>
        <div className="stat-card indigo">
          <span>{t('၃၀ ရက်အတွင်း')}</span>
          <strong>{counts['30']}</strong>
          <small className="muted">{t('ပစ္စည်း')}</small>
        </div>
      </div>
      </SummarySection>

      <section className="panel">
        <div className="panel-head">
          <h3><Icon name="calendar" size={16} /> {t('သက်တမ်း နီးကပ်နေသော ပစ္စည်းများ')}</h3>
          <small className="muted">{t('နောက် ၃၀ ရက်')} · {days} {t('ရက်')}</small>
        </div>
        {loading ? (
          <div className="empty">{t('ဖတ်နေသည်…')}</div>
        ) : list.length === 0 ? (
          <Empty text={t('သက်တမ်း သတ်မှတ်ထားသော ပစ္စည်း မရှိပါ')} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('ပစ္စည်း')}</th>
                  <th>{t('ကုန်သည်')}</th>
                  <th>{t('GRN')}</th>
                  <th>{t('သက်တမ်းကုန်')}</th>
                  <th className="right">{t('အရေအတွက်')}</th>
                  <th className="right">{t('ကျန်ရက်')}</th>
                </tr>
              </thead>
              <tbody>
                {list.map(e => (
                  <tr key={e.id}>
                    <td><strong>{e.name}</strong></td>
                    <td className="muted">{e.supplier_name || '—'}</td>
                    <td className="muted">{e.grn_no}</td>
                    <td className="muted">{e.expiry_date}</td>
                    <td className="right">{fmtQty(e.qty)} {e.unit}</td>
                    <td className="right">
                      <span className={`badge ${e.days_left < 0 ? 'bad' : e.days_left <= 7 ? 'amber' : 'ok'}`}>
                        {e.days_left < 0 ? t('လွန်ပြီး') : `${e.days_left} ${t('ရက်')}`}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
