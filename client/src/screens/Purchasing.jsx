import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty } from '../components/ui.jsx';
import { Chip3D, SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { ActionBar, LoadMoreBar } from '../components/DataTableToolbar.jsx';

/* DataPOS_Lite-style purchasing: a direct purchase invoice (supplier → items →
   payment → save). Saving posts stock, the moving-average cost and the supplier
   ledger in one transaction (POST /goods-receipts). */

const fmtQty = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000);
const ymd = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const TODAY = ymd();
const BLANK_SUP = { name: '', phone: '', address: '', note: '' };
const PICK_PAGE = 60;

const METHODS = [
  { value: 'cash', label: 'ငွေသား', icon: 'cash', tone: 'emerald', tr: true },
  { value: 'kpay', label: 'KPay', icon: 'phone', tone: 'blue' },
  { value: 'wave', label: 'Wave', icon: 'wifi', tone: 'amber' },
  { value: 'credit', label: 'အကြွေး', icon: 'clock', tone: 'rose', tr: true },
];

export default function Purchasing({ staff, showToast, go }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('purchasing');
  const canEdit = ['owner', 'cashier'].includes(staff?.role);

  const [suppliers, setSuppliers] = useState([]);
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  /* entry form */
  const [form, setForm] = useState({
    supplier_id: '', date: TODAY, discount: '', paid: '', method: 'cash', note: '', lines: [],
  });

  /* dialogs */
  const [supOpen, setSupOpen] = useState(false);
  const [supQ, setSupQ] = useState('');
  const [supNew, setSupNew] = useState(null);
  const [prodOpen, setProdOpen] = useState(false);
  const [prodQ, setProdQ] = useState('');
  const [lineDlg, setLineDlg] = useState(null);
  const [lineErr, setLineErr] = useState('');
  const [supLimit, setSupLimit] = useState(PICK_PAGE);
  const [prodLimit, setProdLimit] = useState(PICK_PAGE);

  const load = async () => {
    try {
      const [sup, inv] = await Promise.all([
        api('/suppliers'), api('/inventory'),
      ]);
      setSuppliers(sup.suppliers || []);
      setItems(inv.items || []);
    } catch (e) { showToast(e.message); }
  };
  useEffect(() => { load(); }, []);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const supplierById = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);
  const supplier = form.supplier_id ? supplierById.get(Number(form.supplier_id)) : null;

  /* ---------- live totals ---------- */
  const subtotal = form.lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_cost) || 0), 0);
  const discount = Math.max(0, Number(form.discount) || 0);
  const grand = Math.max(0, Math.round(subtotal - discount));
  const paid = form.method === 'credit' ? 0 : Math.max(0, Number(form.paid) || 0);
  const balance = grand - paid;
  const overpay = Math.max(0, paid - grand);

  /* ---------- pickers ---------- */
  /* Both lists are already fully loaded, so the window only bounds what is painted at
     once — "load more" reveals the rest instead of hiding it behind a silent cap. */
  const supMatches = useMemo(() => {
    const n = supQ.trim().toLowerCase();
    return n ? suppliers.filter((s) => `${s.name} ${s.phone || ''}`.toLowerCase().includes(n)) : suppliers;
  }, [suppliers, supQ]);
  const prodMatches = useMemo(() => {
    const n = prodQ.trim().toLowerCase();
    return n
      ? items.filter((i) => `${i.name} ${i.sku || ''} ${i.barcode || ''}`.toLowerCase().includes(n))
      : items;
  }, [items, prodQ]);
  const supList = useMemo(() => supMatches.slice(0, supLimit), [supMatches, supLimit]);
  const prodList = useMemo(() => prodMatches.slice(0, prodLimit), [prodMatches, prodLimit]);
  useEffect(() => { setSupLimit(PICK_PAGE); }, [supQ]);
  useEffect(() => { setProdLimit(PICK_PAGE); }, [prodQ]);

  const openLine = (item, editIdx = -1) => {
    if (!item) return;
    const at = editIdx >= 0 ? editIdx : form.lines.findIndex((l) => l.item_id === item.id);
    const cur = at >= 0 ? form.lines[at] : null;
    setLineErr('');
    setLineDlg({
      item_id: item.id,
      name: item.name,
      unit: item.purchase_unit || item.unit || '',
      qty: cur ? String(cur.qty) : '1',
      cost: cur ? String(cur.unit_cost) : String(Math.round(item.last_cost || item.avg_cost || item.cost || 0)),
      editIdx: at,
    });
  };

  const saveLine = () => {
    const qty = Number(lineDlg.qty);
    const cost = Number(lineDlg.cost);
    if (!Number.isFinite(qty) || qty <= 0) return setLineErr(t('အရေအတွက် ထည့်ပါ'));
    if (!Number.isFinite(cost) || cost < 0) return setLineErr(t('ကုန်ရင်း ထည့်ပါ'));
    const picked = itemById.get(Number(lineDlg.item_id));
    setForm((f) => {
      const line = {
        item_id: lineDlg.item_id, name: lineDlg.name, unit: lineDlg.unit,
        qty, unit_cost: Math.round(cost),
      };
      let lines;
      if (lineDlg.editIdx >= 0) {
        lines = f.lines.map((l, i) => (i === lineDlg.editIdx ? line : l));
      } else {
        const at = f.lines.findIndex((l) => l.item_id === lineDlg.item_id);
        lines = at >= 0 ? f.lines.map((l, i) => (i === at ? line : l)) : [...f.lines, line];
      }
      /* an item that already knows its supplier fills the supplier in */
      const supplier_id = !f.supplier_id && picked?.supplier_id ? String(picked.supplier_id) : f.supplier_id;
      return { ...f, lines, supplier_id };
    });
    setLineDlg(null);
  };

  /* Enter in the product search picks an exact barcode/SKU hit (or the only row) */
  const pickExactProduct = () => {
    const n = prodQ.trim().toLowerCase();
    if (!n) return;
    const hit = items.find((i) => String(i.barcode || '').toLowerCase() === n || String(i.sku || '').toLowerCase() === n)
      || (prodMatches.length === 1 ? prodMatches[0] : null);
    if (hit) { setProdOpen(false); setProdQ(''); openLine(hit); }
  };

  /* ---------- save purchase ---------- */
  const savePurchase = async () => {
    if (!canEdit) return setFormError(t('ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ'));
    if (!form.supplier_id) return setFormError(t('ကုန်သည် ရွေးပါ'));
    const lines = form.lines.filter((l) => Number(l.qty) > 0);
    if (!lines.length) return setFormError(t('ပစ္စည်း အနည်းဆုံးတစ်မျိုး ထည့်ပါ'));
    if (discount > subtotal) return setFormError(t('လျှော့ငွေသည် စုစုပေါင်းထက် မကျော်ရပါ'));
    if (overpay > 0) {
      setFormError(`${t('ပေးငွေသည် စုစုပေါင်းထက် ကျော်နေသည်')} (+${money(overpay)})`);
      return;
    }
    setBusy(true);
    try {
      const grn = await api('/goods-receipts', {
        method: 'POST',
        body: JSON.stringify({
          supplier_id: Number(form.supplier_id),
          items: lines.map((l) => ({ item_id: Number(l.item_id), qty: Number(l.qty), unit_cost: Number(l.unit_cost) })),
          invoice_total: grand,
          discount,
          paid_amount: paid,
          payment_method: form.method,
          received_on: form.date,
          note: form.note,
        }),
      });
      setForm((f) => ({ ...f, discount: '', paid: '', note: '', lines: [] }));
      setFormError('');
      showToast(`${grn.grn_no} · ${t('အဝယ် သိမ်းပြီး')}`);
    } catch (e) { setFormError(e.message); } finally { setBusy(false); }
  };

  /* ---------- quick supplier create (auto-selects the new supplier) ---------- */
  const saveSupplier = async () => {
    const name = String(supNew.name || '').trim();
    if (!name) return showToast(t('ကုန်သည် အမည် ထည့်ပါ'));
    setBusy(true);
    try {
      const r = await api('/suppliers', {
        method: 'POST',
        body: JSON.stringify({ name, phone: supNew.phone, address: supNew.address, note: supNew.note }),
      });
      const res = await api('/suppliers');
      setSuppliers(res.suppliers || []);
      setForm((f) => ({ ...f, supplier_id: String(r.id) }));
      setFormError('');
      setSupNew(null);
      showToast(t('ကုန်သည်အသစ် သိမ်းပြီး'));
    } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h2>{t('အဝယ်')}</h2>
      </div>

      <ActionBar
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('အဝယ် အနှစ်ချုပ်') }}
        tools={[{ key: 'history', icon: 'receipt', label: t('အဝယ်မှတ်တမ်း'), onClick: () => go('purchase-history') }]}
        primaryAction={<button type="button" className="btn btn-add" data-action="add-supplier" onClick={() => setSupNew({ ...BLANK_SUP })}><Icon name="plus" size={15} /> <span className="lbl">{t('ကုန်သည်အသစ်')}</span></button>}
      />

      <div className="pe-grid">
        <div className="pe-col">
          {!canEdit && (
            <div className="pe-banner warn">
              <Icon name="close" size={15} />
              <span>{t('ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ')}</span>
            </div>
          )}
          {formError && (
            <div className="pe-banner err" role="alert">
              <Icon name="close" size={15} />
              <span className="grow">{formError}</span>
              <button type="button" className="icon-btn small" onClick={() => setFormError('')}
                title={t('ပိတ်')} aria-label={t('ပိတ်')}>
                <Icon name="close" size={13} />
              </button>
            </div>
          )}

          {/* Section A — supplier & date */}
          <section className="panel pe-section pe-amber">
            <div className="panel-head pe-head">
              <h3><span className="pe-hicon"><Icon name="cart" size={15} /></span>{t('အဝယ်သွင်း')}</h3>
            </div>
            <div className="pe-body">
              <div className="row gap wrap purchase-form-row">
                <Field label={t('ကုန်သည်')}>
                  <button type="button" className="pe-picker" disabled={!canEdit}
                    onClick={() => { setSupQ(''); setSupLimit(PICK_PAGE); setSupOpen(true); }}>
                    {supplier
                      ? <strong>{supplier.name}</strong>
                      : <span className="muted">{t('မရွေးရသေး')}</span>}
                    <Icon name="chevronDown" size={15} />
                  </button>
                </Field>
                <Field label={t('အဝယ်ရက်')}>
                  <input type="date" value={form.date} min="2020-01-01" max={TODAY} disabled={!canEdit}
                    onChange={(e) => setForm({ ...form, date: e.target.value })} />
                </Field>
              </div>
            </div>
          </section>

          {/* Section B — items */}
          <section className="panel pe-section pe-blue">
            <div className="panel-head pe-head">
              <h3><span className="pe-hicon"><Icon name="box" size={15} /></span>{t('ပစ္စည်းများ')} ({form.lines.length})</h3>
              <Chip3D tone="add" icon="plus" label={t('ပစ္စည်းအသစ်ထည့်')}
                onClick={() => { setProdQ(''); setProdLimit(PICK_PAGE); setProdOpen(true); }} title={t('ပစ္စည်းအသစ်ထည့်')} />
            </div>
            <div className="pe-body">
              {form.lines.length === 0 ? (
                <div className="pe-empty">
                  <Icon name="box" size={34} />
                  <span>{t('ပစ္စည်းမရှိသေး')}</span>
                </div>
              ) : (
                <div className="line-list">
                  {form.lines.map((l, idx) => (
                    <div className="pe-line" key={l.item_id}>
                      <span className="pe-line-icon"><Icon name="box" size={16} /></span>
                      <div className="pe-line-main">
                        <strong>{l.name}</strong>
                        <small className="muted">
                          {fmtQty(l.qty)} × {money(l.unit_cost)}{l.unit ? ` ${l.unit}` : ''}
                        </small>
                      </div>
                      <span className="pe-line-total">{money(Math.round((Number(l.qty) || 0) * (Number(l.unit_cost) || 0)))}</span>
                      <button type="button" className="icon-btn small" disabled={!canEdit}
                        onClick={() => openLine(itemById.get(Number(l.item_id)) || l, idx)}
                        title={t('ပြင်')} aria-label={t('ပြင်')}>
                        <Icon name="edit" size={14} />
                      </button>
                      <button type="button" className="icon-btn small" disabled={!canEdit}
                        onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, i) => i !== idx) }))}
                        title={t('ဖျက်')} aria-label={t('ဖျက်')}>
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="pe-col">
          {/* Section C — payment & summary */}
          <section className="panel pe-section pe-green">
            <div className="panel-head pe-head">
              <h3><span className="pe-hicon"><Icon name="calculator" size={15} /></span>{t('စုစုပေါင်းငွေ')}</h3>
              {canEdit && form.method !== 'credit' && grand > 0 && (
                <Chip3D
                  tone={paid === grand && Number(form.paid) > 0 ? 'add' : undefined}
                  icon="check"
                  label={t('ကွက်တိ')}
                  selected={paid === grand && Number(form.paid) > 0}
                  onClick={() => setForm({ ...form, paid: String(grand) })}
                  title={t('ကွက်တိ')}
                />
              )}
            </div>
            <div className="pe-body">
              <div className="row gap wrap purchase-form-row">
                <Field label={t('လျှော့ငွေ')}>
                  <input type="number" min="0" step="1" inputMode="numeric" disabled={!canEdit}
                    value={form.discount} placeholder="0"
                    onChange={(e) => setForm({ ...form, discount: e.target.value })} />
                </Field>
                <Field label={t('ပေးပြီး')}>
                  <input type="number" min="0" step="1" inputMode="numeric" disabled={!canEdit || form.method === 'credit'}
                    value={form.method === 'credit' ? '0' : form.paid}
                    placeholder={String(grand)}
                    onChange={(e) => setForm({ ...form, paid: e.target.value })} />
                </Field>
              </div>

              {overpay > 0 && (
                <div className="pe-banner warn">
                  <Icon name="close" size={15} />
                  <span>{t('ပေးငွေသည် စုစုပေါင်းထက် ကျော်နေသည်')} (+{money(overpay)})</span>
                </div>
              )}

              <div className="pe-methods" role="group" aria-label={t('ငွေချေနည်း')}>
                {METHODS.map((m) => (
                  <button key={m.value} type="button" disabled={!canEdit}
                    className={`pe-method ${form.method === m.value ? `on ${m.tone}` : ''}`}
                    onClick={() => setForm({ ...form, method: m.value, paid: m.value === 'credit' ? '0' : form.paid })}>
                    <span className="pe-method-icon"><Icon name={m.icon} size={16} /></span>
                    <span>{m.tr ? t(m.label) : m.label}</span>
                  </button>
                ))}
              </div>

              <Field label={t('မှတ်ချက်')}>
                <input value={form.note} disabled={!canEdit} placeholder={t('မှတ်ချက်')}
                  onChange={(e) => setForm({ ...form, note: e.target.value })} />
              </Field>

              <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
              <div className="pe-totals">
                <div className="pe-trow"><span>{t('ကုန်ရင်းစုစုပေါင်း')}</span><b>{money(Math.round(subtotal))}</b></div>
                {discount > 0 && (
                  <div className="pe-trow"><span>{t('လျှော့ငွေ')}</span><b>-{money(discount)}</b></div>
                )}
                <div className="pe-trow total"><span>{t('စုစုပေါင်းငွေ')}</span><b>{money(grand)}</b></div>
                <div className="pe-trow"><span>{t('ပေးပြီး')}</span><b className="ok">{money(paid)}</b></div>
                <div className="pe-trow">
                  <span>{t('ကျန်ငွေ')}</span>
                  <b className={balance > 0 ? 'amber' : 'ok'}>{money(balance)}</b>
                </div>
              </div>
              </SummarySection>

              <button type="button" className="btn success w-full pe-save"
                disabled={busy || !canEdit} onClick={savePurchase}>
                <Icon name="check" size={16} /> {busy ? '…' : t('အဝယ် သိမ်းမည်')}
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* supplier picker */}
      {supOpen && (
        <Modal
          title={t('ကုန်သည် ရွေးရန်')}
          onClose={() => setSupOpen(false)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setSupOpen(false)}>{t('ပိတ်')}</button>
            <button type="button" className="btn" onClick={() => { setSupOpen(false); setSupNew({ ...BLANK_SUP }); }}>
              <Icon name="plus" size={15} /> {t('ကုန်သည်အသစ်')}
            </button>
          </>}
        >
          <input autoFocus value={supQ} onChange={(e) => setSupQ(e.target.value)}
            placeholder={t('ကုန်သည် အမည်/ဖုန်း ရှာရန်')} />
          <div className="list mt-12">
            {supList.length === 0 ? (
              <div className="list-row static"><Empty text={t('ကုန်သည် မရှိသေးပါ')} /></div>
            ) : supList.map((s) => {
              const bal = Number(s.balance || 0);
              return (
                <div key={s.id}
                  className={`list-row pe-pickrow ${Number(form.supplier_id) === s.id ? 'on' : ''}`}
                  onClick={() => {
                    setForm((f) => ({ ...f, supplier_id: String(s.id) }));
                    setFormError('');
                    setSupOpen(false);
                  }}>
                  <span className="pe-pick-icon"><Icon name="cart" size={15} /></span>
                  <span className="pe-pick-meta grow">
                    <strong>{s.name}</strong>
                    {s.phone ? <small>{s.phone}</small> : null}
                  </span>
                  {bal !== 0 && (
                    <span className={`badge ${bal > 0 ? 'amber' : 'ok'}`}>{t('ပေးရန်')} {money(bal)}</span>
                  )}
                </div>
              );
            })}
          </div>
          <LoadMoreBar shown={supList.length} total={supMatches.length}
            onLoadMore={() => setSupLimit((n) => n + PICK_PAGE)} label={t('ကုန်သည်')} />
        </Modal>
      )}

      {/* quick supplier create */}
      {supNew && (
        <Modal
          title={t('ကုန်သည်အသစ်')}
          onClose={() => setSupNew(null)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setSupNew(null)}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn" disabled={busy} onClick={saveSupplier}>{t('သိမ်းမည်')}</button>
          </>}
        >
          <Field label={`${t('ကုန်သည်အမည်')} *`}>
            <input autoFocus value={supNew.name}
              onChange={(e) => setSupNew({ ...supNew, name: e.target.value })} />
          </Field>
          <Field label={t('ဖုန်း')}>
            <input value={supNew.phone} onChange={(e) => setSupNew({ ...supNew, phone: e.target.value })} />
          </Field>
          <Field label={t('လိပ်စာ')}>
            <input value={supNew.address} onChange={(e) => setSupNew({ ...supNew, address: e.target.value })} />
          </Field>
          <Field label={t('မှတ်ချက်')}>
            <input value={supNew.note} onChange={(e) => setSupNew({ ...supNew, note: e.target.value })} />
          </Field>
        </Modal>
      )}

      {/* product picker */}
      {prodOpen && (
        <Modal
          title={t('ပစ္စည်း ရွေးရန်')}
          onClose={() => setProdOpen(false)}
          wide
          footer={<button type="button" className="btn ghost" onClick={() => setProdOpen(false)}>{t('ပိတ်')}</button>}
        >
          <input autoFocus value={prodQ} onChange={(e) => setProdQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') pickExactProduct(); }}
            placeholder={t('ပစ္စည်းအမည်/ကုဒ် ရှာပါ...')} />
          <div className="list mt-12">
            {prodList.length === 0 ? (
              <div className="list-row static"><Empty text={t('ပစ္စည်း မတွေ့ပါ')} /></div>
            ) : prodList.map((i) => {
              const out = Number(i.qty || 0) <= 0;
              const cost = Math.round(i.last_cost || i.avg_cost || i.cost || 0);
              return (
                <div key={i.id} className="list-row pe-pickrow"
                  onClick={() => { setProdOpen(false); setProdQ(''); openLine(i); }}>
                  <span className={`pe-pick-icon ${out ? 'bad' : ''}`}><Icon name="box" size={15} /></span>
                  <span className="pe-pick-meta grow">
                    <strong>{i.name}</strong>
                    <small>
                      {[i.sku, i.barcode, `${t('ကုန်ရင်း')} ${money(cost)}`].filter(Boolean).join(' · ')}
                    </small>
                  </span>
                  <span className="pe-pick-meta" style={{ textAlign: 'right' }}>
                    <strong className={out ? 'danger-text' : ''}>{fmtQty(i.qty)}</strong>
                    <small>{i.unit || ''}</small>
                  </span>
                </div>
              );
            })}
          </div>
          <LoadMoreBar shown={prodList.length} total={prodMatches.length}
            onLoadMore={() => setProdLimit((n) => n + PICK_PAGE)} label={t('ပစ္စည်း')} />
        </Modal>
      )}

      {/* line dialog (qty + unit cost) */}
      {lineDlg && (
        <Modal
          title={lineDlg.name}
          onClose={() => { setLineDlg(null); setLineErr(''); }}
          footer={<>
            <button type="button" className="btn ghost"
              onClick={() => { setLineDlg(null); setLineErr(''); }}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn" onClick={saveLine}>
              {lineDlg.editIdx >= 0 ? t('ပြင်မည်') : t('ထည့်မည်')}
            </button>
          </>}
        >
          <div className="row gap wrap purchase-form-row">
            <Field label={t('အရေအတွက်')}>
              <input autoFocus type="number" step="0.001" min="0" inputMode="decimal"
                value={lineDlg.qty}
                onChange={(e) => setLineDlg({ ...lineDlg, qty: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') saveLine(); }} />
            </Field>
            <Field label={t('ကုန်ရင်း')}>
              <input type="number" step="1" min="0" inputMode="numeric"
                value={lineDlg.cost}
                onChange={(e) => setLineDlg({ ...lineDlg, cost: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') saveLine(); }} />
            </Field>
          </div>
          {lineErr && (
            <div className="pe-banner err mt-10">
              <Icon name="close" size={15} /><span>{lineErr}</span>
            </div>
          )}
          <div className="pe-totals mt-12">
            <div className="pe-trow total">
              <span>{t('ကျသင့်')}</span>
              <b>{money(Math.round((Number(lineDlg.qty) || 0) * (Number(lineDlg.cost) || 0)))}</b>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
