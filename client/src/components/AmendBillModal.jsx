import React, { useEffect, useMemo, useState } from 'react';
import { api, money, PAY_METHODS_FALLBACK } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field } from './ui.jsx';

/* A paid bill can still be wrong (one dish too many, cash keyed as KBZPay, a discount
   mistyped). This modal edits the three things the server's amend contract allows —
   line quantities, the lump discount and the payment rows — and always mirrors the
   till's own settlement arithmetic so the preview matches what payOrderTx will store. */
export default function AmendBillModal({ receipt, settings, staff, billPerms, showToast, onClose, onDone }) {
  const { t } = useI18n();
  const taxRate = Number(settings.tax_rate || 0);
  const serviceRate = Number(settings.service_rate || 0);
  const limitPct = Math.min(100, Math.max(0, Number(settings.max_discount_pct ?? 10)));

  const originalLines = useMemo(
    () => (receipt.items || []).filter(it => it.status !== 'cancelled'),
    [receipt]
  );
  const [qtys, setQtys] = useState({});
  const [discount, setDiscount] = useState(String(receipt.discount || 0));
  const [rows, setRows] = useState([]);
  const [methods, setMethods] = useState(PAY_METHODS_FALLBACK);
  const [reason, setReason] = useState('');
  const [ownerPin, setOwnerPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    setQtys(Object.fromEntries(originalLines.map(it => [it.id, it.qty])));
  }, [originalLines]);

  /* Seed with what the guest handed over (tendered), not the applied amount, so an
     untouched cash row replays the same change instead of zeroing it out. */
  useEffect(() => {
    setRows((receipt.payments || []).map(p => ({
      method: p.method,
      amount: String(p.tendered ?? p.amount)
    })));
  }, [receipt]);

  useEffect(() => {
    api('/payment-methods')
      .then(list => {
        if (Array.isArray(list) && list.length) setMethods(list.map(m => ({ code: m.code, name: m.name })));
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    setRows(rs => {
      if (rs.every(r => methods.some(m => m.code === r.method))) return rs;
      return rs.map(r => methods.some(m => m.code === r.method) ? r : { ...r, method: methods[0].code });
    });
  }, [methods]);

  const amountOf = (r) => Math.round(Number(r.amount) || 0);
  const qtyOf = (it) => Math.max(1, Math.min(999, Math.round(Number(qtys[it.id]) || it.qty)));
  const modSum = (it) => (it.modifiers || []).reduce((s, m) => s + m.price, 0);
  const lineAmount = (it) => Math.round((it.price + modSum(it)) * qtyOf(it));

  const subtotal = originalLines.reduce((s, it) => s + lineAmount(it), 0);
  const disc = Math.min(Math.max(0, Math.round(Number(discount) || 0)), subtotal);
  const capAmount = Math.round(subtotal * limitPct / 100);
  const overCap = disc > capAmount;

  const isOwner = staff?.role === 'owner';
  const granted = Boolean(billPerms?.edit);
  const needsPin = !isOwner && (!granted || overCap);
  const taxable = subtotal - disc;
  const tax = Math.round(taxable * taxRate / 100);
  const service = Math.round(taxable * serviceRate / 100);
  const total = taxable + tax + service;
  const paidSum = rows.reduce((s, r) => s + amountOf(r), 0);
  const shortfall = Math.max(0, total - paidSum);
  const hasCash = rows.some(r => r.method === 'cash' && amountOf(r) > 0);
  const change = hasCash ? Math.max(0, paidSum - total) : 0;

  const qtyChanged = originalLines.some(it => qtyOf(it) !== it.qty);
  const discChanged = disc !== Math.round(Number(receipt.discount) || 0);
  const seededRows = receipt.payments || [];
  const payChanged = rows.length !== seededRows.length
    || rows.some((r, i) => {
      const old = seededRows[i];
      return !old || r.method !== old.method || amountOf(r) !== Math.round(Number(old.tendered ?? old.amount) || 0);
    });
  const nothingChanged = !qtyChanged && !discChanged && !payChanged;

  const setQty = (it, next) => setQtys(qs => ({ ...qs, [it.id]: Math.max(1, Math.min(999, next)) }));
  const setRow = (i, patch) => setRows(rs => rs.map((r, idx) => idx === i ? { ...r, ...patch } : r));
  const addRow = () => setRows(rs => [...rs, { method: methods[0]?.code || 'cash', amount: String(shortfall || 0) }]);
  const removeRow = (i) => setRows(rs => rs.length > 1 ? rs.filter((_, idx) => idx !== i) : rs);
  const fillRow = (i) => setRows(rs => {
    const others = rs.reduce((s, r, idx) => idx === i ? s : s + amountOf(r), 0);
    return rs.map((r, idx) => idx === i ? { ...r, amount: String(Math.max(0, total - others)) } : r);
  });

  const submit = async () => {
    if (!reason.trim()) { setErr(t('ဘီလ်ပြင်ရသည့် အကြောင်းပြချက် ထည့်ပါ')); return; }
    if (nothingChanged) { setErr(t('ပြင်ဆင်ချက် မရှိပါ')); return; }
    if (shortfall > 0) { setErr(`${t('ပိုကောက်ရန်')} ${money(shortfall)}`); return; }
    if (needsPin && !ownerPin.trim()) { setErr(t('ဆိုင်ရှင် PIN ထည့်ပါ')); return; }
    setBusy(true);
    setErr('');
    try {
      const result = await api(`/orders/${receipt.id}/amend`, {
        method: 'POST',
        body: JSON.stringify({
          items: originalLines.map(it => ({ id: it.id, qty: qtyOf(it) })),
          discount: disc,
          payments: rows.map(r => ({ method: r.method, amount: amountOf(r) })).filter(p => p.amount > 0),
          reason: reason.trim(),
          ownerPin: needsPin ? ownerPin.trim() : undefined
        })
      });
      showToast(t('ဘီလ် ပြင်ဆင်ပြီးပါပြီ'));
      onDone?.(result);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('ဘီလ် ပြင်ဆင်')} onClose={onClose} footer={<>
      <button className="btn ghost" onClick={onClose}>{t('မလုပ်တော့')}</button>
      <button className="btn" disabled={busy} onClick={submit}>
        <Icon name="edit" size={16} /> {t('ပြင်မည်')} · {money(total)}
      </button>
    </>}>
      <div className="pay-summary">
        <div className="row between"><span>{t('Order')}</span><strong>#{receipt.order_no}</strong></div>
        {originalLines.map(it => (
          <div className="row between" key={it.id}>
            <span className="grow">
              {t(it.name)}
              {(it.modifiers || []).length > 0 && (
                <small className="muted"> · {(it.modifiers || []).map(m => t(m.name)).join(', ')}</small>
              )}
              {it.note ? <small className="muted"> · {it.note}</small> : null}
            </span>
            <div className="inline">
              <small className="muted" style={{ marginRight: 6 }}>{money(it.price)}</small>
              <div className="qty-stepper">
                <button type="button" className="qty-btn" onClick={() => setQty(it, qtyOf(it) - 1)}
                  aria-label={t('အရေအတွက် လျှော့')} title={t('အရေအတွက် လျှော့')}>−</button>
                <span className="qty">{qtyOf(it)}</span>
                <button type="button" className="qty-btn" onClick={() => setQty(it, qtyOf(it) + 1)}
                  aria-label={t('အရေအတွက် တိုး')} title={t('အရေအတွက် တိုး')}>+</button>
              </div>
              <strong style={{ marginLeft: 8, minWidth: 72, textAlign: 'right' }}>{money(lineAmount(it))}</strong>
            </div>
          </div>
        ))}
        <div className="row between"><span>{t('စုစုပေါင်း')}</span><span>{money(subtotal)}</span></div>
        <div className="row between">
          <span>{t('လျှော့ငွေ')}</span>
          <div className="inline">
            <input type="number" min="0" value={discount} onChange={e => setDiscount(e.target.value)} style={{ width: 110 }} />
            {[5, 10].map(p => (
              <button key={p} type="button" className="chip" onClick={() => setDiscount(String(Math.round(subtotal * p / 100)))}>{p}%</button>
            ))}
          </div>
        </div>
        {needsPin ? (
          <div className="row between">
            <span className="small amber-text">
              <Icon name="shield" size={14} /> {t('ဆိုင်ရှင် PIN ဖြင့် အတည်ပြု')}{overCap ? ` (${limitPct}% ကျော်)` : ''}
            </span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={ownerPin}
              onChange={e => setOwnerPin(e.target.value)}
              placeholder="••••"
              style={{ width: 110 }}
              aria-label={t('ဆိုင်ရှင် PIN')}
            />
          </div>
        ) : (
          <div className="row between small muted">
            <span>{t('လျှော့ငွေ ကန့်သတ်')}</span>
            <span>{limitPct}% · {money(capAmount)}</span>
          </div>
        )}
        {tax > 0 && <div className="row between"><span>{t('အခွန်')} ({taxRate}%)</span><span>{money(tax)}</span></div>}
        {service > 0 && <div className="row between"><span>{t('ဝန်ဆောင်ခ')} ({serviceRate}%)</span><span>{money(service)}</span></div>}
        <div className="row between total"><span>{t('ကျသင့်ငွေ')}</span><strong>{money(total)}</strong></div>
        {(change > 0 || shortfall > 0) && (
          <div className={`row between ${change > 0 ? 'ok-text' : 'amber-text'}`}>
            <span>{t('ကွာခြားချက်')}</span>
            <strong>{change > 0 ? `${t('ပြန်အမ်းရန်')} ${money(change)}` : `${t('ပိုကောက်ရန်')} ${money(shortfall)}`}</strong>
          </div>
        )}
      </div>

      <div className="pay-rows">
        {rows.map((r, i) => (
          <div className="pay-row" key={i}>
            <select value={r.method} onChange={e => setRow(i, { method: e.target.value })}>
              {methods.map(m => <option key={m.code} value={m.code}>{t(m.name)}</option>)}
            </select>
            <input type="number" min="0" inputMode="numeric" value={r.amount}
              onChange={e => setRow(i, { amount: e.target.value })} placeholder={t('ပမာဏ')} />
            <button type="button" className="link-btn" onClick={() => fillRow(i)}>{t('ကျန်ကို ဖြည့်')}</button>
            {rows.length > 1 && (
              <button type="button" className="icon-btn act-delete" onClick={() => removeRow(i)} aria-label={t('ဖျက်')}>
                <Icon name="trash" size={15} />
              </button>
            )}
          </div>
        ))}
      </div>
      <button type="button" className="btn ghost sm" onClick={addRow}>
        <Icon name="plus" size={15} /> {t('ငွေပေးချေမှု ထပ်ထည့်')}
      </button>

      <Field label={t('ဘီလ်ပြင်ရသည့် အကြောင်းပြချက်')}>
        <input value={reason} onChange={e => setReason(e.target.value)} placeholder={t('ဘီလ် မှားယွင်းမှု ရှင်းလင်းချက်')} />
      </Field>

      {err && <div className="error-text">{err}</div>}
    </Modal>
  );
}
