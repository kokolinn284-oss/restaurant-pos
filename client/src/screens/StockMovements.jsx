import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty } from '../components/ui.jsx';
import { DataTableToolbar, Pagination } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { useDatePreset } from '../reportRange.js';
import { downloadCsv } from '../csv.js';
import { shopDateTime12 } from '../time.js';

const MOVE_LABEL = {
  in: 'ဝင်',
  out: 'ထွက်',
  sale: 'အရောင်း အတွက် နုတ်',
  sale_cancel: 'ပြန်သွင်း',
  waste: 'ပျက်စီး / အလေအလွင့်',
  adjust: 'ညှိ',
  purchase: 'အဝယ်မှ ဝင်',
  transfer: 'လွှဲပြောင်း'
};

const MOVE_TONE = {
  in: 'ok',
  purchase: 'ok',
  sale: 'indigo',
  sale_cancel: 'ok',
  out: 'amber',
  waste: 'bad',
  adjust: 'indigo',
  transfer: 'amber'
};

const fmtQty = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000);

export default function StockMovements({ showToast }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('stock-moves');
  const range = useDatePreset('d7');
  const { from, to } = range;
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ rows: [], total: 0, types: [] });
  const [loading, setLoading] = useState(true);

  const size = pageSize === 'all' ? 200 : pageSize;
  const [searchQ, setSearchQ] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setSearchQ(q.trim()), 350);
    return () => clearTimeout(id);
  }, [q]);

  const load = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        from, to,
        limit: String(size),
        offset: String((page - 1) * size)
      });
      if (type) params.set('type', type);
      if (searchQ) params.set('q', searchQ);
      setData(await api(`/stock-moves?${params.toString()}`));
    } catch (e) { showToast(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [from, to, type, searchQ, page, pageSize]);
  useEffect(() => { setPage(1); }, [from, to, type, searchQ, pageSize]);

  const typeLabel = (k) => (MOVE_LABEL[k] ? t(MOVE_LABEL[k]) : k);
  const typeTotal = (data.types || []).reduce((s, x) => s + Number(x.n || 0), 0);
  const topTypes = [...(data.types || [])]
    .sort((a, b) => Number(b.n) - Number(a.n))
    .slice(0, 3);

  const exportCsv = () => {
    downloadCsv(`stock-moves-${from}-${to}.csv`,
      [t('အချိန်'), t('ပစ္စည်း'), t('အမျိုးအစား'), t('အရေအတွက်'), t('လက်ကျန်'), t('ဝန်ထမ်း'), t('ကိုးကား'), t('အကြောင်းပြချက်')],
      (data.rows || []).map(r => {
        const qty = Number(r.qty) || 0;
        return [
          shopDateTime12(r.created_at), r.item_name, typeLabel(r.type),
          `${qty < 0 ? '-' : '+'}${fmtQty(Math.abs(qty))}`,
          r.balance_after ?? '',
          r.staff_name || '', r.order_no || r.grn_no || '',
          [r.reason, r.note].filter(Boolean).join(' · ')
        ];
      }));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h2>{t('စတော့ လှုပ်ရှားမှုများ')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        searchPlaceholder={t('ပစ္စည်း / ဝန်ထမ်း / Order / GRN / မှတ်ချက် ရှာ')}
        range={range}
        filterGroups={[{
          key: 'type',
          icon: 'arrow',
          label: t('အမျိုးအစား အားလုံး'),
          sheetTitle: t('လှုပ်ရှားမှု အမျိုးအစား ရွေးရန်'),
          allLabel: `${t('အားလုံး')} (${typeTotal})`,
          allValue: '',
          value: type,
          onChange: setType,
          options: (data.types || []).map((x) => ({ value: x.type, label: typeLabel(x.type), count: x.n })),
        }]}
        onExportExcel={(data.rows || []).length ? exportCsv : null}
        exportLabel="CSV"
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('လှုပ်ရှားမှု အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stat-grid compact">
        <div className="stat-card">
          <span>{t('စုစုပေါင်း လှုပ်ရှားမှု')}</span>
          <strong>{data.total}</strong>
          <small className="muted">{from} → {to}</small>
        </div>
        {topTypes.map((x) => (
          <div key={x.type} className="stat-card indigo">
            <span>{typeLabel(x.type)}</span>
            <strong>{x.n}</strong>
            <small className="muted">{Math.round((Number(x.n) / (typeTotal || 1)) * 100)}%</small>
          </div>
        ))}
      </div>
      </SummarySection>

      <section className="panel">
        <div className="panel-head">
          <h3><Icon name="arrow" size={16} /> {t('စတော့ လှုပ်ရှားမှုများ')}</h3>
        </div>
        {loading ? (
          <div className="empty">{t('ဖတ်နေသည်…')}</div>
        ) : (data.rows || []).length === 0 ? (
          <Empty text={t('ဒီကာလအတွင်း လှုပ်ရှားမှု မရှိပါ')} />
        ) : (
          <div className="table-wrap">
            <table className="table" style={{ tableLayout: 'fixed', width: '100%' }}>
              <colgroup>
                <col style={{ width: '14%' }} />
                <col style={{ width: '20%' }} />
                <col style={{ width: '13%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '22%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>{t('အချိန်')}</th>
                  <th>{t('ပစ္စည်း')}</th>
                  <th>{t('အမျိုးအစား')}</th>
                  <th className="right">{t('အရေအတွက်')}</th>
                  <th>{t('ဝန်ထမ်း')}</th>
                  <th>{t('ကိုးကား')}</th>
                  <th>{t('အကြောင်းပြချက်')}</th>
                </tr>
              </thead>
              <tbody>
                {(data.rows || []).map(r => {
                  const qty = Number(r.qty) || 0;
                  const ref = r.order_no || r.grn_no;
                  const note = [r.reason, r.note].filter(Boolean).join(' · ');
                  return (
                    <tr key={r.id}>
                      <td className="nowrap muted">{shopDateTime12(r.created_at)}</td>
                      <td>
                        <strong>{r.item_name}</strong>
                        {r.unit ? <div><small className="muted">{r.unit}</small></div> : null}
                      </td>
                      <td>
                        <span className={`badge ${MOVE_TONE[r.type] || 'indigo'}`}>{typeLabel(r.type)}</span>
                      </td>
                      <td className={`right nowrap ${qty < 0 ? 'neg' : 'pos'}`}>
                        <strong>{qty < 0 ? '-' : '+'}{fmtQty(Math.abs(qty))}</strong>
                      </td>
                      <td>{r.staff_name || '—'}</td>
                      <td className="nowrap">{ref ? <strong>{ref}</strong> : '—'}</td>
                      <td className="muted" style={{ maxWidth: 220, whiteSpace: 'normal' }}>{note || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          currentPage={page}
          pageSize={pageSize}
          totalItems={data.total || 0}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </section>
    </div>
  );
}
