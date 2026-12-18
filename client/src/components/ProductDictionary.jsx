import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty } from './ui.jsx';
import { DataTableToolbar } from './DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from './datapos.jsx';

/* Master data for stock products (ဂိုဒေါင်း ပစ္စည်း): the category list and the
   unit list. Every add / edit / delete here is the single source of truth the
   product form pulls from, so nothing can be typed as free text and drift out
   of sync. */

export default function ProductDictionary({ kind = 'category', showToast }) {
  const { t } = useI18n();
  const isCat = kind === 'category';
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle(isCat ? 'product-categories' : 'product-units');
  const base = isCat ? '/product-categories' : '/product-units';
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null);   // { id?, name, short? }
  const [del, setDel] = useState(null);     // row pending deletion
  const [formErr, setFormErr] = useState('');

  const load = async () => {
    try {
      const r = await api(base);
      setRows(Array.isArray(r) ? r : []);
    } catch (e) { showToast(e.message); }
  };
  useEffect(() => { load(); }, [kind]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((r) =>
      (r.name || '').toLowerCase().includes(needle) ||
      (r.short || '').toLowerCase().includes(needle));
  }, [rows, q]);

  const inUse = useMemo(() => rows.filter((r) => r.count > 0).length, [rows]);

  const openNew = () => {
    setFormErr('');
    setEdit(isCat ? { name: '' } : { name: '', short: '' });
  };

  const save = async () => {
    const name = (edit?.name || '').trim();
    if (!name) { setFormErr(t(isCat ? 'အမျိုးအစား အမည် ထည့်ပါ' : 'ယူနစ် အမည် ထည့်ပါ')); return; }
    setBusy(true); setFormErr('');
    try {
      const body = isCat ? { name } : { name, short: (edit.short || '').trim() };
      if (edit.id) await api(`${base}/${edit.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await api(base, { method: 'POST', body: JSON.stringify(body) });
      setEdit(null);
      await load();
      showToast(t(edit.id ? 'သိမ်းပြီးပါပြီ' : 'အသစ် ထည့်ပြီးပါပြီ'));
    } catch (e) { setFormErr(e.message); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!del) return;
    setBusy(true);
    try {
      await api(`${base}/${del.id}`, { method: 'DELETE' });
      setDel(null);
      await load();
      showToast(t('ဖျက်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); setDel(null); }
    finally { setBusy(false); }
  };

  const move = async (idx, dir) => {
    const next = [...rows];
    const to = idx + dir;
    if (to < 0 || to >= next.length) return;
    [next[idx], next[to]] = [next[to], next[idx]];
    setRows(next);
    try {
      await api(`${base}/reorder`, {
        method: 'POST',
        body: JSON.stringify({ ids: next.map((r) => r.id) }),
      });
    } catch (e) { showToast(e.message); load(); }
  };

  const usageOf = (row) => t('ပစ္စည်း') + ' ' + (row.count || 0);

  return (
    <div className="stack ps-page">
      <div className="page-head">
        <div>
          <h2>{t(isCat ? 'ကုန်ပစ္စည်း အမျိုးအစားများ' : 'ကုန်ပစ္စည်း ယူနစ်များ')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        searchPlaceholder={isCat ? t('အမျိုးအစား ရှာရန်') : t('ယူနစ် ရှာရန်')}
        summary={{ open: sumOpen, onToggle: toggleSum, label: t(isCat ? 'အမျိုးအစား အနှစ်ချုပ်' : 'ယူနစ် အနှစ်ချုပ်') }}
        primaryAction={
          <button
            type="button"
            className="btn btn-add"
            data-action={isCat ? 'add-product-category' : 'add-product-unit'}
            onClick={openNew}
          >
            <Icon name="plus" size={16} />
            <span className="lbl">{isCat ? t('အမျိုးအစား အသစ်') : t('ယူနစ် အသစ်')}</span>
          </button>
        }
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="ps-stats">
        <div className="dcard ps-stat">
          <span className={`ps-stat-ico ${isCat ? 't-amber' : 't-sky'}`}><Icon name={isCat ? 'tag' : 'list'} size={16} /></span>
          <div>
            <strong>{rows.length}</strong>
            <span className="muted small">{t(isCat ? 'အမျိုးအစားများ' : 'ယူနစ်များ')}</span>
          </div>
        </div>
        <div className="dcard ps-stat">
          <span className="ps-stat-ico t-emerald"><Icon name="checkSquare" size={16} /></span>
          <div>
            <strong>{inUse}</strong>
            <span className="muted small">{t('အသုံးပြုနေသော အမည်များ')}</span>
          </div>
        </div>
      </div>
      </SummarySection>

      {filtered.length === 0 ? (
        <Empty text={q
          ? t('ရှာတွေ့ မရပါ')
          : t(isCat ? 'အမျိုးအစား မရှိသေးပါ — အသစ် ထည့်ပါ' : 'ယူနစ် မရှိသေးပါ — အသစ် ထည့်ပါ')} />
      ) : (
        <div className="table-wrap ps-table-wrap">
          <table className="table ps-table">
            <thead>
              <tr>
                <th className="ps-th-name">{isCat ? t('အမျိုးအစား') : t('ယူနစ်')}</th>
                {!isCat && <th className="ps-th-short">{t('အတိုကောက်')}</th>}
                <th className="right">{t('ပစ္စည်း')}</th>
                <th className="center ps-th-order">{t('အစဉ်')}</th>
                <th className="right ps-th-act">{t('လုပ်ဆောင်ချက်')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const idx = rows.indexOf(row);
                return (
                  <tr key={row.id}>
                    <td>
                      <div className="ps-name">
                        <span className="ps-dot" aria-hidden="true" />
                        <span className="ps-name-text">{row.name}</span>
                      </div>
                    </td>
                    {!isCat && <td className="muted ps-short ps-short-cell">{row.short || '—'}</td>}
                    <td className="right">
                      {row.count > 0
                        ? <span className="badge indigo">{usageOf(row)}</span>
                        : <span className="muted small">{usageOf(row)}</span>}
                    </td>
                    <td className="center ps-order-cell">
                      <div className="ps-order">
                      <button type="button" className="icon-btn xs" disabled={idx <= 0}
                        onClick={() => move(idx, -1)} title={t('အထက်သို့ ရွှေ့')}>
                        <Icon name="chevronUp" size={15} />
                      </button>
                      <button type="button" className="icon-btn xs" disabled={idx >= rows.length - 1}
                        onClick={() => move(idx, 1)} title={t('အောက်သို့ ရွှေ့')}>
                        <Icon name="chevronDown" size={15} />
                      </button>
                      </div>
                    </td>
                    <td className="right">
                      <div className="ps-actions">
                      <button type="button" className="icon-btn xs act-edit"
                        onClick={() => { setFormErr(''); setEdit({ ...row }); }} title={t('ပြင်')}>
                        <Icon name="edit" size={15} />
                      </button>
                      <button type="button" className="icon-btn xs act-delete"
                        onClick={() => setDel(row)} title={t('ဖျက်')}>
                        <Icon name="trash" size={15} />
                      </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="muted small ps-foot">
        {isCat
          ? t('ဤအမျိုးအစားများကို ပစ္စည်း ထည့်/ပြင် ဝင်းဒိုးထဲက အမျိုးအစား စာရင်းတွင် တိုက်ရိုက် သုံးပါသည်။ အမည်ပြောင်းလျှင် အဲဒီအမျိုးအစားထဲက ပစ္စည်းအားလုံး အလိုအလျောက် ပြောင်းသွားမည်။')
          : t('ဤယူနစ်များကို ပစ္စည်း ထည့်/ပြင် ဝင်းဒိုးထဲက ယူနစ် စာရင်းတွင် တိုက်ရိုက် သုံးပါသည်။ အမည်ပြောင်းလျှင် အဲဒီယူနစ် သုံးထားသော ပစ္စည်းအားလုံး အလိုအလျောက် ပြောင်းသွားမည်။')}
      </p>

      {edit && (
        <Modal
          title={edit.id
            ? (isCat ? t('အမျိုးအစား ပြင်ဆင်ရန်') : t('ယူနစ် ပြင်ဆင်ရန်'))
            : (isCat ? t('အမျိုးအစား အသစ်') : t('ယူနစ် အသစ်'))}
          onClose={() => setEdit(null)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setEdit(null)}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn primary" disabled={busy} onClick={save}>{t('သိမ်းမည်')}</button>
          </>}>
          <Field label={isCat ? t('အမျိုးအစား အမည်') : t('ယူနစ် အမည်')}>
            <input autoFocus value={edit.name || ''}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
              placeholder={isCat ? t('ဥပမာ — အရက်') : t('ဥပမာ — ကီလို')} />
          </Field>
          {!isCat && (
            <Field label={t('အတိုကောက်')} hint={t('ရွေးချယ်နိုင် — စာရင်းနှင့် ပရင့်တွင် အတိုသုံးရန်')}>
              <input value={edit.short || ''}
                onChange={(e) => setEdit({ ...edit, short: e.target.value })}
                placeholder="kg" />
            </Field>
          )}
          {edit.id && (
            <p className="muted small">{t('အမည်ပြောင်းလျှင် ဤအမည်ကို သုံးထားသော ပစ္စည်း')} {edit.count || 0} {t('ခု အလိုအလျောက် ပြောင်းသွားမည်။')}</p>
          )}
          {formErr && <p className="ps-err">{formErr}</p>}
        </Modal>
      )}

      {del && (
        <Modal
          title={isCat ? t('အမျိုးအစား ဖျက်ရန်') : t('ယူနစ် ဖျက်ရန်')}
          onClose={() => setDel(null)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setDel(null)}>{t('မလုပ်တော့')}</button>
            <button type="button" className="btn danger" disabled={busy || del.count > 0} onClick={remove}>{t('ဖျက်')}</button>
          </>}>
          <p><strong>{del.name}</strong></p>
          {del.count > 0 ? (
            <p className="ps-warn">
              {t('ပစ္စည်း')} {del.count} {t('ခု ဤအမည်ကို သုံးနေသေးသည်။ ဖျက်လို့ မရပါ — အရင် ပစ္စည်းတွေကို အခြားတစ်ခုသို့ ပြောင်းပါ။')}
            </p>
          ) : (
            <p className="muted">{t('ဤအမည်ကို မည်သည့်နေရာမှာမှ မသုံးထားပါ။ ဖျက်လိုက်လျှင် ပြန်လည် မရနိုင်ပါ။')}</p>
          )}
        </Modal>
      )}
    </div>
  );
}
