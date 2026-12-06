import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty, Seg } from '../components/ui.jsx';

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
  const [status, setStatus] = useState('');
  const [orders, setOrders] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [items, setItems] = useState([]);
  const [detail, setDetail] = useState(null);
  const [newOpen, setNewOpen] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({ supplier_id: '', expected_date: '', note: '', lines: [emptyLine()] });
  const [receive, setReceive] = useState({ invoice_no: '', invoice_total: '', paid_amount: '', note: '', lines: [] });

  const load = async () => {
    try {
      const [po, sup, inv] = await Promise.all([
        api(`/purchase-orders${status ? `?status=${status}` : ''}`),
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
  useEffect(() => { load(); }, [status]);
  useEffect(() => { if (tab === 'receipts') loadReceipts(); }, [tab]);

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
      <div className="row between gap wrap page-head">
        <div>
          <h2>{t('အဝယ်')}</h2>
          <p className="muted small">{t('ကုန်သည်ထံမှ မှာယူမှု၊ ကုန်ပစ္စည်း လက်ခံမှု နှင့် ကုန်သည်အကြွေး')}</p>
        </div>
        <div className="row gap">
          <button type="button" className="btn ghost" onClick={() => go('inventory')}>
            <Icon name="box" size={16} /> {t('ဂိုဒေါင်း')}
          </button>
          <button type="button" className="btn" onClick={() => setNewOpen(true)}>
            <Icon name="plus" size={16} /> {t('မှာယူမှု အသစ်')}
          </button>
        </div>
      </div>

      <div className="row between gap wrap">
        <Seg
          value={tab}
          onChange={setTab}
          options={[
            { value: 'orders', label: `${t('မှာယူမှုများ')} (${orders.length})` },
            { value: 'receipts', label: t('လက်ခံမှုများ') }
          ]}
        />
        {tab === 'orders' && (
          <div className="chips">
            {['', 'draft', 'approved', 'ordered', 'partially_received', 'received'].map((s) => (
              <button
                key={s || 'all'}
                type="button"
                className={`chip ${status === s ? 'on' : ''}`}
                onClick={() => setStatus(s)}
              >
                {s ? t(STATUS[s][0]) : t('အားလုံး')}
              </button>
            ))}
          </div>
        )}
      </div>

      {tab === 'orders' ? (
        orders.length === 0 ? (
          <Empty text={t('မှာယူမှု မရှိသေးပါ')} />
        ) : (
          <div className="table-wrap mt-12">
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
        )
      ) : receipts.length === 0 ? (
        <Empty text={t('လက်ခံမှု မရှိသေးပါ')} />
      ) : (
        <div className="table-wrap mt-12">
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
      )}

      {/* new PO */}
      {newOpen && (
        <Modal
          title={t('မှာယူမှု အသစ်')}
          onClose={() => setNewOpen(false)}
          wide
          footer={<>
            <span className="muted small grow">{t('စုစုပေါင်း')}: {money(Math.round(formTotal))}</span>
            <button type="button" className="btn ghost" onClick={() => setNewOpen(false)}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn" disabled={busy} onClick={submitPo}>{t('မှာယူမှု သိမ်း')}</button>
          </>}
        >
          <div className="row gap wrap">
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

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('ပစ္စည်း')}</th>
                  <th className="right">{t('အရေအတွက်')}</th>
                  <th className="right">{t('ယူနစ်ဈေး')}</th>
                  <th className="right">{t('ကျသင့်')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {form.lines.map((l, idx) => {
                  const item = itemById.get(Number(l.item_id));
                  return (
                    <tr key={idx}>
                      <td>
                        <select value={l.item_id} onChange={(e) => setLine(idx, { item_id: e.target.value })}>
                          <option value="">{t('ရွေးပါ')}</option>
                          {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                        </select>
                      </td>
                      <td className="right">
                        <input type="number" step="0.001" style={{ width: 100, textAlign: 'right' }}
                          value={l.qty} onChange={(e) => setLine(idx, { qty: e.target.value })} />
                      </td>
                      <td className="right">
                        <input type="number" step="1" style={{ width: 110, textAlign: 'right' }}
                          value={l.unit_cost} onChange={(e) => setLine(idx, { unit_cost: e.target.value })} />
                      </td>
                      <td className="right">{money(Math.round((Number(l.qty) || 0) * (Number(l.unit_cost) || 0)))}</td>
                      <td className="right">
                        <button type="button" className="icon-btn small" disabled={form.lines.length === 1}
                          onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, i) => i !== idx) }))}>
                          <Icon name="trash" size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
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
              <button type="button" className="btn danger" onClick={() => changeStatus(detail.id, 'cancel')}>{t('ပယ်ဖျက်')}</button>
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
          <div className="row between gap wrap">
            <span className={STATUS[detail.status]?.[1] || 'badge'}>{t(STATUS[detail.status]?.[0] || detail.status)}</span>
            <span className="muted small">{t('စုစုပေါင်း')}: {money(detail.total)}</span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('ပစ္စည်း')}</th>
                  <th className="right">{t('မှာယူ')}</th>
                  <th className="right">{t('လက်ခံပြီး')}</th>
                  <th className="right">{t('ယူနစ်ဈေး')}</th>
                  <th className="right">{t('ကျန်ရှိ')}</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((l) => (
                  <tr key={l.id}>
                    <td><strong>{l.name}</strong> <small className="muted">({l.unit})</small></td>
                    <td className="right">{fmtQty(l.qty)}</td>
                    <td className="right">{fmtQty(l.received_qty)}</td>
                    <td className="right">{money(l.unit_cost)}</td>
                    <td className="right">{fmtQty(l.remaining_qty)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {detail.receipts?.length > 0 && (
            <div className="list">
              {detail.receipts.map((r) => (
                <div className="list-row static" key={r.id}>
                  <div className="grow"><strong>{r.grn_no}</strong><small className="muted"> {r.received_at}</small></div>
                  <span className="amount">{money(r.invoice_total)}</span>
                </div>
              ))}
            </div>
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
            <span className="muted small grow">{t('စုစုပေါင်း')}: {money(Math.round(receiveTotal))}</span>
            <button type="button" className="btn ghost" onClick={() => setReceiveOpen(false)}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn" disabled={busy} onClick={submitReceive}>{t('လက်ခံမှု သိမ်း')}</button>
          </>}
        >
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('ပစ္စည်း')}</th>
                  <th className="right">{t('ကျန်ရှိ')}</th>
                  <th className="right">{t('လက်ခံမည်')}</th>
                  <th className="right">{t('ယူနစ်ဈေး')}</th>
                </tr>
              </thead>
              <tbody>
                {receive.lines.map((l, idx) => (
                  <tr key={l.po_item_id}>
                    <td><strong>{l.name}</strong> <small className="muted">({l.unit})</small></td>
                    <td className="right muted">{fmtQty(l.remaining)}</td>
                    <td className="right">
                      <input type="number" step="0.001" style={{ width: 100, textAlign: 'right' }} value={l.qty}
                        onChange={(e) => setReceive((r) => ({
                          ...r,
                          lines: r.lines.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x))
                        }))} />
                    </td>
                    <td className="right">
                      <input type="number" step="1" style={{ width: 110, textAlign: 'right' }} value={l.unit_cost}
                        onChange={(e) => setReceive((r) => ({
                          ...r,
                          lines: r.lines.map((x, i) => (i === idx ? { ...x, unit_cost: e.target.value } : x))
                        }))} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row gap wrap">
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
