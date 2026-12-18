import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty, Switch, ConfirmDialog } from '../components/ui.jsx';
import { DataTableToolbar, Pagination } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';

const emptyPromo = {
  name: '',
  type: 'percent',
  value: 5,
  min_subtotal: 0,
  start_time: '',
  end_time: '',
  active: 1,
};

const STATUS_FILTERS = [
  { key: 'all', label: 'အားလုံး' },
  { key: 'on', label: 'အသက်ဝင်နေသည်' },
  { key: 'off', label: 'ပိတ်ထားသည်' },
];

export default function Promotions({ reload, showToast }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('promotions');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [promoEdit, setPromoEdit] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      setRows(await api('/promotions'));
    } catch (e) {
      showToast(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);
  useEffect(() => { setPage(1); }, [q, status, pageSize]);

  const counts = useMemo(() => ({
    all: rows.length,
    on: rows.filter(p => p.active).length,
    off: rows.filter(p => !p.active).length,
    percent: rows.filter(p => p.type === 'percent').length,
  }), [rows]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(p => {
      if (status === 'on' && !p.active) return false;
      if (status === 'off' && p.active) return false;
      if (!needle) return true;
      return (p.name || '').toLowerCase().includes(needle);
    });
  }, [rows, q, status]);

  const paged = useMemo(() => {
    if (pageSize === 'all') return list;
    const start = (page - 1) * pageSize;
    return list.slice(start, start + pageSize);
  }, [list, page, pageSize]);

  const savePromo = async () => {
    try {
      if (!promoEdit.name) return showToast(t('အမည် ထည့်ပါ'));
      const payload = {
        name: promoEdit.name,
        type: promoEdit.type,
        value: Number(promoEdit.value) || 0,
        min_subtotal: Number(promoEdit.min_subtotal) || 0,
        start_time: promoEdit.start_time || '',
        end_time: promoEdit.end_time || '',
        active: promoEdit.active ? 1 : 0,
      };
      if (promoEdit.id) await api(`/promotions/${promoEdit.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      else await api('/promotions', { method: 'POST', body: JSON.stringify(payload) });
      setPromoEdit(null);
      await load();
      await reload();
      showToast(t('သိမ်းပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  const togglePromo = async (p) => {
    try {
      await api(`/promotions/${p.id}`, { method: 'PATCH', body: JSON.stringify({ active: p.active ? 0 : 1 }) });
      await load();
      await reload();
    } catch (e) {
      showToast(e.message);
    }
  };

  const removePromo = async (p) => {
    setPendingDelete(null);
    try {
      await api(`/promotions/${p.id}`, { method: 'DELETE' });
      await load();
      await reload();
      showToast(t('ဖျက်ပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h2>{t('ပရိုမိုးရှင်း')}</h2>
          <p className="muted small mt-3">
            {t('ငွေရှင်းချိန် အလိုအလျောက် ရွေးချယ်နိုင်မည့် အထူးဈေးများ')}
          </p>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        searchPlaceholder={t('ပရိုမိုးရှင်း အမည် ရှာ')}
        filterGroups={[{
          key: 'status',
          icon: 'spark',
          label: t('အခြေအနေ'),
          sheetTitle: t('ပရိုမိုးရှင်း အခြေအနေ ရွေးရန်'),
          allLabel: t('အားလုံး'),
          allValue: 'all',
          value: status,
          onChange: setStatus,
          totalCount: counts.all,
          options: STATUS_FILTERS.filter((f) => f.key !== 'all')
            .map((f) => ({ value: f.key, label: t(f.label), count: counts[f.key] })),
        }]}
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('ပရိုမိုးရှင်း အနှစ်ချုပ်') }}
        primaryAction={
          <button type="button" className="btn btn-add" data-action="add-promotion" onClick={() => setPromoEdit({ ...emptyPromo })}>
            <Icon name="plus" size={16} /> <span className="lbl">{t('ပရိုမိုးရှင်း အသစ်')}</span>
          </button>
        }
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stat-grid compact">
        <div className="stat-card">
          <span>{t('အားလုံး')}</span>
          <strong>{counts.all}</strong>
          <small className="muted">{t('ပရိုမိုးရှင်း')}</small>
        </div>
        <div className="stat-card amber">
          <span>{t('အသက်ဝင်နေသည်')}</span>
          <strong>{counts.on}</strong>
          <small className="muted">{t('ပရိုမိုးရှင်း')}</small>
        </div>
        <div className="stat-card indigo">
          <span>{t('ပိတ်ထားသည်')}</span>
          <strong>{counts.off}</strong>
          <small className="muted">{t('ပရိုမိုးရှင်း')}</small>
        </div>
        <div className="stat-card rose">
          <span>{t('ရာခိုင်နှုန်း')}</span>
          <strong>{counts.percent}</strong>
          <small className="muted">{counts.all - counts.percent} {t('လျှော့ငွေ')}</small>
        </div>
      </div>
      </SummarySection>

      {loading ? (
        <div className="empty">{t('ဖတ်နေသည်…')}</div>
      ) : list.length === 0 ? (
        <Empty text={t('ပရိုမိုးရှင်း မရှိသေးပါ')} />
      ) : (
        <>
          <div className="promo-grid">
            {paged.map((p) => (
              <div className={`promo-card ${p.active ? '' : 'off'}`} key={p.id}>
                <div className="row between">
                  <span className={`badge ${p.active ? 'ok' : 'bad'}`}>
                    {p.active ? t('အသက်ဝင်နေသည်') : t('ပိတ်ထားသည်')}
                  </span>
                  <Switch on={!!p.active} onClick={() => togglePromo(p)} label={p.name} />
                </div>
                <div className="promo-value">
                  {p.type === 'percent' ? `${p.value}%` : money(p.value)}
                  <small>{p.type === 'percent' ? t('လျော့') : t('လျှော့ငွေ')}</small>
                </div>
                <div className="promo-name">{p.name}</div>
                <div className="promo-meta">
                  {p.min_subtotal > 0
                    ? `${t('အနည်းဆုံး ဝယ်ယူငွေ')} ${money(p.min_subtotal)}`
                    : t('ကန့်သတ်ချက် မရှိ')}
                </div>
                <div className="promo-meta">
                  <Icon name="clock" size={12} /> {p.start_time || '00:00'} – {p.end_time || '23:59'}
                </div>
                <div className="row gap mt-4">
                  <button
                    type="button"
                    className="btn ghost sm act-edit"
                    onClick={() => setPromoEdit({ ...p })}
                  >
                    {t('ပြင်')}
                  </button>
                  <button
                    type="button"
                    className="btn sm act-delete"
                    onClick={() => setPendingDelete(p)}
                  >
                    {t('ဖျက်')}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <Pagination
            currentPage={page}
            pageSize={pageSize}
            totalItems={list.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </>
      )}

      {promoEdit && (
        <Modal
          title={promoEdit.id ? t('ပရိုမိုးရှင်း ပြင်') : t('ပရိုမိုးရှင်း အသစ်')}
          onClose={() => setPromoEdit(null)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setPromoEdit(null)}>
              {t('မလုပ်တော့')}
            </button>
            <button type="button" className="btn" onClick={savePromo}>
              {t('သိမ်းမည်')}
            </button>
          </>}
        >
          <Field label={t('အမည်')}>
            <input
              value={promoEdit.name}
              onChange={(e) => setPromoEdit({ ...promoEdit, name: e.target.value })}
              placeholder={t('ဥပမာ — ညနေ ၅% လျှော့')}
            />
          </Field>
          <div className="form-grid">
            <Field label={t('အမျိုးအစား')}>
              <select
                value={promoEdit.type}
                onChange={(e) => setPromoEdit({ ...promoEdit, type: e.target.value })}
              >
                <option value="percent">{t('ရာခိုင်နှုန်း')} (%)</option>
                <option value="amount">{t('ငွေပမာဏ')} (Ks)</option>
              </select>
            </Field>
            <Field label={promoEdit.type === 'percent' ? t('လျော့ %') : t('လျှော့ငွေ')}>
              <input
                type="number"
                value={promoEdit.value}
                onChange={(e) => setPromoEdit({ ...promoEdit, value: e.target.value })}
              />
            </Field>
            <Field label={t('အနည်းဆုံး ဝယ်ယူငွေ')}>
              <input
                type="number"
                value={promoEdit.min_subtotal}
                onChange={(e) => setPromoEdit({ ...promoEdit, min_subtotal: e.target.value })}
              />
            </Field>
            <Field label={t('အခြေအနေ')}>
              <select
                value={promoEdit.active ? 1 : 0}
                onChange={(e) => setPromoEdit({ ...promoEdit, active: Number(e.target.value) })}
              >
                <option value={1}>{t('အသက်ဝင်နေသည်')}</option>
                <option value={0}>{t('ပိတ်ထားသည်')}</option>
              </select>
            </Field>
            <Field label={t('စတင်ချိန်')}>
              <input
                type="time"
                value={promoEdit.start_time}
                onChange={(e) => setPromoEdit({ ...promoEdit, start_time: e.target.value })}
              />
            </Field>
            <Field label={t('ပြီးဆုံးချိန်')}>
              <input
                type="time"
                value={promoEdit.end_time}
                onChange={(e) => setPromoEdit({ ...promoEdit, end_time: e.target.value })}
              />
            </Field>
          </div>
        </Modal>
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={t('ပရိုမိုးရှင်း ဖျက်မည်')}
          message={t('ဖျက်မှာ သေချာပါသလား?')}
          detail={<strong>{pendingDelete.name}</strong>}
          confirmLabel={t('ဖျက်')}
          onConfirm={() => removePromo(pendingDelete)}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}
