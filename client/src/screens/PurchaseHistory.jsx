import React, { useEffect, useMemo, useState } from 'react';
import { api, money, apiWithMeta } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { shopDate } from '../time.js';
import { Icon, Modal, Empty } from '../components/ui.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { DataTableToolbar, LoadMoreBar } from '../components/DataTableToolbar.jsx';
import { downloadCsv } from '../csv.js';

const fmtQty = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000);
const GRN_PAGE = 100;

const payStatus = (g) => {
  if (g.status === 'void') return 'void';
  const due = Number(g.invoice_total || 0) - Number(g.paid_amount || 0);
  if (due <= 0) return 'paid';
  return Number(g.paid_amount || 0) > 0 ? 'partial' : 'unpaid';
};
const STATUS_BADGE = {
  paid: ['ရှင်းပြီး', 'badge ok'],
  partial: ['တစ်ပိုင်းရှင်း', 'badge amber'],
  unpaid: ['မရှင်း', 'badge bad'],
  void: ['ပယ်ဖျက်', 'badge bad'],
};
const dueOf = (g) => Math.max(0, Number(g.invoice_total || 0) - Number(g.paid_amount || 0));

export default function PurchaseHistory({ showToast, go }) {
  const { t } = useI18n();
  const [receipts, setReceipts] = useState([]);
  const [totalCount, setTotalCount] = useState(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [q, setQ] = useState('');
  const [adv, setAdv] = useState({});
  const [summaryOpen, toggleSummary, setSummaryOpen] = useSummaryToggle('purchase-history');
  const [detail, setDetail] = useState(null);

  /* The search runs on the server so a receipt on a page that was never loaded can still be
     found. Fetches read the applied query, so Load more can never mix two searches. */
  const [appliedQ, setAppliedQ] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setAppliedQ(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);

  const params = () => {
    const p = new URLSearchParams({ limit: String(GRN_PAGE) });
    if (appliedQ) p.set('q', appliedQ);
    return p;
  };

  const load = async () => {
    try {
      const p = params();
      p.set('offset', '0');
      const { data, totalCount } = await apiWithMeta(`/goods-receipts?${p}`);
      setReceipts(data.receipts || []);
      setTotalCount(totalCount);
    } catch (e) { showToast(e.message); }
  };

  const loadMore = async () => {
    setMoreBusy(true);
    try {
      const p = params();
      p.set('offset', String(receipts.length));
      const { data, totalCount } = await apiWithMeta(`/goods-receipts?${p}`);
      const seen = new Set(receipts.map(g => g.id));
      setReceipts(prev => [...prev, ...((data?.receipts) || []).filter(g => !seen.has(g.id))]);
      if (totalCount != null) setTotalCount(totalCount);
    } catch (e) { showToast(e.message); }
    finally { setMoreBusy(false); }
  };
  useEffect(() => { load(); }, [appliedQ]);

  const selStatus = adv.status && adv.status !== 'all' ? adv.status : '';
  /* Payment state is derived from the invoice, so it stays a local refinement. */
  const visible = useMemo(() => receipts.filter((g) => !selStatus || payStatus(g) === selStatus), [receipts, selStatus]);
  const kpi = useMemo(() => {
    const out = { count: visible.length, total: 0, balance: 0, unpaid: 0 };
    for (const g of visible) {
      out.total += Number(g.invoice_total || 0);
      const due = dueOf(g);
      out.balance += due;
      if (due > 0) out.unpaid += 1;
    }
    return out;
  }, [visible]);

  const openDetail = async (g) => {
    try { setDetail(await api(`/goods-receipts/${g.id}`)); } catch (e) { showToast(e.message); }
  };

  /* An export that quietly leaves rows behind is worse than no export, so this walks
     every page of the applied search first. */
  const exportCsv = async () => {
    const p = params();
    p.set('limit', '500');
    let all = [];
    try {
      for (let offset = 0; ;) {
        p.set('offset', String(offset));
        const { data, totalCount } = await apiWithMeta(`/goods-receipts?${p}`);
        const chunk = data?.receipts || [];
        all = all.concat(chunk);
        offset += chunk.length;
        if (!chunk.length || offset >= Number(totalCount ?? offset)) break;
      }
    } catch (e) { return showToast(e.message); }
    const out = selStatus ? all.filter(g => payStatus(g) === selStatus) : all;
    downloadCsv(
      'purchases.csv',
      ['GRN', 'Date', 'Supplier', 'Total', 'Paid', 'Balance', 'Status'],
      out.map((g) => [
        g.grn_no, shopDate(g.received_at), g.supplier_name,
        Number(g.invoice_total || 0), Number(g.paid_amount || 0), dueOf(g),
        t(STATUS_BADGE[payStatus(g)][0]),
      ]),
    );
    showToast(t('CSV ရယူပြီးပါပြီ'));
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h2>{t('အဝယ်မှတ်တမ်း')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        advancedFilters={adv}
        setAdvancedFilters={setAdv}
        filterOptions={{
          status: [
            { value: 'paid', label: t('ရှင်းပြီး') },
            { value: 'partial', label: t('တစ်ပိုင်းရှင်း') },
            { value: 'unpaid', label: t('မရှင်း') },
          ],
        }}
        activeFilterCount={selStatus ? 1 : 0}
        onExportExcel={exportCsv}
        summary={{ open: summaryOpen, onToggle: toggleSummary, label: t('အဝယ်မှတ်တမ်း အနှစ်ချုပ်') }}
        primaryAction={
          <button type="button" className="btn btn-add" data-action="add-purchase" onClick={() => go('purchasing')}>
            <Icon name="plus" size={16} /> <span className="lbl">{t('အဝယ်သွင်း')}</span>
          </button>
        }
      />

      <SummarySection bare open={summaryOpen} onOpenChange={setSummaryOpen}>
        <div className="stat-grid-modern">
          <div className="stat-card-modern cyan">
            <div className="scm-top">
              <span className="scm-title">{t('အဝယ်ပေါင်း')}</span>
              <span className="scm-icon"><Icon name="receipt" size={18} /></span>
            </div>
            <div className="scm-value">{kpi.count}</div>
            <div className="scm-sub"><span className="scm-desc">{t('အဝယ်မှတ်တမ်းအရေအတွက်')}</span></div>
          </div>
          <div className="stat-card-modern emerald">
            <div className="scm-top">
              <span className="scm-title">{t('စုစုပေါင်းငွေ')}</span>
              <span className="scm-icon"><Icon name="cart" size={18} /></span>
            </div>
            <div className="scm-value">{money(kpi.total)}</div>
            <div className="scm-sub"><span className="scm-desc">{t('အဝယ်တန်ဖိုးစုစုပေါင်း')}</span></div>
          </div>
          <div className="stat-card-modern amber">
            <div className="scm-top">
              <span className="scm-title">{t('ကျန်ငွေ')}</span>
              <span className="scm-icon"><Icon name="clock" size={18} /></span>
            </div>
            <div className="scm-value">{money(kpi.balance)}</div>
            <div className="scm-sub"><span className="scm-desc">{t('ပေးရန်ကျန်ငွေ')}</span></div>
          </div>
          <div className="stat-card-modern rose">
            <div className="scm-top">
              <span className="scm-title">{t('မရှင်း')}</span>
              <span className="scm-icon"><Icon name="receipt2" size={18} /></span>
            </div>
            <div className="scm-value">{kpi.unpaid}</div>
            <div className="scm-sub"><span className="scm-desc">{t('မရှင်းရသေးသောအဝယ်အရေအတွက်')}</span></div>
          </div>
        </div>
      </SummarySection>

      {visible.length === 0 ? (
        <Empty text={t('အဝယ် မရှိ')} />
      ) : (
        <>
          <div className="po-cards">
            {visible.map((g) => {
              const st = payStatus(g);
              const due = dueOf(g);
              return (
                <button key={g.id} type="button" className="po-card" onClick={() => openDetail(g)}>
                  <div className="po-card-top">
                    <span className="po-no">{g.grn_no}</span>
                    <span className={STATUS_BADGE[st][1]}>{t(STATUS_BADGE[st][0])}</span>
                  </div>
                  <div className="po-card-mid">
                    <span className="po-sup">{g.supplier_name}</span>
                    <span className="po-sum">{money(g.invoice_total)}</span>
                  </div>
                  <div className="po-card-bot">
                    <small className="muted">
                      {shopDate(g.received_at)}
                      {due > 0 ? ` · ${t('ပေးရန်')} ${money(due)}` : ''}
                    </small>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="table-wrap mt-12 only-wide">
            <table className="table">
              <thead>
                <tr>
                  <th>GRN</th>
                  <th>{t('ရက်စွဲ')}</th>
                  <th>{t('ကုန်သည်')}</th>
                  <th className="right">{t('စုစုပေါင်းငွေ')}</th>
                  <th className="right">{t('ပေးပြီး')}</th>
                  <th className="right">{t('ကျန်ငွေ')}</th>
                  <th>{t('အခြေအနေ')}</th>
                  <th className="right">{t('လုပ်ဆောင်ချက်')}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((g) => {
                  const st = payStatus(g);
                  const due = dueOf(g);
                  return (
                    <tr key={g.id} onClick={() => openDetail(g)} style={{ cursor: 'pointer' }}>
                      <td><strong>{g.grn_no}</strong></td>
                      <td className="muted">{shopDate(g.received_at)}</td>
                      <td>{g.supplier_name}</td>
                      <td className="right">{money(g.invoice_total)}</td>
                      <td className="right" style={{ color: '#059669' }}>{money(g.paid_amount)}</td>
                      <td className="right">
                        {due > 0 ? <b style={{ color: '#d97706' }}>{money(due)}</b> : <span className="muted">—</span>}
                      </td>
                      <td><span className={STATUS_BADGE[st][1]}>{t(STATUS_BADGE[st][0])}</span></td>
                      <td className="right nowrap">
                        <button type="button" className="link-btn"
                          onClick={(e) => { e.stopPropagation(); openDetail(g); }}>
                          {t('ကြည့်')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <LoadMoreBar shown={receipts.length} total={totalCount ?? receipts.length}
            loading={moreBusy} onLoadMore={loadMore} />
        </>
      )}

      {detail && (() => {
        const billed = detail.items.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_cost) || 0), 0);
        const disc = Math.max(0, Number(detail.discount || 0));
        const due = dueOf(detail);
        const st = payStatus(detail);
        return (
          <Modal
            title={detail.grn_no}
            onClose={() => setDetail(null)}
            wide
            footer={<button type="button" className="btn ghost" onClick={() => setDetail(null)}>{t('ပိတ်')}</button>}
          >
            <div className="po-summary">
              <div>
                <small className="muted">{detail.supplier_name}</small>
                <div className="amount po-summary-total">{money(detail.invoice_total)}</div>
              </div>
              <div className="po-summary-tags">
                <span className={STATUS_BADGE[st][1]}>{t(STATUS_BADGE[st][0])}</span>
                <span className="badge">{t('ရက်စွဲ')} {shopDate(detail.received_at)}</span>
                {detail.po_no && <span className="badge">PO {detail.po_no}</span>}
              </div>
            </div>

            <div className="pe-totals mt-12">
              <div className="pe-trow"><span>{t('ကုန်ရင်းစုစုပေါင်း')}</span><b>{money(Math.round(billed))}</b></div>
              {disc > 0 && (
                <div className="pe-trow"><span>{t('လျှော့ငွေ')}</span><b>-{money(disc)}</b></div>
              )}
              <div className="pe-trow total"><span>{t('စုစုပေါင်းငွေ')}</span><b>{money(detail.invoice_total)}</b></div>
              <div className="pe-trow"><span>{t('ပေးပြီး')}</span><b className="ok">{money(detail.paid_amount)}</b></div>
              <div className="pe-trow">
                <span>{t('ကျန်ငွေ')}</span>
                <b className={due > 0 ? 'amber' : 'ok'}>{money(due)}</b>
              </div>
            </div>

            {detail.note && <p className="muted small po-note">{detail.note}</p>}

            <h4 className="mt-12">{t('ပစ္စည်းများ')} ({detail.items.length})</h4>
            <div className="table-wrap mt-8">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>{t('ပစ္စည်း')}</th>
                    <th className="right">{t('အရေအတွက်')}</th>
                    <th className="right">{t('ကုန်ရင်း')}</th>
                    <th className="right">{t('ကျသင့်')}</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.items.map((l) => (
                    <tr key={l.id}>
                      <td><strong>{l.name}</strong></td>
                      <td className="right">{fmtQty(l.qty)} {l.unit}</td>
                      <td className="right">{money(l.unit_cost)}</td>
                      <td className="right">{money(Math.round((Number(l.qty) || 0) * (Number(l.unit_cost) || 0)))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Modal>
        );
      })()}
    </div>
  );
}
