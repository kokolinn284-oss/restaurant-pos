import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty } from '../components/ui.jsx';

const BLANK = { name: '', contact_person: '', phone: '', address: '', payment_terms: '', note: '' };

export default function Suppliers({ staff, showToast, go }) {
  const { t } = useI18n();
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [detail, setDetail] = useState(null);
  const [edit, setEdit] = useState(null);
  const [pay, setPay] = useState(null);
  const [methods, setMethods] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const res = await api(`/suppliers?all=${showAll ? 1 : 0}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
      setRows(res.suppliers || []);
    } catch (e) { showToast(e.message); }
  };
  useEffect(() => { load(); }, [showAll]);
  useEffect(() => { api('/payment-methods').then((r) => setMethods(Array.isArray(r) ? r : [])).catch(() => {}); }, []);

  const openDetail = async (id) => {
    try { setDetail(await api(`/suppliers/${id}`)); } catch (e) { showToast(e.message); }
  };

  const save = async () => {
    if (!edit?.name?.trim()) return showToast(t('ကုန်သည် အမည် ထည့်ပါ'));
    setBusy(true);
    try {
      const body = JSON.stringify({
        name: edit.name, contact_person: edit.contact_person, phone: edit.phone,
        address: edit.address, payment_terms: edit.payment_terms, note: edit.note
      });
      if (edit.id) await api(`/suppliers/${edit.id}`, { method: 'PATCH', body });
      else await api('/suppliers', { method: 'POST', body });
      setEdit(null);
      await load();
      showToast(t('သိမ်းပြီးပါပြီ'));
    } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };

  const toggleActive = async (row) => {
    if (row.active && !window.confirm(t('ဒီကုန်သည်ကို ပိတ်မှာ သေချာပါသလား? (မှာယူမှု သမိုင်း မပျက်ပါ)').replace('{name}', row.name))) return;
    try {
      if (row.active) await api(`/suppliers/${row.id}`, { method: 'DELETE' });
      else await api(`/suppliers/${row.id}`, { method: 'PATCH', body: JSON.stringify({ active: 1 }) });
      if (detail?.id === row.id) await openDetail(row.id);
      await load();
      showToast(t('ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  const submitPay = async () => {
    const amount = Math.round(Number(pay.amount) || 0);
    if (amount <= 0) return showToast(t('ပေးချေမည့် ငွေ ထည့်ပါ'));
    setBusy(true);
    try {
      const res = await api(`/suppliers/${pay.supplier_id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ amount, method: pay.method || 'cash', note: pay.note })
      });
      setPay(null);
      await openDetail(pay.supplier_id);
      await load();
      showToast(`${t('ငွေချေပြီး')} · ${t('လက်ကျန်')} ${money(res.balance)}`);
    } catch (e) { showToast(e.message); } finally { setBusy(false); }
  };

  const totals = useMemo(() => ({
    payable: rows.reduce((s, r) => s + Math.max(0, r.balance || 0), 0),
    advance: rows.reduce((s, r) => s + Math.min(0, r.balance || 0), 0)
  }), [rows]);

  return (
    <div className="stack">
      <div className="row between gap wrap page-head">
        <div>
          <h2>{t('ကုန်သည်')}</h2>
          <p className="muted small">{t('ကုန်သည်များ၊ ကုန်သည်အကြွေး နှင့် ငွေချေမှု မှတ်တမ်း')}</p>
        </div>
        <div className="row gap wrap">
          <button type="button" className="btn ghost" onClick={() => go('purchasing')}>
            <Icon name="cart" size={16} /> {t('အဝယ်')}
          </button>
          <button type="button" className="btn" onClick={() => setEdit({ ...BLANK })}>
            <Icon name="plus" size={16} /> {t('ကုန်သည် အသစ်')}
          </button>
        </div>
      </div>

      <div className="row between gap wrap">
        <div className="search">
          <Icon name="search" size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('ကုန်သည် ရှာရန်')}
            onKeyDown={(e) => { if (e.key === 'Enter') load(); }} />
          <button type="button" className="link-btn" onClick={load}>{t('ရှာ')}</button>
        </div>
        <div className="row gap wrap">
          <span className="badge amber">{t('ပေးရန်')} {money(totals.payable)}</span>
          {totals.advance < 0 && <span className="badge">{t('ကြိုပေးထား')} {money(-totals.advance)}</span>}
          <label className="row gap small">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            {t('ပိတ်ထားသူများ ပါ')}
          </label>
        </div>
      </div>

      {rows.length === 0 ? (
        <Empty text={t('ကုန်သည် မရှိသေးပါ')} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('အမည်')}</th>
                <th>{t('ဆက်သွယ်ရန်')}</th>
                <th>{t('ငွေချေစည်းကမ်း')}</th>
                <th className="right">{t('မှာယူမှု')}</th>
                <th className="right">{t('အကြွေး')}</th>
                <th>{t('နောက်ဆုံး လက်ခံ')}</th>
                <th className="right">{t('လုပ်ဆောင်ချက်')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.active ? '' : 'muted'}>
                  <td>
                    <strong>{r.name}</strong>
                    {!r.active && <span className="badge mini"> {t('ပိတ်ထား')}</span>}
                  </td>
                  <td className="muted">{[r.contact_person, r.phone].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="muted">{r.payment_terms || '—'}</td>
                  <td className="right">{r.po_count || 0}</td>
                  <td className="right">
                    {r.balance > 0
                      ? <span className="badge amber">{money(r.balance)}</span>
                      : <span className="muted">—</span>}
                  </td>
                  <td className="muted">{(r.last_receipt || '').slice(0, 10) || '—'}</td>
                  <td className="right nowrap">
                    <button type="button" className="link-btn" onClick={() => openDetail(r.id)}>{t('ကြည့်')}</button>
                    <button type="button" className="link-btn" onClick={() => setEdit({ ...r })}>{t('ပြင်')}</button>
                    {staff?.role === 'owner' && (
                      <button type="button" className="link-btn" onClick={() => toggleActive(r)}>
                        {r.active ? t('ပိတ်') : t('ပြန်ဖွင့်')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* create / edit */}
      {edit && (
        <Modal
          title={edit.id ? `${t('ကုန်သည် ပြင်')} · ${edit.name}` : t('ကုန်သည် အသစ်')}
          onClose={() => setEdit(null)}
          wide
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setEdit(null)}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn" disabled={busy} onClick={save}>{t('သိမ်း')}</button>
          </>}
        >
          <div className="row gap wrap">
            <Field label={t('အမည်')}>
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus />
            </Field>
            <Field label={t('ဆက်သွယ်သူ')}>
              <input value={edit.contact_person || ''} onChange={(e) => setEdit({ ...edit, contact_person: e.target.value })} />
            </Field>
          </div>
          <div className="row gap wrap">
            <Field label={t('ဖုန်း')}>
              <input value={edit.phone || ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
            </Field>
            <Field label={t('ငွေချေစည်းကမ်း')}>
              <input value={edit.payment_terms || ''} placeholder={t('ဥပမာ - ၇ ရက်အတွင်း')}
                onChange={(e) => setEdit({ ...edit, payment_terms: e.target.value })} />
            </Field>
          </div>
          <Field label={t('လိပ်စာ')}>
            <input value={edit.address || ''} onChange={(e) => setEdit({ ...edit, address: e.target.value })} />
          </Field>
          <Field label={t('မှတ်ချက်')}>
            <input value={edit.note || ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} />
          </Field>
        </Modal>
      )}

      {/* detail */}
      {detail && !pay && (
        <Modal
          title={detail.name}
          onClose={() => setDetail(null)}
          wide
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setDetail(null)}>{t('ပိတ်')}</button>
            <button type="button" className="btn" onClick={() => setEdit({ ...detail })}>{t('ပြင်')}</button>
            <button type="button" className="btn"
              onClick={() => setPay({ supplier_id: detail.id, amount: String(Math.max(0, detail.balance) || ''), method: 'cash', note: '' })}>
              {t('ငွေချေ')}
            </button>
          </>}
        >
          <div className="row between gap wrap">
            <div>
              <small className="muted">{t('လက်ကျန် အကြွေး')}</small>
              <div className="amount" style={{ fontSize: 22 }}>{money(detail.balance)}</div>
            </div>
            <div className="muted small">
              {[detail.phone, detail.address].filter(Boolean).join(' · ') || '—'}
              {detail.payment_terms ? ` · ${detail.payment_terms}` : ''}
            </div>
          </div>

          <h4>{t('ငွေစာရင်း')}</h4>
          {detail.ledger?.length ? (
            <div className="list">
              {detail.ledger.map((l) => (
                <div className="list-row static" key={l.id}>
                  <div className="grow">
                    <strong>{l.entry_type === 'payment' ? t('ငွေချေ') : t('ကုန်ပစ္စည်း လက်ခံ')}</strong>
                    <small className="muted"> {String(l.created_at || '').slice(0, 16)} {l.method ? `· ${l.method}` : ''}</small>
                    {l.note && <small className="muted"> · {l.note}</small>}
                  </div>
                  <span className="amount">{money(l.amount)}</span>
                </div>
              ))}
            </div>
          ) : <Empty text={t('ငွေစာရင်း မရှိသေးပါ')} />}

          {detail.receipts?.length > 0 && (
            <>
              <h4>{t('နောက်ဆုံး လက်ခံမှုများ')}</h4>
              <div className="list">
                {detail.receipts.map((g) => (
                  <div className="list-row static" key={g.id}>
                    <div className="grow">
                      <strong>{g.grn_no}</strong>
                      <small className="muted"> {g.po_no || ''} {String(g.received_at || '').slice(0, 16)}</small>
                    </div>
                    <span className="amount">{money(g.invoice_total)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </Modal>
      )}

      {/* payment */}
      {pay && (
        <Modal
          title={`${t('ငွေချေ')} · ${detail?.name || ''}`}
          onClose={() => setPay(null)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setPay(null)}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn" disabled={busy} onClick={submitPay}>{t('ငွေချေ သိမ်း')}</button>
          </>}
        >
          <div className="row gap wrap">
            <Field label={t('ပမာဏ')}>
              <input type="number" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} autoFocus />
            </Field>
            <Field label={t('ငွေချေနည်း')}>
              <select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                {(methods.length ? methods.map((m) => m.name) : ['cash']).map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </Field>
          </div>
          <Field label={t('မှတ်ချက်')}>
            <input value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} />
          </Field>
        </Modal>
      )}
    </div>
  );
}
