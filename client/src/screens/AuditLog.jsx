import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty } from '../components/ui.jsx';
import { DataTableToolbar, Pagination } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { auditReason } from '../auditReasons.js';
import { useDatePreset } from '../reportRange.js';
import { downloadCsv } from '../csv.js';
import { shopDateTime12 } from '../time.js';

const ACTION_TONE = {
  item_cancel: 'bad',
  order_void: 'bad',
  paid_void: 'bad',
  bill_amend: 'amber',
  item_delete: 'bad',
  customer_delete: 'bad',
  price_override: 'amber',
  item_price: 'amber',
  item_avail: 'amber',
  settings_edit: 'amber',
  staff_edit: 'amber',
  qty_reduce: 'indigo',
  discount: 'indigo',
  discount_override: 'amber',
  credit_unpay: 'amber',
  stock_move: 'indigo',
  stock_count: 'indigo',
  item_edit: 'indigo',
  item_create: 'ok',
};

const ACTION_LABEL = {
  item_cancel: 'ဟင်း ပယ်ဖျက်',
  order_void: 'ဘောက်ချာ ပယ်ဖျက်',
  paid_void: 'ငွေရှင်းပြီး ဘောက်ချာ ပယ်ဖျက်',
  bill_amend: 'ဘီလ် ပြင်ဆင်',
  credit_unpay: 'အကြွေး ဆပ်မှု ပြန်ညှိ',
  price_override: 'ဈေးနှုန်း ပြင်ရန် ကြိုးစား',
  qty_reduce: 'အရေအတွက် လျှော့ချခြင်း',
  discount: 'လျှော့ငွေ ပေး',
  discount_override: 'ဆိုင်ရှင် PIN ဖြင့် လျှော့ငွေ',
  item_create: 'ဟင်း အသစ် ထည့်',
  item_edit: 'ဟင်း အချက်အလက် ပြင်',
  item_price: 'ဟင်း ဈေးနှုန်း ပြောင်း',
  item_avail: 'ရောင်းချမှု ဖွင့်/ပိတ်',
  item_delete: 'ဟင်း ဖျက်',
  stock_move: 'စတော့ လှုပ်ရှား',
  stock_count: 'စတော့ ရေတွက်',
  settings_edit: 'ဆက်တင် ပြင်',
  staff_edit: 'ဝန်ထမ်း အချက်အလက် ပြင်',
  customer_delete: 'အဖွဲ့ဝင် ဖျက်',
};

export default function AuditLog({ showToast }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('audit');
  const range = useDatePreset('d7');
  const { from, to } = range;
  const [action, setAction] = useState('');
  const [staffId, setStaffId] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ rows: [], total: 0, actions: [], staff: [] });
  const [loading, setLoading] = useState(true);

  const size = pageSize === 'all' ? 200 : pageSize;

  // one server round trip per keystroke used to bury the audit table under queries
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
      if (action) params.set('action', action);
      if (staffId) params.set('staff_id', staffId);
      if (searchQ) params.set('q', searchQ);
      setData(await api(`/audit-logs?${params.toString()}`));
    } catch (e) { showToast(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [from, to, action, staffId, searchQ, page, pageSize]);
  useEffect(() => { setPage(1); }, [from, to, action, staffId, searchQ, pageSize]);

  const actionLabel = (a) => t(ACTION_LABEL[a] || a);
  const reasonLabel = (r) => auditReason(r, t);
  const totalActions = useMemo(() => (data.actions || []).reduce((s, a) => s + a.n, 0), [data.actions]);

  const topActions = [...(data.actions || [])]
    .sort((a, b) => b.n - a.n)
    .slice(0, 3);
  const cardTone = (a) => ({ amber: 'amber', indigo: 'indigo', bad: 'rose' }[ACTION_TONE[a]] || 'indigo');

  const exportCsv = () => {
    downloadCsv(`audit-${from}-${to}.csv`,
      [t('အချိန်'), t('လုပ်ဆောင်ချက်'), t('ဝန်ထမ်း'), t('Order'), t('စားပွဲ'), t('ဟင်း'), t('အရေအတွက်'), t('ပမာဏ'), t('အကြောင်းပြချက်')],
      (data.rows || []).map(r => [
        shopDateTime12(r.created_at), actionLabel(r.action), r.actor_name || '', r.order_no || '', r.table_name || '',
        r.item_name || '', r.qty || '', r.amount || 0, reasonLabel(r)
      ]));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h2>{t('လုပ်ဆောင်မှုမှတ်တမ်း')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        searchPlaceholder={t('ဟင်း / ဘောက်ချာ / ဝန်ထမ်း / အကြောင်းပြချက် ရှာ')}
        range={range}
        filterGroups={[
          {
            key: 'staff',
            icon: 'users',
            label: t('ဝန်ထမ်း အားလုံး'),
            sheetTitle: t('ဝန်ထမ်း ရွေးရန်'),
            allLabel: t('ဝန်ထမ်း အားလုံး'),
            allValue: '',
            value: staffId,
            onChange: setStaffId,
            options: (data.staff || []).map((sp) => ({ value: String(sp.id), label: sp.name })),
          },
          {
            key: 'action',
            icon: 'shield',
            label: t('လုပ်ဆောင်ချက် အားလုံး'),
            sheetTitle: t('လုပ်ဆောင်ချက် ရွေးရန်'),
            allLabel: `${t('အားလုံး')} (${totalActions})`,
            allValue: '',
            value: action,
            onChange: setAction,
            options: (data.actions || []).map((a) => ({ value: a.action, label: actionLabel(a.action), count: a.n })),
          },
        ]}
        onExportExcel={exportCsv}
        exportLabel="CSV"
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('မှတ်တမ်း အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stat-grid compact">
        <div className="stat-card">
          <span>{t('မှတ်တမ်း စုစုပေါင်း')}</span>
          <strong>{data.total}</strong>
          <small className="muted">{from} → {to}</small>
        </div>
        {topActions.map((a) => (
          <div key={a.action} className={`stat-card ${cardTone(a.action)}`}>
            <span>{actionLabel(a.action)}</span>
            <strong>{a.n}</strong>
            <small className="muted">{Math.round((a.n / (totalActions || 1)) * 100)}%</small>
          </div>
        ))}
      </div>
      </SummarySection>

      <section className="panel">

        {loading ? (
          <div className="empty">{t('ဖတ်နေသည်…')}</div>
        ) : (data.rows || []).length === 0 ? (
          <Empty text={t('ဒီကာလအတွင်း မှတ်တမ်း မရှိပါ')} />
        ) : (
          <div className="table-wrap">
            <table className="table audit-table" style={{ width: '100%' }}>
              <colgroup>
                <col style={{ minWidth: '148px' }} />
                <col style={{ minWidth: '104px' }} />
                <col style={{ minWidth: '72px' }} />
                <col style={{ minWidth: '132px' }} />
                <col style={{ minWidth: '132px', width: '20%' }} />
                <col style={{ minWidth: '96px' }} />
                <col style={{ minWidth: '120px', width: '18%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>{t('အချိန်')}</th>
                  <th>{t('လုပ်ဆောင်ချက်')}</th>
                  <th>{t('ဝန်ထမ်း')}</th>
                  <th>{t('ဘောက်ချာ')}</th>
                  <th>{t('ဟင်း')}</th>
                  <th className="right">{t('ပမာဏ')}</th>
                  <th>{t('အကြောင်းပြချက်')}</th>
                </tr>
              </thead>
              <tbody>
                {(data.rows || []).map(r => (
                  <tr key={r.id}>
                    <td className="nowrap muted">{shopDateTime12(r.created_at)}</td>
                    <td><span className={`badge ${ACTION_TONE[r.action] || 'indigo'}`}>{actionLabel(r.action)}</span></td>
                    <td>{r.actor_name || '—'}</td>
                    <td className="audit-bill">
                      {r.order_no ? <strong>{r.order_no}</strong> : '—'}
                      {r.table_name ? <div><small className="muted">{r.table_name}</small></div> : null}
                    </td>
                    <td className="audit-item" title={r.item_name || ''}>
                      <div className="audit-item-row">
                        <span className="audit-item-name">{r.item_name || '—'}</span>
                        {r.qty ? <small className="muted nowrap">× {String(Math.round(r.qty * 1000) / 1000)}</small> : null}
                      </div>
                    </td>
                    <td className="right nowrap">{r.amount ? money(r.amount) : '—'}</td>
                    <td className="muted audit-reason" title={r.reason || ''}>{reasonLabel(r) || '—'}</td>
                  </tr>
                ))}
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
