import React, { useEffect, useMemo, useState } from 'react';
import { api, money, PAY_METHODS_FALLBACK, apiWithMeta } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { shopDate, shopDateTime } from '../time.js';
import { Icon, Modal, Field, ConfirmDialog } from '../components/ui.jsx';
import { DataTableToolbar, Pagination, LoadMoreBar } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { downloadCsv } from '../csv.js';

const CREDIT_METHODS = PAY_METHODS_FALLBACK.filter(m => m.code !== 'credit').map(m => [m.code, m.name]);
const initialOf = (name) => (name || '?').trim().slice(0, 1);
const PAGE_LIMIT = 200;

export default function Credits({ data, staff, reload, showToast, go }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('credits');
  const [rows, setRows] = useState([]);
  const [totalCount, setTotalCount] = useState(null);
  const [outstanding, setOutstanding] = useState(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState('open');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [settle, setSettle] = useState(null);
  const [settlePays, setSettlePays] = useState([]);
  const [undoRow, setUndoRow] = useState(null);

  /* The header sum is exact for the whole ledger; bootstrap only covers what was loaded. */
  const creditTotal = Number(outstanding ?? data.creditOutstanding ?? 0);
  const totalRows = totalCount ?? rows.length;

  /* Fetches run off the applied query, never the box mid-typing, so an appended page can
     never mix two searches. */
  const [appliedQ, setAppliedQ] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setAppliedQ(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);

  const params = () => {
    const p = new URLSearchParams({ limit: String(PAGE_LIMIT) });
    if (appliedQ) p.set('q', appliedQ);
    if (scope === 'all') p.set('all', '1');
    return p;
  };

  const load = async () => {
    setLoading(true);
    try {
      const p = params();
      p.set('offset', '0');
      const { rows: got, totalCount: total, totalOutstanding } = await apiWithMeta(`/credits?${p}`);
      setRows(got || []);
      setTotalCount(total);
      setOutstanding(totalOutstanding);
    } catch (e) {
      showToast(e.message);
    } finally {
      setLoading(false);
    }
  };

  const loadMore = async () => {
    setMoreBusy(true);
    try {
      const p = params();
      p.set('offset', String(rows.length));
      const { rows: got, totalCount: total } = await apiWithMeta(`/credits?${p}`);
      const seen = new Set(rows.map(r => r.id));
      setRows(prev => [...prev, ...(got || []).filter(r => !seen.has(r.id))]);
      if (total != null) setTotalCount(total);
    } catch (e) {
      showToast(e.message);
    } finally {
      setMoreBusy(false);
    }
  };

  useEffect(() => { load(); }, [appliedQ, scope, data.creditOutstanding]);
  useEffect(() => { setPage(1); }, [q, scope, pageSize]);

  const list = rows;

  const paged = useMemo(() => {
    if (pageSize === 'all') return list;
    const start = (page - 1) * pageSize;
    return list.slice(start, start + pageSize);
  }, [list, page, pageSize]);

  const payCredit = async () => {
    try {
      await api(`/credits/${settle.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ amount: settle.pay, method: settle.method || 'cash' })
      });
      setSettle(null);
      await load();
      await reload();
      showToast(t('အကြွေး ဖြတ်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  /* Opening the debt also lists what the customer has already paid off, so a repayment
     typed into the wrong bill can be found and undone. */
  const openSettle = (c, remain) => {
    setSettle({ ...c, pay: remain, method: 'cash' });
    setSettlePays([]);
    api(`/credits/${c.id}/payments`).then(setSettlePays).catch(() => {});
  };

  const confirmUndoPay = async (why) => {
    const row = undoRow;
    if (!row) return;
    setUndoRow(null);
    try {
      await api(`/credit-payments/${row.id}`, { method: 'DELETE', body: JSON.stringify({ reason: why.trim() }) });
      const all = await api('/credits?all=1&limit=500');
      const cur = all.find(c => c.id === settle.id);
      if (cur) setSettle({ ...cur, pay: Math.max(0, Number(cur.amount || 0) - Number(cur.paid || 0)), method: 'cash' });
      setSettlePays(await api(`/credits/${settle.id}/payments`));
      await load();
      await reload();
      showToast(t('အကြွေး ဆပ်မှု ပြန်ညှိပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  const exportCsv = async () => {
    const p = params();
    p.set('limit', '500');
    let out = [];
    try {
      for (let offset = 0; ;) {
        p.set('offset', String(offset));
        const { rows: chunk, totalCount } = await apiWithMeta(`/credits?${p}`);
        out = out.concat(chunk || []);
        offset += (chunk || []).length;
        if (!chunk?.length || offset >= Number(totalCount ?? offset)) break;
      }
    } catch (e) { return showToast(e.message); }
    downloadCsv('credits.csv',
      [t('အဖွဲ့ဝင်'), t('Order'), t('ရက်စွဲ'), t('စုစုပေါင်း'), t('ဖြတ်ပြီး'), t('ကျန်ငွေ')],
      out.map(c => [
        c.customer_name || '', c.order_no || '', c.created_at ? shopDate(c.created_at) : '',
        c.amount || 0, c.paid || 0, Number(c.amount || 0) - Number(c.paid || 0)
      ]));
    showToast(t('CSV ရယူပြီးပါပြီ'));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h2>{t('အကြွေး')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        searchPlaceholder={t('အဖွဲ့ဝင် / ဖုန်း / Order ရှာ')}
        filterGroups={[{
          key: 'scope',
          icon: 'clock',
          label: t('မဆပ်ရသေးသော'),
          sheetTitle: t('အကြွေး ပုံအလိုက် ရွေးရန်'),
          allValue: 'open',
          value: scope,
          onChange: setScope,
          options: [{ value: 'all', label: `${t('အားလုံး')} (${totalRows})` }],
        }]}
        secondaryTools={[{ key: 'members', icon: 'users', label: t('အဖွဲ့ဝင်'), onClick: () => go('members') }]}
        onExportExcel={list.length ? exportCsv : null}
        exportLabel="CSV"
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('အကြွေး အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stat-grid compact">
        <div className="stat-card rose">
          <span><Icon name="receipt" size={14} /> {t('ကျန်ငွေ အကြွေး')}</span>
          <strong>{money(creditTotal)}</strong>
        </div>
        <div className="stat-card indigo">
          <span><Icon name="wallet" size={14} /> {t('အကြွေး မှတ်တမ်း')}</span>
          <strong>{totalRows}</strong>
        </div>
      </div>
      </SummarySection>

      {loading ? (
        <div className="empty">{t('ဖတ်နေသည်…')}</div>
      ) : list.length === 0 ? (
        <div className="empty member-empty">
          <span className="member-empty-icon rose"><Icon name="receipt" size={22} /></span>
          <strong>{t('အကြွေး မရှိပါ')}</strong>
          <p className="muted small">{t('အကြွေး မှတ်တမ်း မရှိသေးပါ')}</p>
        </div>
      ) : (
        <section className="panel member-credits">
          <div className="panel-head">
            <h3><Icon name="clock" size={16} /> {t('အကြွေး မှတ်တမ်း')}</h3>
            <span className="muted small">{t('ကျန်ငွေ')} {money(creditTotal)}</span>
          </div>
          <div className="credit-list">
            {paged.map(c => {
              const remain = Number(c.amount || 0) - Number(c.paid || 0);
              const settled = !!c.settled_at || remain <= 0;
              return (
                <button type="button" className="credit-row" key={c.id} onClick={() => openSettle(c, remain)}>
                  <span className="credit-avatar">{initialOf(c.customer_name)}</span>
                  <span className="credit-main">
                    <span className="credit-name-row">
                      <strong>{c.customer_name || t('အဖွဲ့ဝင်')}</strong>
                      {c.order_no ? <span className="credit-order">#{c.order_no}</span> : null}
                    </span>
                    <span className="credit-meta">
                      {c.created_at ? `${shopDate(c.created_at)} · ` : ''}
                      {t('ဖြတ်ပြီး')} {money(c.paid || 0)}
                    </span>
                  </span>
                  <span className="credit-amount">
                    <strong>{money(remain)}</strong>
                    <small>{t('ကျန်ငွေ')}</small>
                  </span>
                  <span className={`credit-act ${settled ? 'is-done' : ''}`}>{settled ? t('မှတ်တမ်း ကြည့်ရန်') : t('ငွေဆပ်မည်')}</span>
                </button>
              );
            })}
          </div>
          <Pagination
            currentPage={page}
            pageSize={pageSize}
            totalItems={list.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
          <LoadMoreBar shown={rows.length} total={totalRows} loading={moreBusy} onLoadMore={loadMore} />
        </section>
      )}

      {settle && (
        <Modal title={`${settle.customer_name} — ${t('အကြွေး')}`} onClose={() => setSettle(null)} footer={<>
          <button className="btn ghost" onClick={() => setSettle(null)}>{t('မလုပ်တော့')}</button>
          <button className="btn" onClick={payCredit} disabled={!(Number(settle.pay) > 0) || settle.amount - settle.paid <= 0}>
            {t('ဖြတ်မည်')}
          </button>
        </>}>
          <div className="pay-summary">
            <div className="row between"><span>{t('အကြွေး စုစုပေါင်း')}</span><strong>{money(settle.amount)}</strong></div>
            <div className="row between"><span>{t('ဖြတ်ပြီး')}</span><span>{money(settle.paid)}</span></div>
            <div className="row between total"><span>{t('ကျန်ငွေ')}</span><strong>{money(settle.amount - settle.paid)}</strong></div>
          </div>
          <Field label={t('ဖြတ်မည့် ငွေ')}>
            <input type="number" value={settle.pay} onChange={e => setSettle({ ...settle, pay: e.target.value })} />
          </Field>
          <Field label={t('ငွေပေးချေနည်း')}>
            <select value={settle.method || 'cash'} onChange={e => setSettle({ ...settle, method: e.target.value })}>
              {CREDIT_METHODS.map(([code, label]) => <option key={code} value={code}>{t(label)}</option>)}
            </select>
          </Field>
          {settlePays.length > 0 && (
            <div className="credit-pays">
              <span className="muted small">{t('ဆပ်မှု မှတ်တမ်း')}</span>
              {settlePays.map(p => (
                <div className="credit-pay-row" key={p.id}>
                  <span className="credit-pay-when">{shopDateTime(p.paid_at)}</span>
                  <span className="credit-pay-amt">{money(p.amount)}</span>
                  <span className="muted small">{t(p.method_name || p.method)}</span>
                  {staff?.role === 'owner' && (
                    <button type="button" className="btn ghost sm" onClick={() => setUndoRow(p)}>
                      <Icon name="undo" size={14} /> {t('ပြန်ညှိ')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}
      {undoRow && (
        <ConfirmDialog
          title={t('အကြွေး ဆပ်မှု ပြန်ညှိမည်')}
          message={t('ဆပ်မှုကို ပြန်ညှိမည် — အကြွေး ပြန်တိုးပြီး အဲဒီနေ့ ကောင်တာစာရင်းမှ ငွေ ပြန်လျော့မည်။ ဆက်လုပ်မလား?')}
          detail={<><strong>{settle?.customer_name || ''}</strong><span>{money(undoRow.amount)}</span></>}
          reason={t('ပြန်ညှိရသည့် အကြောင်းပြချက်')}
          confirmLabel={t('ပြန်ညှိမည်')}
          onConfirm={confirmUndoPay}
          onCancel={() => setUndoRow(null)}
        />
      )}
    </div>
  );
}
