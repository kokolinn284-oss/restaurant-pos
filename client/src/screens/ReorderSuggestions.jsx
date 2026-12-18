import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty } from '../components/ui.jsx';
import { DataTableToolbar, Pagination } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { downloadCsv } from '../csv.js';

const fmtQty = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000);
const RANGES = [7, 14, 30];

export default function ReorderSuggestions({ showToast, go }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('reorder');
  const [days, setDays] = useState(7);
  const [data, setData] = useState({ rows: [], totalCost: 0, coverDays: 7 });
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState({ field: 'est_cost', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api(`/inventory/suggestions?days=${days}`));
    } catch (e) {
      showToast(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [days]);
  useEffect(() => { setPage(1); }, [q, days, sort.field, sort.dir, pageSize]);

  const rows = data.rows || [];

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = rows.filter(r => !needle
      || (r.name || '').toLowerCase().includes(needle)
      || (r.supplier_name || '').toLowerCase().includes(needle));
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = a[sort.field];
      const vb = b[sort.field];
      if (typeof va === 'string' || typeof vb === 'string') {
        return String(va || '').localeCompare(String(vb || '')) * dir;
      }
      return ((Number(va) || 0) - (Number(vb) || 0)) * dir;
    });
  }, [rows, q, sort]);

  const paged = useMemo(() => {
    if (pageSize === 'all') return list;
    const start = (page - 1) * pageSize;
    return list.slice(start, start + pageSize);
  }, [list, page, pageSize]);

  const toggleSort = (field) => setSort(s => ({
    field,
    dir: s.field === field && s.dir === 'desc' ? 'asc' : 'desc'
  }));
  const sortMark = (field) => (sort.field === field ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : '');

  const exportCsv = () => {
    downloadCsv(`reorder-${days}d.csv`,
      [t('ပစ္စည်း'), t('လက်ကျန်'), t('တစ်ရက် သုံး'), t('သတိပေးအဆင့်'), t('ကုန်သည်'), t('အကြံပြု အရေအတွက်'), t('ခန့်မှန်း ကုန်ကျစရိတ်')],
      list.map(r => [
        r.name, fmtQty(r.qty), fmtQty(r.avg_daily), r.reorder_level || 0,
        r.supplier_name || '', r.suggest_qty, r.est_cost
      ]));
    showToast(t('CSV ရယူပြီးပါပြီ'));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h2>{t('မှာယူရန် အကြံပြုချက်')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        searchPlaceholder={t('ပစ္စည်း / ကုန်သည် ရှာ')}
        filterGroups={[{
          key: 'horizon',
          icon: 'calendar',
          label: t('ဖုံးလွှမ်းရက်'),
          sheetTitle: t('ဖုံးလွှမ်းရက် ရွေးရန်'),
          allValue: String(RANGES[0]),
          value: String(days),
          onChange: (v) => setDays(Number(v)),
          options: RANGES.map((d) => ({ value: String(d), label: `${d} ${t('ရက်')}` })),
        }]}
        secondaryTools={[
          { key: 'recalc', icon: 'arrow', label: t('ပြန် တွက်ချက်'), onClick: load },
          { key: 'purchasing', icon: 'cart', label: t('မှာယူမည်'), onClick: () => go('purchasing') },
        ]}
        onExportExcel={list.length ? exportCsv : null}
        exportLabel="CSV"
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('မှာယူရန် အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stats-grid">
        <div className="stat-card">
          <span><Icon name="cart" size={14} /> {t('မှာယူရန် အကြံပြုချက်')}</span>
          <strong>{rows.length}</strong>
          <small className="muted">{t('ပစ္စည်း')}</small>
        </div>
        <div className="stat-card amber">
          <span><Icon name="cash" size={14} /> {t('ခန့်မှန်း ကုန်ကျစရိတ်')}</span>
          <strong>{money(data.totalCost || 0)}</strong>
        </div>
        <div className="stat-card indigo">
          <span><Icon name="calendar" size={14} /> {t('ဖုံးလွှမ်းရက်')}</span>
          <strong>{data.coverDays} {t('ရက်')}</strong>
        </div>
      </div>
      </SummarySection>

      <section className="panel">
        <div className="panel-head">
          <h3>
            <Icon name="cart" size={16} /> {t('မှာယူရန် အကြံပြုချက်')}
            <span className="muted small">
              {' '}· {t('လာမည့်')} {data.coverDays} {t('ရက် အတွက်')} · {money(data.totalCost || 0)}
            </span>
          </h3>
        </div>
        {loading ? (
          <div className="empty">{t('ဖတ်နေသည်…')}</div>
        ) : list.length === 0 ? (
          <Empty text={t('မှာယူရန် လိုအပ်သော ပစ္စည်း မရှိပါ')} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th><button type="button" className="link-btn small" onClick={() => toggleSort('name')}>{t('ပစ္စည်း')}{sortMark('name')}</button></th>
                  <th className="right"><button type="button" className="link-btn small" onClick={() => toggleSort('qty')}>{t('လက်ကျန်')}{sortMark('qty')}</button></th>
                  <th className="right"><button type="button" className="link-btn small" onClick={() => toggleSort('avg_daily')}>{t('တစ်ရက် သုံး')}{sortMark('avg_daily')}</button></th>
                  <th className="right"><button type="button" className="link-btn small" onClick={() => toggleSort('reorder_level')}>{t('သတိပေးအဆင့်')}{sortMark('reorder_level')}</button></th>
                  <th>{t('ကုန်သည်')}</th>
                  <th className="right"><button type="button" className="link-btn small" onClick={() => toggleSort('suggest_qty')}>{t('အကြံပြု အရေအတွက်')}{sortMark('suggest_qty')}</button></th>
                  <th className="right"><button type="button" className="link-btn small" onClick={() => toggleSort('est_cost')}>{t('ခန့်မှန်း ကုန်ကျစရိတ်')}{sortMark('est_cost')}</button></th>
                </tr>
              </thead>
              <tbody>
                {paged.map(r => (
                  <tr key={r.item_id}>
                    <td><strong>{r.name}</strong> <small className="muted">{r.unit}</small></td>
                    <td className="right">{fmtQty(r.qty)}</td>
                    <td className="right">{fmtQty(r.avg_daily)}</td>
                    <td className="right">{r.reorder_level || 0}</td>
                    <td className="muted">{r.supplier_name || '—'}</td>
                    <td className="right"><strong>+{r.suggest_qty}</strong></td>
                    <td className="right amount">{money(r.est_cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          currentPage={page}
          pageSize={pageSize}
          totalItems={list.length}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </section>
    </div>
  );
}
