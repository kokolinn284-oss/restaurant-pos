import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty, PageToolbar } from '../components/ui.jsx';
import { Chip3D, QuerySheet, SheetOption } from '../components/datapos.jsx';
import { Pagination } from '../components/DataTableToolbar.jsx';
import { downloadCsv } from '../csv.js';
import { shopDateTime12 } from '../time.js';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };

const ACTION_TONE = {
  item_cancel: 'bad',
  order_void: 'bad',
  paid_void: 'bad',
  item_delete: 'bad',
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
  credit_unpay: 'အကြွေး ဆပ်မှု ပြန်ညှိ',
  price_override: 'ဈေးနှုန်း ပြင်ရန် ကြိုးစား',
  qty_reduce: 'အရေအတွက် လျှော့',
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
  staff_edit: 'ဝန်ထမ်း ပြင်',
};

export default function AuditLog({ showToast }) {
  const { t } = useI18n();
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => ymd(new Date()));
  const [action, setAction] = useState('');
  const [staffId, setStaffId] = useState('');
  const [staffSheet, setStaffSheet] = useState(false);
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
  const totalActions = useMemo(() => (data.actions || []).reduce((s, a) => s + a.n, 0), [data.actions]);

  const exportCsv = () => {
    downloadCsv(`audit-${from}-${to}.csv`,
      [t('အချိန်'), t('လုပ်ဆောင်ချက်'), t('ဝန်ထမ်း'), t('Order'), t('စားပွဲ'), t('ဟင်း'), t('အရေအတွက်'), t('ပမာဏ'), t('အကြောင်းပြချက်')],
      (data.rows || []).map(r => [
        shopDateTime12(r.created_at), actionLabel(r.action), r.actor_name || '', r.order_no || '', r.table_name || '',
        r.item_name || '', r.qty || '', r.amount || 0, r.reason || ''
      ]));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h2>{t('လုပ်ဆောင်မှုမှတ်တမ်း')}</h2>
        </div>
        <div className="row gap wrap">
          <button type="button" className="btn ghost" onClick={exportCsv}>
            <Icon name="download" size={16} /> <span className="hide-mobile">CSV</span>
          </button>
        </div>
      </div>

      <PageToolbar
        search={q}
        onSearch={setQ}
        placeholder={t('ဟင်း / ဘောက်ချာ / ဝန်ထမ်း / အကြောင်းပြချက် ရှာ')}
        end={
          <>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t('မှ')} />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('အထိ')} />
          </>
        }
      >
        {[['today', t('ယနေ့'), 0], ['7', t('၇ ရက်'), 6], ['30', t('၃၀ ရက်'), 29]].map(([key, label, back]) => {
          const activeRange = key === 'today' ? from === ymd(new Date()) && to === ymd(new Date()) : from === daysAgo(back) && to === ymd(new Date());
          return (
            <button
              key={key}
              type="button"
              className={`chip ${activeRange ? 'on' : ''}`}
              onClick={() => { setFrom(daysAgo(back)); setTo(ymd(new Date())); }}
            >
              {label}
            </button>
          );
        })}
        <Chip3D
          tone="filter"
          icon="users"
          label={staffId ? ((data.staff || []).find(s => s.id === Number(staffId))?.name || t('ဝန်ထမ်း')) : t('ဝန်ထမ်း အားလုံး')}
          onClick={() => setStaffSheet(true)}
          title={t('ဝန်ထမ်း အားလုံး')}
        />
      </PageToolbar>

      <div className="chips">
        <button type="button" className={`chip ${action === '' ? 'on' : ''}`} onClick={() => setAction('')}>
          {t('အားလုံး')} ({totalActions})
        </button>
        {(data.actions || []).map(a => (
          <button
            key={a.action}
            type="button"
            className={`chip ${action === a.action ? 'on' : ''}`}
            onClick={() => setAction(action === a.action ? '' : a.action)}
          >
            {actionLabel(a.action)} ({a.n})
          </button>
        ))}
        <span className="muted small">{data.total || 0} {t('မှတ်တမ်း')}</span>
      </div>

      <section className="panel">

        {staffSheet && (
          <QuerySheet
            title={t('ဝန်ထမ်း အားလုံး')}
            tone="filter"
            icon="users"
            onClose={() => setStaffSheet(false)}
            onReset={() => { setStaffId(''); setStaffSheet(false); }}
            onApply={() => setStaffSheet(false)}
            dirty
          >
            <SheetOption
              label={t('ဝန်ထမ်း အားလုံး')}
              selected={staffId === ''}
              onClick={() => { setStaffId(''); setStaffSheet(false); }}
            />
            {(data.staff || []).map(s => (
              <SheetOption
                key={s.id}
                label={s.name}
                selected={staffId === String(s.id)}
                onClick={() => { setStaffId(String(s.id)); setStaffSheet(false); }}
              />
            ))}
          </QuerySheet>
        )}

        {loading ? (
          <div className="empty">{t('ဖတ်နေသည်…')}</div>
        ) : (data.rows || []).length === 0 ? (
          <Empty text={t('ဒီကာလအတွင်း မှတ်တမ်း မရှိပါ')} />
        ) : (
          <div className="table-wrap">
            <table className="table" style={{ width: '100%' }}>
              <colgroup>
                <col style={{ minWidth: '152px', width: '15%' }} />
                <col style={{ minWidth: '132px', width: '15%' }} />
                <col style={{ minWidth: '76px', width: '9%' }} />
                <col style={{ minWidth: '110px', width: '12%' }} />
                <col style={{ minWidth: '180px', width: '23%' }} />
                <col style={{ minWidth: '92px', width: '10%' }} />
                <col style={{ minWidth: '130px', width: '16%' }} />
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
                    <td className="nowrap">
                      {r.order_no ? <strong>{r.order_no}</strong> : '—'}
                      {r.table_name ? <div><small className="muted">{r.table_name}</small></div> : null}
                    </td>
                    <td title={r.item_name || ''}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, minWidth: 0 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.item_name || '—'}</span>
                        {r.qty ? <small className="muted nowrap">× {String(Math.round(r.qty * 1000) / 1000)}</small> : null}
                      </div>
                    </td>
                    <td className="right nowrap">{r.amount ? money(r.amount) : '—'}</td>
                    <td className="muted" style={{ maxWidth: 220, whiteSpace: 'normal' }}>{r.reason || '—'}</td>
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
