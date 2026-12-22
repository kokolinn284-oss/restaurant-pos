import React, { useEffect, useState } from 'react';
import { api, money, today, apiWithMeta } from '../api.js';
import { printReceiptViaBluetooth } from '../ble.js';
import { printReceiptViaNetwork } from '../receiptImage.js';
import { printReceiptSheet } from '../receipt.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, ConfirmDialog } from '../components/ui.jsx';
import { DataTableToolbar, Pagination, LoadMoreBar } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { useDatePreset } from '../reportRange.js';
import Receipt from '../components/Receipt.jsx';
import AmendBillModal from '../components/AmendBillModal.jsx';
import { downloadCsv } from '../csv.js';
import { shopDate, shopTime, shopDateTime } from '../time.js';

const dayKey = (o) => shopDate(o.closed_at || o.opened_at) || '—';
const HIST_PAGE = 200;

export default function DailySales({ data, staff, showToast, billPerms }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('sales');
  const range = useDatePreset('today');
  const { from, to } = range;
  const [status, setStatus] = useState('paid');
  const statusOptions = [
    { value: 'paid', label: t('ရှင်းပြီး') },
    { value: 'void', label: t('ပယ်ဖျက်ပြီး') },
    { value: 'all', label: t('အားလုံး') },
  ];
  const [q, setQ] = useState('');
  const [history, setHistory] = useState([]);
  const [totalCount, setTotalCount] = useState(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [histDaily, setHistDaily] = useState([]);
  const [receipt, setReceipt] = useState(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [amendOpen, setAmendOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const settings = data?.settings || {};

  /* Enter applies a typed query, clearing the box applies the empty one, and every fetch
     reads the applied value so an appended page never mixes two searches. */
  const [appliedQ, setAppliedQ] = useState('');
  useEffect(() => { if (!q.trim() && appliedQ) setAppliedQ(''); }, [q, appliedQ]);

  const historyParams = () => {
    const p = new URLSearchParams({ from, to, status });
    if (appliedQ) p.set('q', appliedQ);
    return p;
  };

  const loadHistory = async () => {
    try {
      const params = historyParams();
      params.set('limit', String(HIST_PAGE));
      params.set('offset', '0');
      /* the summary cards need the reports module; a cashier without reports.view
         must still get the bill list instead of an empty screen */
      const [hist, days] = await Promise.allSettled([
        apiWithMeta(`/orders/history?${params}`),
        api(`/reports/daily?from=${from}&to=${to}`)
      ]);
      if (hist.status === 'fulfilled') {
        setHistory(hist.value.rows || []);
        setTotalCount(hist.value.totalCount);
      } else {
        setHistory([]);
        setTotalCount(null);
        showToast(hist.reason?.message || String(hist.reason));
      }
      setHistDaily(days.status === 'fulfilled' ? days.value : []);
    } catch (e) { showToast(e.message); }
  };

  const loadMore = async () => {
    setMoreBusy(true);
    try {
      const params = historyParams();
      params.set('limit', String(HIST_PAGE));
      params.set('offset', String(history.length));
      const { rows, totalCount } = await apiWithMeta(`/orders/history?${params}`);
      const seen = new Set(history.map(o => o.id));
      setHistory(prev => [...prev, ...(rows || []).filter(o => !seen.has(o.id))]);
      if (totalCount != null) setTotalCount(totalCount);
    } catch (e) { showToast(e.message); }
    finally { setMoreBusy(false); }
  };

  useEffect(() => { loadHistory(); }, [from, to, status, appliedQ]);
  useEffect(() => { setPage(1); }, [from, to, status]);

  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(history.length / pageSize));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  const runSearch = () => { setPage(1); setAppliedQ(q.trim()); };

  const openReceipt = async (id) => {
    try { setReceipt(await api(`/orders/${id}`)); }
    catch (e) { showToast(e.message); }
  };

  const printReceipt = async () => {
    if (!receipt) return;
    try {
      const mode = settings.printer_mode || 'browser';
      const url = `/print/receipt/${receipt.id}`;
      if (mode === 'bluetooth') await printReceiptViaBluetooth(receipt, settings, t);
      else if (mode === 'network') await printReceiptViaNetwork({ url, order: receipt, settings, t });
      else await api(url, { method: 'POST' });
      showToast(t('ပရင့် ပို့ပြီးပါပြီ'));
    } catch (e) { showToast(`${t('ပရင့် မအောင်မြင်ပါ')} — ${e.message}`); }
  };

  /* A bill already paid can still be wrong (wrong table, guest left, cashier mistyped).
     Taking it out also removes its money, credit and points; the reason is kept in the
     audit log. Who may do it: the owner always, a role granted sales.delete, anyone
     else with an owner PIN keyed at confirm time. */
  const voidPaid = () => {
    if (receipt) setVoidOpen(true);
  };

  const confirmVoidPaid = async (why, ownerPin) => {
    if (!receipt) return;
    try {
      await api(`/orders/${receipt.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: why, ownerPin })
      });
      setVoidOpen(false);
      setReceipt(null);
      await loadHistory();
      showToast(t('အော်ဒါ ပယ်ဖျက်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  /* The amend modal re-sells the bill with corrected numbers; the receipt behind it is
     stale the moment it saves, so refetch it and hand the staff a fresh bill to reprint. */
  const applyAmend = async () => {
    setAmendOpen(false);
    const id = receipt?.id;
    try {
      if (id) setReceipt(await api(`/orders/${id}`));
    } catch { setReceipt(null); }
    await loadHistory();
  };

  const exportHistory = async () => {
    const params = historyParams();
    params.set('limit', '500');
    let rows = [];
    try {
      for (let offset = 0; ;) {
        params.set('offset', String(offset));
        const { rows: chunk, totalCount: total } = await apiWithMeta(`/orders/history?${params}`);
        rows = rows.concat(chunk || []);
        offset += (chunk || []).length;
        if (!chunk?.length || offset >= Number(total ?? offset)) break;
      }
    } catch (e) { return showToast(e.message); }
    downloadCsv(`orders-${from}_${to}.csv`,
      [t('Order'), t('ရက်စွဲ'), t('စားပွဲ'), t('အမျိုးအစား'), t('ပစ္စည်း'), t('စုစုပေါင်း'), t('လျော့ငွေ'), t('ကျသင့်ငွေ'), t('အခြေအနေ')],
      rows.map(o => [
        o.order_no, shopDateTime(o.closed_at || o.opened_at), o.table_name || '',
        o.type === 'dine_in' ? t('စားပွဲ') : o.type === 'delivery' ? t('ပို့ဆောင်') : t('ပါဆယ်'),
        o.item_count, o.subtotal, o.discount, o.total,
        o.status === 'void' ? t('ပယ်ဖျက်ပြီး') : t('ရှင်းပြီး')
      ]));
    showToast(t('CSV ရယူပြီးပါပြီ'));
  };

  const orderCount = histDaily.reduce((s, d) => s + Number(d.orders || 0), 0);
  const salesTotal = histDaily.reduce((s, d) => s + Number(d.total || 0), 0);
  const discountTotal = histDaily.reduce((s, d) => s + Number(d.discount || 0), 0);
  const avgTicket = orderCount ? Math.round(salesTotal / orderCount) : 0;

  const dayTotals = {};
  history.forEach((o) => {
    const key = dayKey(o);
    const bucket = (dayTotals[key] ||= { count: 0, total: 0 });
    bucket.count += 1;
    if (o.status === 'paid') bucket.total += Number(o.total || 0);
  });

  /* "1 order" / "3 orders" — the count word is separate so each language keeps
     its own plural form without inventing a pluralizer. */
  const countLabel = (n) => `${n} ${t(n === 1 ? 'အော်ဒါ တစ်ခု' : 'အော်ဒါ')}`;

  const paged = pageSize === 'all' ? history : history.slice((page - 1) * pageSize, page * pageSize);
  const groups = paged.reduce((acc, o) => {
    const key = dayKey(o);
    (acc[key] ||= []).push(o);
    return acc;
  }, {});

  /* One unified query bar (DataTableToolbar): search · range · status · export. */
  return (
    <div className="stack">
      <div className="page-head inline">
        <div>
          <h2>{t('နေ့စဉ် အရောင်းစာရင်း')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        onSubmit={runSearch}
        searchPlaceholder={t('Order နံပါတ် / စားပွဲ / ဖောက်သည် ရှာရန်…')}
        range={range}
        filterGroups={[{
          key: 'status',
          icon: 'filter',
          label: t('အခြေအနေ'),
          sheetTitle: t('အခြေအနေ ရွေးရန်'),
          allLabel: t('အားလုံး'),
          allValue: 'all',
          value: status,
          onChange: setStatus,
          options: statusOptions.filter((o) => o.value !== 'all')
            .map((o) => ({ value: o.value, label: o.label })),
        }]}
        onExportExcel={history.length ? exportHistory : null}
        exportLabel="CSV"
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('နေ့စဉ် အရောင်း အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stat-grid compact">
        <div className="stat-card">
          <span>{t('အရောင်း')}</span>
          <strong>{money(salesTotal)}</strong>
          <small className="muted">{countLabel(orderCount)}</small>
        </div>
        <div className="stat-card indigo">
          <span>{t('ပျမ်းမျှ ဘောက်ချာ')}</span>
          <strong>{money(avgTicket)}</strong>
        </div>
        <div className="stat-card amber">
          <span>{t('လျော့ငွေ')}</span>
          <strong>{money(discountTotal)}</strong>
        </div>
        <div className="stat-card">
          <span>{t('အော်ဒါ အရေအတွက်')}</span>
          <strong>{orderCount}</strong>
          <small className="muted">{t('ရှင်းပြီး')}</small>
        </div>
      </div>
      </SummarySection>

      {history.length === 0 ? (
        <div className="empty">{q.trim() ? t('ရှာတွေ့ မရပါ') : t('ဒေတာ မရှိပါ')}</div>
      ) : (
        <>
          {Object.entries(groups).map(([day, rows]) => {
            const full = dayTotals[day] || { count: rows.length, total: 0 };
            return (
              <section className="panel sales-day" key={day}>
                <div className="panel-head sales-day-head">
                  <h3><Icon name="calendar" size={16} /> {day}</h3>
                  <div className="sales-day-total">
                    <span className="badge">{countLabel(full.count)}</span>
                    <strong>{money(full.total)}</strong>
                  </div>
                </div>
                <div className="list">
                  {rows.map(o => (
                    <button className="list-row" key={o.id} onClick={() => openReceipt(o.id)}>
                      <span className="quick-ico sm">
                        <Icon name="receipt" size={17} />
                      </span>
                      <div className="grow">
                        <strong>#{o.order_no}
                          {o.status === 'void' && <span className="badge bad" style={{ marginLeft: 6 }}>{t('ပယ်ဖျက်ပြီး')}</span>}
                        </strong>
                        <small className="muted">
                          {o.table_name || (o.type === 'delivery' ? t('ပို့ဆောင်') : o.type === 'takeaway' ? t('ပါဆယ်') : t('စားပွဲ'))}
                          {o.customer_name ? ` · ${o.customer_name}` : ''}
                          {' · '}{o.item_count} {t('မျိုး')} · {shopTime(o.closed_at)}
                        </small>
                      </div>
                      <span className="amount">{money(o.total)}</span>
                      <Icon name="arrow" size={16} className="sales-row-go" />
                    </button>
                  ))}
                </div>
              </section>
            );
          })}

          <Pagination
            currentPage={page}
            pageSize={pageSize}
            totalItems={history.length}
            onPageChange={setPage}
            onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
          />
          <LoadMoreBar shown={history.length} total={totalCount ?? history.length} loading={moreBusy} onLoadMore={loadMore} />
        </>
      )}

      {receipt && (
        <Modal title={t('ဘောက်ချာ')} wide onClose={() => setReceipt(null)}
          footer={<>
            <button className="btn ghost" onClick={() => setReceipt(null)}>{t('ပိတ်')}</button>
            <button className="btn ghost" onClick={() => printReceiptSheet(settings)}><Icon name="print" size={16} /> {t('ပရင့်ထုတ်')}</button>
            {receipt.status === 'paid' && (
              <>
                <button className="btn" onClick={() => setAmendOpen(true)}>
                  <Icon name="edit" size={16} /> {t('ပြင်မည်')}
                </button>
                <button className="btn danger" onClick={voidPaid}>
                  {staff?.role !== 'owner' && !billPerms?.del
                    ? <Icon name="shield" size={16} />
                    : <Icon name="trash" size={16} />} {t('ဘီလ်ပယ်ဖျက်')}
                </button>
              </>
            )}
            {(settings.printer_mode || 'browser') !== 'browser' && (
              <button className="btn" onClick={printReceipt}><Icon name="print" size={16} /> {t('တိုက်ရိုက် ပရင့်')}</button>
            )}
          </>}>
          <Receipt order={receipt} settings={settings}
            tableName={data?.tables?.find(tb => tb.id === receipt.table_id)?.name} />
        </Modal>
      )}

      {/* the confirm dialog and the amend modal both come after the receipt modal in
         the DOM — equal z-index paints later markup on top, so they stay clickable */}
      {voidOpen && receipt && (
        <ConfirmDialog
          title={t('ငွေရှင်းပြီး ဘီလ်ပယ်ဖျက်မည်')}
          message={t('ငွေရှင်းပြီးသား ဘီလ်ပါ — ပယ်ဖျက်လျှင် ရောင်းငွေ၊ အကြွေးနှင့် အမှတ်မှ ပြန်ဖျက်ပါမည်')}
          detail={<><strong>#{receipt.order_no}</strong><span>{money(receipt.total)}</span></>}
          reason={t('ပယ်ဖျက်ရသည့် အကြောင်းပြချက်')}
          pin={staff?.role !== 'owner' && !billPerms?.del ? t('ဆိုင်ရှင် PIN') : undefined}
          confirmLabel={t('ဘီလ်ပယ်ဖျက်')}
          onConfirm={confirmVoidPaid}
          onCancel={() => setVoidOpen(false)}
        />
      )}

      {/* later in the DOM so the amend modal stacks above the receipt modal */}
      {receipt && amendOpen && (
        <AmendBillModal
          receipt={receipt}
          settings={settings}
          staff={staff}
          billPerms={billPerms}
          showToast={showToast}
          onClose={() => setAmendOpen(false)}
          onDone={applyAmend}
        />
      )}
    </div>
  );
}
