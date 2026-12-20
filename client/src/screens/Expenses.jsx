import React, { useEffect, useState } from 'react';
import { api, money, today, apiWithMeta } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty, AddableSelect, ConfirmDialog } from '../components/ui.jsx';
import { DataTableToolbar, LoadMoreBar } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { useDatePreset } from '../reportRange.js';
import { downloadCsv } from '../csv.js';

const EXPENSE_PAGE = 200;

const CATS = ['ပစ္စည်းဝယ်ခြင်း', 'လစာ', 'ဆိုင်ငှားခ', 'မီတာ/ရေ', 'ပြင်ဆင်မှု', 'သယ်ယူပို့ဆောင်ခ', 'အခြား'];
const METHODS = { cash: 'လက်ငင်း', bank: 'ဘဏ်/ကတ်' };

const newForm = () => ({
  spent_on: today(), category: CATS[0], vendor: '', amount: '', method: 'cash', note: ''
});

export default function Expenses({ staff, reload, showToast }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('expenses');
  const range = useDatePreset('month');
  const { from, to } = range;
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [cats, setCats] = useState([]);
  const [data, setData] = useState({ rows: [], count: 0, total: 0, cash: 0, bank: 0, byCategory: [] });
  const [moreBusy, setMoreBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [form, setForm] = useState(newForm);
  const canManage = staff?.role === 'owner';

  const loadCats = async () => {
    try { setCats(await api('/expense-categories')); } catch {}
  };
  useEffect(() => { loadCats(); }, []);

  /* Enter applies a typed query and clearing the box applies the empty one. Fetches read
     the applied value so an appended page never mixes two searches. */
  const [appliedQ, setAppliedQ] = useState('');
  useEffect(() => { if (!q.trim() && appliedQ) setAppliedQ(''); }, [q, appliedQ]);

  const params = () => {
    const p = new URLSearchParams({ from, to });
    if (appliedQ) p.set('q', appliedQ);
    if (category) p.set('category', category);
    return p;
  };

  const load = async () => {
    try {
      const p = params();
      p.set('limit', String(EXPENSE_PAGE));
      p.set('offset', '0');
      const { data: got } = await apiWithMeta(`/expenses?${p}`);
      setData(got);
    } catch (e) { showToast(e.message); }
  };

  const loadMore = async () => {
    setMoreBusy(true);
    try {
      const p = params();
      p.set('limit', String(EXPENSE_PAGE));
      p.set('offset', String(data.rows.length));
      const { data: got } = await apiWithMeta(`/expenses?${p}`);
      const seen = new Set(data.rows.map(r => r.id));
      setData(prev => ({ ...prev, ...(got || {}), rows: [...prev.rows, ...((got?.rows) || []).filter(r => !seen.has(r.id))] }));
    } catch (e) { showToast(e.message); }
    finally { setMoreBusy(false); }
  };

  useEffect(() => { load(); }, [from, to, category, appliedQ]);

  const openAdd = () => {
    setEditId(null);
    setForm({ ...newForm(), category: formCats[0] || CATS[0] });
    setAddOpen(true);
  };

  const openEdit = (x) => {
    setEditId(x.id);
    setForm({
      spent_on: x.spent_on || today(),
      category: x.category || formCats[0] || CATS[0],
      vendor: x.vendor || '',
      amount: String(x.amount ?? ''),
      method: x.method === 'bank' ? 'bank' : 'cash',
      note: x.note || ''
    });
    setAddOpen(true);
  };

  const closeForm = () => {
    setAddOpen(false);
    setEditId(null);
    setForm(newForm());
  };

  const saveExpense = async () => {
    if (!(Number(form.amount) > 0)) return showToast(t('ပမာဏ ထည့်ပါ'));
    try {
      if (editId) await api(`/expenses/${editId}`, { method: 'PATCH', body: JSON.stringify(form) });
      else await api('/expenses', { method: 'POST', body: JSON.stringify(form) });
      const wasEdit = !!editId;
      closeForm();
      await Promise.all([load(), loadCats()]);
      if (reload) await reload();
      showToast(t(wasEdit ? 'အသုံးစရိတ် ပြင်ပြီးပါပြီ' : 'အသုံးစရိတ် မှတ်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  const remove = async (x) => {
    try {
      await api(`/expenses/${x.id}`, { method: 'DELETE' });
      setPendingDelete(null);
      await Promise.all([load(), loadCats()]);
      if (reload) await reload();
      showToast(t('ဖျက်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  /* An export that quietly leaves rows behind is worse than no export, so this walks
     every page of the current filter instead of dumping only what is on screen. */
  const exportCsv = async () => {
    const p = params();
    p.set('limit', '1000');
    let rows = [];
    try {
      for (let offset = 0; ;) {
        p.set('offset', String(offset));
        const { data: got } = await apiWithMeta(`/expenses?${p}`);
        const chunk = got?.rows || [];
        rows = rows.concat(chunk);
        offset += chunk.length;
        if (!chunk.length || offset >= Number(got?.count ?? offset)) break;
      }
    } catch (e) { return showToast(e.message); }
    downloadCsv(`expenses-${from}_${to}.csv`,
      [t('ရက်စွဲ'), t('အမျိုးအစား'), t('ပေးချေသူ'), t('ငွေပေးချေမှု'), t('မှတ်ချက်'), t('ပမာဏ'), t('ဝန်ထမ်း')],
      rows.map(x => [x.spent_on, x.category, x.vendor, t(METHODS[x.method] || x.method), x.note, x.amount, x.staff_name || '']));
    showToast(t('CSV ရယူပြီးပါပြီ'));
  };

  const catOptions = [...new Set([
    ...cats.map(c => c.name),
    ...data.byCategory.map(c => c.category).filter(Boolean)
  ])];
  const formCats = cats.length ? cats.map(c => c.name) : CATS;

  return (
    <div className="stack">
      <div className="page-head inline">
        <div>
          <h2>{t('အသုံးစရိတ်')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        onSubmit={() => setAppliedQ(q.trim())}
        searchPlaceholder={t('ပေးချေသူ / မှတ်ချက် ရှာရန်…')}
        range={range}
        filterGroups={[{
          key: 'category',
          icon: 'tag',
          label: t('အမျိုးအစား အားလုံး'),
          sheetTitle: t('အသုံးစရိတ် အမျိုးအစား ရွေးရန်'),
          allLabel: t('အမျိုးအစား အားလုံး'),
          allValue: '',
          value: category,
          onChange: setCategory,
          options: catOptions.map((c) => ({ value: c, label: t(c) })),
        }]}
        onExportExcel={data.rows.length ? exportCsv : null}
        exportLabel="CSV"
        primaryAction={
          <button type="button" className="btn btn-add" data-action="add-expense" onClick={openAdd}>
            <Icon name="plus" size={16} /> <span className="lbl">{t('အသုံးစရိတ် ထည့်')}</span>
          </button>
        }
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('အသုံးစရိတ် အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stat-grid compact">
        <div className="stat-card rose">
          <span>{t('စုစုပေါင်း အသုံးစရိတ်')}</span>
          <strong>{money(data.total)}</strong>
          <small className="muted">{data.count} {t('မှတ်တမ်း')}</small>
        </div>
        <div className="stat-card">
          <span>{t('လက်ငင်း အသုံးစရိတ်')}</span>
          <strong>{money(data.cash)}</strong>
          <small className="muted">{t('ငွေပေးချေမှု')}</small>
        </div>
        <div className="stat-card indigo">
          <span>{t('ဘဏ်/ကတ်')}</span>
          <strong>{money(data.bank)}</strong>
          <small className="muted">{t('ငွေပေးချေမှု')}</small>
        </div>
      </div>
      </SummarySection>

      <section className="panel">
        <div className="panel-head"><h3><Icon name="receipt" size={16} /> {t('အသုံးစရိတ် မှတ်တမ်း')}</h3></div>
        {data.rows.length === 0 ? <Empty text={t('ဒေတာ မရှိပါ')} /> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('ရက်စွဲ')}</th>
                  <th>{t('အမျိုးအစား')}</th>
                  <th>{t('ပေးချေသူ')}</th>
                  <th>{t('ငွေပေးချေမှု')}</th>
                  <th>{t('မှတ်ချက်')}</th>
                  <th>{t('အသုံးစရိတ် ပမာဏ')}</th>
                  {canManage && <th />}
                </tr>
              </thead>
              <tbody>
                {data.rows.map(x => (
                  <tr key={x.id}>
                    <td>{x.spent_on}</td>
                    <td>{x.category || t('အခြား')}</td>
                    <td>{x.vendor || '—'}</td>
                    <td>{t(METHODS[x.method] || x.method)}</td>
                    <td className="muted">{x.note || '—'}</td>
                    <td><strong>{money(x.amount)}</strong></td>
                    {canManage && (
                      <td>
                        <div className="row gap">
                          <button className="icon-btn act-edit" onClick={() => openEdit(x)} aria-label={t('ပြင်')} title={t('ပြင်')}>
                            <Icon name="edit" size={15} />
                          </button>
                          <button className="icon-btn act-delete" onClick={() => setPendingDelete(x)} aria-label={t('ဖျက်')} title={t('ဖျက်')}>
                            <Icon name="trash" size={15} />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMoreBar shown={data.rows.length} total={data.count} loading={moreBusy} onLoadMore={loadMore} />
      </section>

      {pendingDelete && (
        <ConfirmDialog
          title={t('အသုံးစရိတ် ဖျက်မည်')}
          message={t('ဒီအသုံးစရိတ်ကို ဖျက်မှာ သေချာပါသလား?')}
          detail={<>
            <strong>{pendingDelete.vendor || pendingDelete.category || t('အခြား')}</strong>
            <span>{money(pendingDelete.amount)}</span>
            {pendingDelete.category && pendingDelete.vendor ? <small className="muted">{pendingDelete.category}</small> : null}
          </>}
          confirmLabel={t('ဖျက်')}
          onConfirm={() => remove(pendingDelete)}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {addOpen && (
        <Modal title={t(editId ? 'အသုံးစရိတ် ပြင်မည်' : 'အသုံးစရိတ် ထည့်')} onClose={closeForm} footer={<>
          <button className="btn ghost" onClick={closeForm}>{t('မလုပ်တော့')}</button>
          <button className="btn" onClick={saveExpense}>{t('သိမ်းမည်')}</button>
        </>}>
          <div className="form-grid">
            <Field label={t('ရက်စွဲ')}>
              <input type="date" value={form.spent_on} onChange={e => setForm({ ...form, spent_on: e.target.value })} />
            </Field>
            <Field label={t('အမျိုးအစား')}>
              <AddableSelect
                value={form.category}
                onChange={(v) => setForm({ ...form, category: v })}
                onAdd={async (name) => {
                  await api('/expense-categories', { method: 'POST', body: JSON.stringify({ name }) });
                  await loadCats();
                  showToast(t('အမျိုးအစား အသစ် ထည့်ပြီးပါပြီ'));
                  return name;
                }}
                addLabel={t('အမျိုးအစား အသစ်')}
                namePlaceholder={t('အမျိုးအစားအမည်')}
              >
                {formCats.map(c => <option key={c} value={c}>{c}</option>)}
              </AddableSelect>
            </Field>
            <Field label={t('ပေးချေသူ')}>
              <input value={form.vendor} onChange={e => setForm({ ...form, vendor: e.target.value })} />
            </Field>
            <Field label={t('အသုံးစရိတ် ပမာဏ')}>
              <input type="number" min="0" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} />
            </Field>
            <Field label={t('ငွေပေးချေမှု')}>
              <select value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>
                <option value="cash">{t('လက်ငင်း')}</option>
                <option value="bank">{t('ဘဏ်/ကတ်')}</option>
              </select>
            </Field>
          </div>
          <Field label={t('မှတ်ချက်')}>
            <input value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} />
          </Field>
        </Modal>
      )}
    </div>
  );
}
