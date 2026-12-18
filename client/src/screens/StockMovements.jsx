import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty, PageToolbar } from '../components/ui.jsx';
import { Pagination } from '../components/DataTableToolbar.jsx';
import { downloadCsv } from '../csv.js';
import { shopDateTime12 } from '../time.js';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };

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
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => ymd(new Date()));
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
        <div className="row gap wrap">
          <button type="button" className="btn ghost" onClick={exportCsv} disabled={!(data.rows || []).length}>
            <Icon name="download" size={16} /> <span className="hide-mobile">CSV</span>
          </button>
        </div>
      </div>

      <PageToolbar
        search={q}
        onSearch={setQ}
        placeholder={t('ပစ္စည်း / ဝန်ထမ်း / Order / GRN / မှတ်ချက် ရှာ')}
        end={
          <>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t('မှ')} />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('အထိ')} />
          </>
        }
      >
        {[['today', t('ယနေ့'), 0], ['7', t('၇ ရက်'), 6], ['30', t('၃၀ ရက်'), 29]].map(([key, label, back]) => {
          const activeRange = key === 'today'
            ? from === ymd(new Date()) && to === ymd(new Date())
            : from === daysAgo(back) && to === ymd(new Date());
          return (
            <button key={key} type="button" className={`chip ${activeRange ? 'on' : ''}`}
              onClick={() => { setFrom(daysAgo(back)); setTo(ymd(new Date())); }}>
              {label}
            </button>
          );
        })}
      </PageToolbar>

      <div className="chips">
        <button type="button" className={`chip ${type === '' ? 'on' : ''}`} onClick={() => setType('')}>
          {t('အားလုံး')} ({typeTotal})
        </button>
        {(data.types || []).map(x => (
          <button key={x.type} type="button" className={`chip ${type === x.type ? 'on' : ''}`}
            onClick={() => setType(type === x.type ? '' : x.type)}>
            {typeLabel(x.type)} ({x.n})
          </button>
        ))}
        <span className="muted small">{data.total || 0} {t('မှတ်တမ်း')}</span>
      </div>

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
