import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { shopDate, shopDateTime } from '../time.js';
import { Icon, Modal, Field, Empty, ConfirmDialog } from '../components/ui.jsx';
import { DataTableToolbar } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';

const BLANK = { name: '', contact_person: '', phone: '', address: '', payment_terms: '', note: '' };

export default function Suppliers({ staff, showToast, go }) {
  const { t } = useI18n();
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [balance, setBalance] = useState('all');
  const [summaryOpen, toggleSummary, setSummaryOpen] = useSummaryToggle('suppliers');
  const [detail, setDetail] = useState(null);
  const [edit, setEdit] = useState(null);
  const [pay, setPay] = useState(null);
  const [methods, setMethods] = useState([]);
  const [busy, setBusy] = useState(false);
  const [pendingToggle, setPendingToggle] = useState(null);

  const load = async () => {
    try {
      const res = await api(`/suppliers?all=${showAll ? 1 : 0}`);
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

  const doToggleActive = async (row) => {
    try {
      if (row.active) await api(`/suppliers/${row.id}`, { method: 'DELETE' });
      else await api(`/suppliers/${row.id}`, { method: 'PATCH', body: JSON.stringify({ active: 1 }) });
      if (detail?.id === row.id) await openDetail(row.id);
      await load();
      showToast(t('ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  const toggleActive = (row) => {
    if (row.active) { setPendingToggle(row); return; }
    doToggleActive(row);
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

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (needle) {
        const hay = [r.name, r.contact_person, r.phone, r.address].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      const bal = Number(r.balance) || 0;
      if (balance === 'due' && bal <= 0) return false;
      if (balance === 'clear' && bal !== 0) return false;
      if (balance === 'advance' && bal >= 0) return false;
      return true;
    });
  }, [rows, q, balance]);

  const totals = useMemo(() => ({
    payable: rows.reduce((s, r) => s + Math.max(0, r.balance || 0), 0),
    advance: rows.reduce((s, r) => s + Math.min(0, r.balance || 0), 0)
  }), [rows]);

  return (
    <div className="stack">
      <DataTableToolbar
        search={q}
        setSearch={setQ}
        filterGroups={[
          {
            key: 'balance',
            icon: 'wallet',
            label: t('လက်ကျန်'),
            sheetTitle: t('လက်ကျန် အလိုက် ရွေးရန်'),
            allLabel: t('လက်ကျန် အားလုံး'),
            allValue: 'all',
            value: balance,
            onChange: setBalance,
            options: [
              { value: 'due', label: t('ပေးရန် ကျန်သည်'), count: rows.filter((r) => r.balance > 0).length },
              { value: 'clear', label: t('ကျေပြီး'), count: rows.filter((r) => !Number(r.balance)).length },
              { value: 'advance', label: t('ကြိုပေးထား'), count: rows.filter((r) => r.balance < 0).length },
            ],
          },
          {
            key: 'scope',
            icon: 'users',
            label: t('ကုန်သည် အားလုံး'),
            sheetTitle: t('ပုံအလိုက် ရွေးရန်'),
            allValue: 'all',
            value: showAll ? 'with_closed' : 'all',
            onChange: (v) => setShowAll(v === 'with_closed'),
            options: [{ value: 'with_closed', label: t('ပိတ်ထားသူများ အပါအဝင်') }],
          },
        ]}
        summary={{ open: summaryOpen, onToggle: toggleSummary, label: t('ကုန်သည် လက်ကျန် အနှစ်ချုပ်') }}
        primaryAction={
          <button type="button" className="btn btn-add" data-action="add-supplier" onClick={() => setEdit({ ...BLANK })}>
            <Icon name="plus" size={16} /> <span className="lbl">{t('ကုန်သည် အသစ်')}</span>
          </button>
        }
      />

      <SummarySection bare open={summaryOpen} onOpenChange={setSummaryOpen}>
        <div className="stat-grid-modern">
          <div className="stat-card-modern cyan">
            <div className="scm-top">
              <span className="scm-title">{t('ကုန်သည်')}</span>
              <span className="scm-icon"><Icon name="users" size={18} /></span>
            </div>
            <div className="scm-value">{filtered.length}</div>
            <div className="scm-sub"><span className="scm-desc">{t('ဒီစစ်ထုတ်မှုအတွင်း')}</span></div>
          </div>
          <div className="stat-card-modern amber">
            <div className="scm-top">
              <span className="scm-title">{t('ပေးရန်')}</span>
              <span className="scm-icon"><Icon name="cart" size={18} /></span>
            </div>
            <div className="scm-value">{money(totals.payable)}</div>
            <div className="scm-sub"><span className="scm-desc">{t('ပေးချေရန်ကျ')}</span></div>
          </div>
          {totals.advance < 0 && (
            <div className="stat-card-modern emerald">
              <div className="scm-top">
                <span className="scm-title">{t('ကြိုပေးထား')}</span>
                <span className="scm-icon"><Icon name="wallet" size={18} /></span>
              </div>
              <div className="scm-value">{money(-totals.advance)}</div>
              <div className="scm-sub"><span className="scm-desc">{t('လက်ခံရန်ရှိ')}</span></div>
            </div>
          )}
        </div>
      </SummarySection>

      {filtered.length === 0 ? (
        <Empty text={rows.length ? t('ကိုက်ညီမှု မရှိပါ') : t('ကုန်သည် မရှိသေးပါ')} />
      ) : (
        <>
        <div className="sup-cards">
          {filtered.map((r) => (
            <div key={r.id} className={`sup-card ${r.active ? '' : 'off'}`}>
              <div className="sup-card-top">
                <span className="sup-name">{r.name}</span>
                {r.balance > 0 && <span className="badge amber">{money(r.balance)}</span>}
                {!r.active && <span className="badge mini">{t('ပိတ်ထား')}</span>}
              </div>
              <div className="sup-card-meta">
                <span>{[r.contact_person, r.phone].filter(Boolean).join(' · ') || '—'}</span>
                {r.payment_terms && <span className="sup-terms">{r.payment_terms}</span>}
              </div>
              <div className="sup-card-foot">
                <span className="muted small">{t('မှာယူမှု')} {r.po_count || 0}</span>
                <div className="row gap tight">
                  <button type="button" className="link-btn" onClick={() => openDetail(r.id)}>{t('ကြည့်')}</button>
                  <button type="button" className="link-btn" onClick={() => setEdit({ ...r })}>{t('ပြင်')}</button>
                  {staff?.role === 'owner' && (
                    <button type="button" className="link-btn" onClick={() => toggleActive(r)}>
                      {r.active ? t('ကုန်သည် ပိတ်မည်') : t('ပြန်ဖွင့်')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="table-wrap only-wide">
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
              {filtered.map((r) => (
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
                  <td className="muted">{r.last_receipt ? shopDate(r.last_receipt) : '—'}</td>
                  <td className="right nowrap">
                    <button type="button" className="link-btn" onClick={() => openDetail(r.id)}>{t('ကြည့်')}</button>
                    <button type="button" className="link-btn" onClick={() => setEdit({ ...r })}>{t('ပြင်')}</button>
                    {staff?.role === 'owner' && (
                      <button type="button" className="link-btn" onClick={() => toggleActive(r)}>
                        {r.active ? t('ကုန်သည် ပိတ်မည်') : t('ပြန်ဖွင့်')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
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
            <button type="button" className="btn ghost" onClick={() => setEdit({ ...detail })}>
              <Icon name="edit" size={16} /> <span className="lbl">{t('ပြင်')}</span>
            </button>
            {Number(detail.balance) > 0 && (
              <button type="button" className="btn"
                onClick={() => setPay({ supplier_id: detail.id, amount: String(Math.max(0, detail.balance) || ''), method: 'cash', note: '' })}>
                <Icon name="cash" size={16} /> <span className="lbl">{t('ငွေချေ')}</span>
              </button>
            )}
          </>}
        >
          <div className="sup-summary">
            <div>
              <small className="muted">{t('လက်ကျန် အကြွေး')}</small>
              <div className={`amount sup-balance ${Number(detail.balance) > 0 ? 'due' : 'clear'}`}>
                {money(detail.balance)}
              </div>
            </div>
            <div className="sup-tags">
              {detail.contact_person && <span className="badge">{detail.contact_person}</span>}
              {detail.phone && <span className="badge"><Icon name="phone" size={11} /> {detail.phone}</span>}
              {detail.payment_terms && <span className="badge">{detail.payment_terms}</span>}
            </div>
          </div>
          {detail.address && <p className="muted small sup-address">{detail.address}</p>}

          <h4>{t('ငွေစာရင်း')}</h4>
          {detail.ledger?.length ? (
            <div className="list ledger-list">
              {detail.ledger.map((l) => {
                const isPay = l.entry_type === 'payment';
                return (
                  <div className="list-row static ledger-row" key={l.id}>
                    <span className={`ledger-dot ${isPay ? 'pay' : 'bill'}`} />
                    <div className="grow">
                      <strong>{isPay ? t('ငွေချေ') : t('ကုန်ပစ္စည်း လက်ခံ')}</strong>
                      <small className="muted">
                        {[l.created_at ? shopDateTime(l.created_at) : '', l.method, l.note].filter(Boolean).join(' · ')}
                      </small>
                    </div>
                    <span className={`amount ${isPay ? 'paid' : ''}`}>{money(l.amount)}</span>
                  </div>
                );
              })}
            </div>
          ) : <Empty text={t('ငွေစာရင်း မရှိသေးပါ')} />}

          {detail.receipts?.length > 0 && (
            <>
              <h4>{t('နောက်ဆုံး လက်ခံမှုများ')}</h4>
              <div className="list">
                {detail.receipts.map((g) => (
                  <div className="list-row static ledger-row" key={g.id}>
                    <span className="ledger-dot bill" />
                    <div className="grow">
                      <strong>{g.grn_no}</strong>
                      <small className="muted">
                        {[g.po_no, g.received_at ? shopDateTime(g.received_at) : ''].filter(Boolean).join(' · ')}
                      </small>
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
      {pendingToggle && (
        <ConfirmDialog
          title={t('ကုန်သည် ပိတ်မည်')}
          message={t('ဒီကုန်သည်ကို ပိတ်မှာ သေချာပါသလား? (မှာယူမှု သမိုင်း မပျက်ပါ)')}
          detail={<strong>{pendingToggle.name}</strong>}
          confirmLabel={t('အတည်ပြုပါ')}
          onConfirm={() => { const row = pendingToggle; setPendingToggle(null); doToggleActive(row); }}
          onCancel={() => setPendingToggle(null)}
        />
      )}
    </div>
  );
}
