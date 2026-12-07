import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty } from '../components/ui.jsx';
import { Chip3D } from '../components/datapos.jsx';
import { DataTableToolbar } from '../components/DataTableToolbar.jsx';

const fmtQty = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000);
const STATUS = {
  draft: ['မူကြမ်း', 'badge'],
  approved: ['အတည်ပြုပြီး', 'badge indigo'],
  ordered: ['မှာယူပြီး', 'badge ok'],
  partially_received: ['တစ်ပိုင်း လက်ခံ', 'badge amber'],
  received: ['လက်ခံပြီး', 'badge ok'],
  cancelled: ['ပယ်ဖျက်', 'badge bad']
};
const emptyLine = () => ({ item_id: '', qty: '', unit_cost: '' });

export default function Purchasing({ staff, showToast, go }) {
  const { t } = useI18n();
  const [tab, setTab] = useState('orders');
  const [orders, setOrders] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [items, setItems] = useState([]);
  const [detail, setDetail] = useState(null);
  const [newOpen, setNewOpen] = useState(false);
  const [q, setQ] = useState('');
  const [advancedFilters, setAdvancedFiltersRaw] = useState({});
  const selStatus = advancedFilters.status && advancedFilters.status !== 'all' ? advancedFilters.status : '';
  const setAdvancedFilters = (next) => setAdvancedFiltersRaw(next || {});
  const activeFilterCount = advancedFilters.status && advancedFilters.status !== 'all' ? 1 : 0;
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({ supplier_id: '', expected_date: '', note: '', lines: [emptyLine()] });
  const [receive, setReceive] = useState({ invoice_no: '', invoice_total: '', paid_amount: '', note: '', lines: [] });

  const load = async () => {
    try {
      const [po, sup, inv] = await Promise.all([
        api(`/purchase-orders${selStatus ? `?status=${selStatus}` : ''}`),
        api('/suppliers'),
        api('/inventory')
      ]);
      setOrders(po.orders || []);
      setSuppliers(sup.suppliers || []);
      setItems(inv.items || []);
    } catch (e) { showToast(e.message); }
  };
  const loadReceipts = async () => {
    try { setReceipts((await api('/goods-receipts')).receipts || []); } catch (e) { showToast(e.message); }
  };
  useEffect(() => { load(); }, [selStatus]);
  useEffect(() => { if (tab === 'receipts') loadReceipts(); }, [tab]);

  /* Server-side status filter + client-side search/filters keep one row of controls. */
  const match = (hay) => {
    const needle = q.trim().toLowerCase();
    if (needle && !String(hay || '').toLowerCase().includes(needle)) return false;
      return true;
  };
  const visibleOrders = useMemo(() => orders.filter((po) => match(`${po.po_no} ${po.supplier_name}`)), [orders, q, advancedFilters]);
  const visibleReceipts = useMemo(() => receipts.filter((r) => match(`${r.grn_no || ''} ${r.po_no || ''} ${r.supplier_name || ''}`)), [receipts, q, advancedFilters]);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const supplierById = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);

  const formTotal = form.lines.reduce(
    (s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_cost) || 0), 0
  );

  /* Picking an item that already knows its supplier fills the supplier in, so
     the usual case is one click per line. */
  const setLine = (idx, patch) => setForm((f) => {
    const lines = f.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l));
    const picked = patch.item_id ? itemById.get(Number(patch.item_id)) : null;
    const supplier_id = !f.supplier_id && picked?.supplier_id ? String(picked.supplier_id) : f.supplier_id;
    return { ...f, lines, supplier_id };
  });

  const submitPo = async () => {
    const lines = form.lines
      .filter((l) => l.item_id && Number(l.qty) > 0)
      .map((l) => ({ item_id: Number(l.item_id), qty: Number(l.qty), unit_cost: Number(l.unit_cost) || 0 }));
    if (!form.supplier_id) return showToast(t('ကုန်သည် ရွေးပါ'));
    if (!lines.length) return showToast(t('ပစ္စည်းနှင့် အရေအတွက် ထည့်ပါ'));
    setBusy(true);
    try {
      const po = await api('/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({ supplier_id: Number(form.supplier_id), expected_date: form.expected_date || null, note: form.note, items: lines })
      });
      setNewOpen(false);
      setForm({ supplier_id: '', expected_date: '', note: '', lines: [emptyLine()] });
      await load();
      showToast(`${po.po_no} · ${t('မှာယူမှု ဖန်တီးပြီး')}`);
    } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };

  const changeStatus = async (id, action) => {
    if (action === 'cancel' && !window.confirm(t('ဒီမှာယူမှုကို ပယ်ဖျက်မှာ သေချာပါသလား?'))) return;
    try {
      await api(`/purchase-orders/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) });
      setDetail(null);
      await load();
      showToast(t('အခြေအနေ ပြောင်းပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  const openReceive = (po) => {
    setReceive({
      invoice_no: '', invoice_total: '', paid_amount: '', note: '',
      lines: po.items.map((l) => ({
        po_item_id: l.id, item_id: l.item_id, name: l.name, unit: l.unit,
        remaining: Number(l.remaining_qty) || 0,
        qty: String(Number(l.remaining_qty) || ''),
        unit_cost: String(l.unit_cost)
      }))
    });
    setDetail(po);
    setReceiveOpen(true);
  };

  const receiveTotal = receive.lines.reduce(
    (s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_cost) || 0), 0
  );

  const submitReceive = async () => {
    const lines = receive.lines
      .filter((l) => Number(l.qty) > 0)
      .map((l) => ({ po_item_id: l.po_item_id, qty: Number(l.qty), unit_cost: Number(l.unit_cost) || 0 }));
    if (!lines.length) return showToast(t('လက်ခံမည့် အရေအတွက် ထည့်ပါ'));
    setBusy(true);
    try {
      const grn = await api('/goods-receipts', {
        method: 'POST',
        body: JSON.stringify({
          po_id: detail.id,
          items: lines,
          invoice_no: receive.invoice_no,
          invoice_total: receive.invoice_total === '' ? null : Number(receive.invoice_total),
          paid_amount: Number(receive.paid_amount) || 0,
          note: receive.note
        })
      });
      setReceiveOpen(false);
      setDetail(null);
      await load();
      showToast(`${grn.grn_no} · ${t('လက်ခံပြီး')}`);
    } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      <DataTableToolbar
        search={q}
        setSearch={setQ}
        viewMode={tab}
        setViewMode={(v) => setTab(v === 'table' ? 'receipts' : 'orders')}
        advancedFilters={advancedFilters}
        setAdvancedFilters={setAdvancedFilters}
        filterOptions={{
          status: ['', 'draft', 'approved', 'ordered', 'partially_received', 'received']
            .filter(Boolean)
            .map((s) => ({ value: s, label: t(STATUS[s][0]) })),
        }}
        activeFilterCount={activeFilterCount}
        toolbarStart={
          <Chip3D
            tone="view"
            icon={tab === 'orders' ? 'list' : 'receipt'}
            label={tab === 'orders' ? `${t('မှာယူမှုများ')} ${orders.length}` : t('လက်ခံမှုများ')}
            onClick={() => setTab(tab === 'orders' ? 'receipts' : 'orders')}
            title={t('မှာယူမှု/လက်ခံမှု ပြောင်းရန်')}
          />
        }
        primaryAction={
          <button type="button" className="btn" onClick={() => setNewOpen(true)}>
            <Icon name="plus" size={16} /> <span className="lbl">{t('မှာယူမှု အသစ်')}</span>
          </button>
        }
      />
      {tab === 'orders' ? (
        visibleOrders.length === 0 ? (
          <Empty text={t('မှာယူမှု မရှိသေးပါ')} />
        ) : (
          <>
            <div className="po-cards">
              {visibleOrders.map((po) => {
                const pct = po.qty_total > 0 ? Math.min(100, (po.qty_received / po.qty_total) * 100) : 0;
                const open = async () => {
                  try { setDetail(await api(`/purchase-orders/${po.id}`)); } catch (e) { showToast(e.message); }
                };
                return (
                  <button key={po.id} type="button" className="po-card" onClick={open}>
                    <div className="po-card-top">
                      <span className="po-no">{po.po_no}</span>
                      <span className={STATUS[po.status]?.[1] || 'badge'}>{t(STATUS[po.status]?.[0] || po.status)}</span>
                    </div>
                    <div className="po-card-mid">
                      <span className="po-sup">{po.supplier_name}</span>
                      <span className="po-sum">{money(po.total)}</span>
                    </div>
                    <div className="po-card-bot">
                      <div className="bar"><i style={{ width: `${pct}%` }} /></div>
                      <small className="muted">
                        {fmtQty(po.qty_received)}/{fmtQty(po.qty_total)} · {po.order_date}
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
                    <th>{t('နံပါတ်')}</th>
                    <th>{t('ကုန်သည်')}</th>
                    <th>{t('ရက်စွဲ')}</th>
                    <th>{t('အခြေအနေ')}</th>
                    <th className="right">{t('ပမာဏ')}</th>
                    <th>{t('လက်ခံမှု')}</th>
                    <th className="right">{t('လုပ်ဆောင်ချက်')}</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((po) => {
                    const pct = po.qty_total > 0 ? Math.min(100, (po.qty_received / po.qty_total) * 100) : 0;
                    return (
                      <tr key={po.id}>
                        <td><strong>{po.po_no}</strong></td>
                        <td>{po.supplier_name}</td>
                        <td className="muted">{po.order_date}</td>
                        <td><span className={STATUS[po.status]?.[1] || 'badge'}>{t(STATUS[po.status]?.[0] || po.status)}</span></td>
                        <td className="right">{money(po.total)}</td>
                        <td>
                          <div className="bar"><i style={{ width: `${pct}%` }} /></div>
                          <small className="muted">{fmtQty(po.qty_received)} / {fmtQty(po.qty_total)}</small>
                        </td>
                        <td className="right nowrap">
                          <button type="button" className="link-btn" onClick={async () => {
                            try { setDetail(await api(`/purchase-orders/${po.id}`)); } catch (e) { showToast(e.message); }
                          }}>{t('ကြည့်')}</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )
      ) : visibleReceipts.length === 0 ? (
        <Empty text={t('လက်ခံမှု မရှိသေးပါ')} />
      ) : (
        <>
          <div className="po-cards mt-12">
            {visibleReceipts.map((g) => {
              const due = Math.max(0, Number(g.invoice_total || 0) - Number(g.paid_amount || 0));
              return (
                <div key={g.id} className="po-card static">
                  <div className="po-card-top">
                    <span className="po-no">{g.grn_no}</span>
                    {due > 0
                      ? <span className="badge amber">{t('ပေးရန်')} {money(due)}</span>
                      : <span className="badge ok">{t('ပေးချေပြီး')}</span>}
                  </div>
                  <div className="po-card-mid">
                    <span className="po-sup">{g.supplier_name}</span>
                    <span className="po-sum">{money(g.invoice_total)}</span>
                  </div>
                  <div className="po-card-bot">
                    <small className="muted">
                      {g.invoice_no || '—'} · {g.po_no || '—'} · {(g.received_at || '').slice(0, 10)}
                    </small>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="table-wrap mt-12 only-wide">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('GRN')}</th>
                  <th>{t('ကုန်သည်')}</th>
                  <th>{t('PO')}</th>
                  <th>{t('ငွေတောင်းခံလွှာ')}</th>
                  <th className="right">{t('ပမာဏ')}</th>
                  <th className="right">{t('ပေးချေပြီး')}</th>
                  <th>{t('အချိန်')}</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((g) => (
                  <tr key={g.id}>
                    <td><strong>{g.grn_no}</strong></td>
                    <td>{g.supplier_name}</td>
                    <td className="muted">{g.po_no || '—'}</td>
                    <td className="muted">{g.invoice_no || '—'}</td>
                    <td className="right">{money(g.invoice_total)}</td>
                    <td className="right">{money(g.paid_amount)}</td>
                    <td className="muted">{g.received_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* new PO */}
      {newOpen && (
        <Modal
          title={t('မှာယူမှု အသစ်')}
          onClose={() => setNewOpen(false)}
          wide
          footer={<>
            <span className="foot-total grow">{t('စုစုပေါင်း')} <b>{money(Math.round(formTotal))}</b></span>
            <button type="button" className="btn ghost" onClick={() => setNewOpen(false)}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn" disabled={busy} onClick={submitPo}>{t('မှာယူမှု သိမ်း')}</button>
          </>}
        >
          <div className="row gap wrap purchase-form-row">
            <Field label={t('ကုန်သည်')}>
              <select value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}>
                <option value="">{t('ရွေးပါ')}</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label={t('မျှော်မှန်း ရက်စွဲ')}>
              <input type="date" value={form.expected_date} onChange={(e) => setForm({ ...form, expected_date: e.target.value })} />
            </Field>
          </div>

          <div className="line-list">
            {form.lines.map((l, idx) => (
              <div className="line-row" key={idx}>
                <div className="line-name">
                  <select value={l.item_id} onChange={(e) => setLine(idx, { item_id: e.target.value })}>
                    <option value="">{t('ရွေးပါ')}</option>
                    {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                  </select>
                </div>
                <div className="line-inputs">
                  <Field label={t('အရေအတွက်')}>
                    <input type="number" step="0.001" inputMode="decimal"
                      value={l.qty} onChange={(e) => setLine(idx, { qty: e.target.value })} />
                  </Field>
                  <Field label={t('ယူနစ်ဈေး')}>
                    <input type="number" step="1" inputMode="numeric"
                      value={l.unit_cost} onChange={(e) => setLine(idx, { unit_cost: e.target.value })} />
                  </Field>
                  <div className="line-total">
                    <small className="muted">{t('ကျသင့်')}</small>
                    <div>{money(Math.round((Number(l.qty) || 0) * (Number(l.unit_cost) || 0)))}</div>
                  </div>
                  <button type="button" className="icon-btn small" disabled={form.lines.length === 1}
                    title={t('ဖျက်')} aria-label={t('ဖျက်')}
                    onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, i) => i !== idx) }))}>
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <button type="button" className="link-btn" onClick={() => setForm((f) => ({ ...f, lines: [...f.lines, emptyLine()] }))}>
            <Icon name="plus" size={13} /> {t('လိုင်း ထပ်ထည့်')}
          </button>
          <Field label={t('မှတ်ချက်')}>
            <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Field>
        </Modal>
      )}

      {/* PO detail */}
      {detail && !receiveOpen && (
        <Modal
          title={`${detail.po_no} · ${detail.supplier_name}`}
          onClose={() => setDetail(null)}
          wide
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setDetail(null)}>{t('ပိတ်')}</button>
            {['draft', 'approved', 'ordered', 'partially_received'].includes(detail.status) && (
              <button type="button" className="btn danger" onClick={() => changeStatus(detail.id, 'cancel')}>{t('အဝယ် ပယ်ဖျက်မည်')}</button>
            )}
            {detail.status === 'draft' && staff?.role === 'owner' && (
              <button type="button" className="btn" onClick={() => changeStatus(detail.id, 'approve')}>{t('အတည်ပြု')}</button>
            )}
            {detail.status === 'approved' && (
              <button type="button" className="btn" onClick={() => changeStatus(detail.id, 'order')}>{t('မှာယူပြီး မှတ်')}</button>
            )}
            {['approved', 'ordered', 'partially_received'].includes(detail.status) && (
              <button type="button" className="btn" onClick={() => openReceive(detail)}>{t('ကုန် လက်ခံ')}</button>
            )}
          </>}
        >
          <div className="po-summary">
            <div>
              <small className="muted">{t('အဝယ် စုစုပေါင်း')}</small>
              <div className="amount po-summary-total">{money(detail.total)}</div>
            </div>
            <div className="po-summary-tags">
              <span className={STATUS[detail.status]?.[1] || 'badge'}>{t(STATUS[detail.status]?.[0] || detail.status)}</span>
              <span className="badge">{t('ရက်စွဲ')} {detail.order_date}</span>
              {detail.expected_date && <span className="badge">{t('မျှော်မှန်း') } {detail.expected_date}</span>}
            </div>
          </div>
          {detail.note && <p className="muted small po-note">{detail.note}</p>}
          <div className="line-list">
            {detail.items.map((l) => (
              <div className="line-row" key={l.id}>
                <div className="line-name">
                  <strong>{l.name}</strong> <small>({l.unit})</small>
                </div>
                <div className="line-stats">
                  <span><small>{t('မှာယူ')}</small><b>{fmtQty(l.qty)}</b></span>
                  <span><small>{t('လက်ခံပြီး')}</small><b>{fmtQty(l.received_qty)}</b></span>
                  <span><small>{t('ကျန်ရှိ')}</small><b>{fmtQty(l.remaining_qty)}</b></span>
                  <span><small>{t('ယူနစ်ဈေး')}</small><b>{money(l.unit_cost)}</b></span>
                </div>
              </div>
            ))}
          </div>
          {detail.receipts?.length > 0 && (
            <>
              <h4>{t('လက်ခံမှုများ')}</h4>
              <div className="list">
                {detail.receipts.map((r) => (
                  <div className="list-row static ledger-row" key={r.id}>
                    <span className="ledger-dot bill" />
                    <div className="grow">
                      <strong>{r.grn_no}</strong>
                      <small className="muted">{r.received_at}</small>
                    </div>
                    <span className="amount">{money(r.invoice_total)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </Modal>
      )}

      {/* receive (GRN) */}
      {receiveOpen && detail && (
        <Modal
          title={`${t('ကုန် လက်ခံ')} · ${detail.po_no}`}
          onClose={() => setReceiveOpen(false)}
          wide
          footer={<>
            <span className="foot-total grow">{t('စုစုပေါင်း')} <b>{money(Math.round(receiveTotal))}</b></span>
            <button type="button" className="btn ghost" onClick={() => setReceiveOpen(false)}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn" disabled={busy} onClick={submitReceive}>{t('လက်ခံမှု သိမ်း')}</button>
          </>}
        >
          <div className="line-list">
            {receive.lines.map((l, idx) => (
              <div className="line-row" key={l.po_item_id}>
                <div className="line-name">
                  <strong>{l.name}</strong> <small>({l.unit})</small>
                  <div className="muted small">{t('ကျန်ရှိ')} {fmtQty(l.remaining)}</div>
                </div>
                <div className="line-inputs">
                  <Field label={t('လက်ခံမည်')}>
                    <input type="number" step="0.001" inputMode="decimal" value={l.qty}
                      onChange={(e) => setReceive((r) => ({
                        ...r,
                        lines: r.lines.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x))
                      }))} />
                  </Field>
                  <Field label={t('ယူနစ်ဈေး')}>
                    <input type="number" step="1" inputMode="numeric" value={l.unit_cost}
                      onChange={(e) => setReceive((r) => ({
                        ...r,
                        lines: r.lines.map((x, i) => (i === idx ? { ...x, unit_cost: e.target.value } : x))
                      }))} />
                  </Field>
                </div>
              </div>
            ))}
          </div>
          <div className="row gap wrap purchase-form-row">
            <Field label={t('ငွေတောင်းခံလွှာ နံပါတ်')}>
              <input value={receive.invoice_no} onChange={(e) => setReceive({ ...receive, invoice_no: e.target.value })} />
            </Field>
            <Field label={t('ငွေတောင်းခံ ပမာဏ')}>
              <input type="number" value={receive.invoice_total} placeholder={String(Math.round(receiveTotal))}
                onChange={(e) => setReceive({ ...receive, invoice_total: e.target.value })} />
            </Field>
            <Field label={t('ချက်ချင်း ပေးချေ')}>
              <input type="number" value={receive.paid_amount} onChange={(e) => setReceive({ ...receive, paid_amount: e.target.value })} />
            </Field>
          </div>
          <Field label={t('မှတ်ချက်')}>
            <input value={receive.note} onChange={(e) => setReceive({ ...receive, note: e.target.value })} />
          </Field>
        </Modal>
      )}
    </div>
  );
}
