import React, { useEffect, useState } from 'react';
import { api, money, today } from '../api.js';
import { printViaBluetooth } from '../ble.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, PageToolbar, DateRangeField, ConfirmDialog } from '../components/ui.jsx';
import { Chip3D, QuerySheet, SheetOption } from '../components/datapos.jsx';
import { Pagination } from '../components/DataTableToolbar.jsx';
import Receipt from '../components/Receipt.jsx';
import { downloadCsv } from '../csv.js';
import { shopDate, shopTime, shopDateTime } from '../time.js';

const dayKey = (o) => shopDate(o.closed_at || o.opened_at) || '—';

export default function DailySales({ data, staff, showToast }) {
  const { t } = useI18n();
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [status, setStatus] = useState('paid');
  const [statusSheet, setStatusSheet] = useState(false);
  const statusOptions = [
    { value: 'paid', label: t('ရှင်းပြီး') },
    { value: 'void', label: t('ပယ်ဖျက်ပြီး') },
    { value: 'all', label: t('အားလုံး') },
  ];
  const [q, setQ] = useState('');
  const [history, setHistory] = useState([]);
  const [histDaily, setHistDaily] = useState([]);
  const [receipt, setReceipt] = useState(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const settings = data?.settings || {};

  const loadHistory = async () => {
    try {
      const params = new URLSearchParams({ from, to, status });
      if (q.trim()) params.set('q', q.trim());
      const [rows, days] = await Promise.all([
        api(`/orders/history?${params}`),
        api(`/reports/daily?from=${from}&to=${to}`)
      ]);
      setHistory(rows);
      setHistDaily(days);
    } catch (e) { showToast(e.message); }
  };

  useEffect(() => { loadHistory(); }, [from, to, status]);
  useEffect(() => { setPage(1); }, [from, to, status]);

  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(history.length / pageSize));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  const runSearch = () => { setPage(1); loadHistory(); };

  const openReceipt = async (id) => {
    try { setReceipt(await api(`/orders/${id}`)); }
    catch (e) { showToast(e.message); }
  };

  const printReceipt = async () => {
    if (!receipt) return;
    try {
      if ((settings.printer_mode || 'browser') === 'bluetooth') await printViaBluetooth(`/print/receipt/${receipt.id}`);
      else await api(`/print/receipt/${receipt.id}`, { method: 'POST' });
      showToast(t('ပရင့် ပို့ပြီးပါပြီ'));
    } catch (e) { showToast(`${t('ပရင့် မအောင်မြင်ပါ')} — ${e.message}`); }
  };

  /* A bill already paid can still be wrong (wrong table, guest left, cashier mistyped).
     Only the owner may take it out, and taking it out also removes its money, credit
     and points — the reason is kept in the audit log. */
  const voidPaid = () => {
    if (receipt) setVoidOpen(true);
  };

  const confirmVoidPaid = async (why) => {
    if (!receipt) return;
    try {
      await api(`/orders/${receipt.id}/void`, { method: 'POST', body: JSON.stringify({ reason: why }) });
      setVoidOpen(false);
      setReceipt(null);
      await loadHistory();
      showToast(t('အော်ဒါ ပယ်ဖျက်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  const exportHistory = () => {
    downloadCsv(`orders-${from}_${to}.csv`,
      [t('Order'), t('ရက်စွဲ'), t('စားပွဲ'), t('အမျိုးအစား'), t('ပစ္စည်း'), t('စုစုပေါင်း'), t('လျော့ငွေ'), t('ကျသင့်ငွေ'), t('အခြေအနေ')],
      history.map(o => [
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

  /* Toolbar follows the shared contract every list screen uses (ui.jsx PageToolbar):
     one row of search · date range · status filter, with the CSV export sitting in
     the page head exactly like Expenses and Audit Log. On phones the range folds
     into a single icon chip so the bar never becomes stacked full-width blocks. */
  return (
    <div className="stack">
      <div className="page-head inline">
        <div>
          <h2>{t('နေ့စဉ် အရောင်းစာရင်း')}</h2>
        </div>
        <div className="row gap wrap">
          <button type="button" className="btn ghost" onClick={exportHistory} disabled={!history.length}>
            <Icon name="download" size={16} /> <span className="hide-mobile">CSV</span>
          </button>
        </div>
      </div>

      <PageToolbar
        search={q}
        onSearch={setQ}
        onSubmit={runSearch}
        placeholder={t('Order နံပါတ် / စားပွဲ / ဖောက်သည် ရှာရန်…')}
      >
        <DateRangeField from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <Chip3D
          tone="filter"
          icon="filter"
          selected={status !== 'all'}
          label={statusOptions.find(o => o.value === status)?.label}
          onClick={() => setStatusSheet(true)}
          title={t('အခြေအနေ')}
        />
      </PageToolbar>

      {statusSheet && (
        <QuerySheet
          title={t('အခြေအနေ')}
          tone="filter"
          icon="filter"
          onClose={() => setStatusSheet(false)}
          onApply={() => setStatusSheet(false)}
          dirty
        >
          {statusOptions.map(o => (
            <SheetOption
              key={o.value}
              label={o.label}
              selected={status === o.value}
              onClick={() => { setStatus(o.value); setStatusSheet(false); }}
            />
          ))}
        </QuerySheet>
      )}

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
        </>
      )}

      {voidOpen && receipt && (
        <ConfirmDialog
          title={t('ငွေရှင်းပြီး ဘီလ်ပယ်ဖျက်မည်')}
          message={t('ငွေရှင်းပြီးသား ဘီလ်ပါ — ပယ်ဖျက်လျှင် ရောင်းငွေ၊ အကြွေးနှင့် အမှတ်မှ ပြန်ဖျက်ပါမည်')}
          detail={<><strong>#{receipt.order_no}</strong><span>{money(receipt.total)}</span></>}
          reason={t('ပယ်ဖျက်ရသည့် အကြောင်းပြချက်')}
          confirmLabel={t('ဘီလ်ပယ်ဖျက်')}
          onConfirm={confirmVoidPaid}
          onCancel={() => setVoidOpen(false)}
        />
      )}

      {receipt && (
        <Modal title={t('ဘောက်ချာ')} wide onClose={() => setReceipt(null)}
          footer={<>
            <button className="btn ghost" onClick={() => setReceipt(null)}>{t('ပိတ်')}</button>
            <button className="btn ghost" onClick={() => window.print()}><Icon name="print" size={16} /> {t('ပရင့်ထုတ်')}</button>
            {staff?.role === 'owner' && receipt.status === 'paid' && (
              <button className="btn danger" onClick={voidPaid}>
                <Icon name="trash" size={16} /> {t('ဘီလ်ပယ်ဖျက်')}
              </button>
            )}
            {(settings.printer_mode || 'browser') !== 'browser' && (
              <button className="btn" onClick={printReceipt}><Icon name="print" size={16} /> {t('တိုက်ရိုက် ပရင့်')}</button>
            )}
          </>}>
          <Receipt order={receipt} settings={settings}
            tableName={data?.tables?.find(tb => tb.id === receipt.table_id)?.name} />
        </Modal>
      )}
    </div>
  );
}
