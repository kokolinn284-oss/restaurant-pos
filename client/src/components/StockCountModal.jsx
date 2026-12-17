import React, { useEffect, useMemo, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Modal, Field, Empty, useMediaQuery } from './ui.jsx';

const fmtQty = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000);

/* One counting sheet: the system balance at open, the counted figure typed in,
   and the difference that posting will turn into adjust moves. */
export default function StockCountModal({ onClose, onDone, showToast }) {
  const { t } = useI18n();
  const [rows, setRows] = useState(null);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  /* A four column ledger cannot fit a phone, and the counted figure would sit off
     screen — under the counting width the sheet becomes a row-per-item list. */
  const narrow = useMediaQuery('(max-width: 560px)');

  useEffect(() => {
    let alive = true;
    api('/stock-counts/new')
      .then((d) => { if (alive) setRows((d.items || []).map((r) => ({ ...r, counted: '' }))); })
      .catch((e) => showToast(e.message));
    return () => { alive = false; };
  }, []);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? (rows || []).filter((r) => (r.name || '').toLowerCase().includes(q)) : rows || [];
  }, [rows, search]);

  const touched = (rows || []).filter((r) => r.counted !== '');
  const diffOf = (r) =>
    r.counted === '' ? 0 : Math.round((Number(r.counted) - r.system_qty) * 1000) / 1000;
  const diffValue = touched.reduce((s, r) => s + diffOf(r) * (Number(r.unit_cost) || 0), 0);
  const setCounted = (id, v) => setRows((prev) => prev.map((x) => (x.item_id === id ? { ...x, counted: v } : x)));

  const submit = async () => {
    if (!touched.length) return showToast(t('အနည်းဆုံး ပစ္စည်း တစ်မျိုး ချိန်ညှိပါ'));
    setBusy(true);
    try {
      const res = await api('/stock-counts', {
        method: 'POST',
        body: JSON.stringify({
          note,
          items: touched.map((r) => ({ item_id: r.item_id, counted_qty: Number(r.counted) })),
        }),
      });
      onDone?.(res);
      onClose();
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t('စာရင်းချိန်ညှိခြင်း')}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>{t('မလုပ်တော့ပါ')}</button>
          <button type="button" className="btn primary" onClick={submit} disabled={busy || !touched.length}>
            {t('အတည်ပြု ချိန်ညှိမည်')} ({touched.length})
          </button>
        </>
      }
    >
      <div className="row between gap wrap">
        <input
          placeholder={t('ပစ္စည်း ရှာရန်')}
          style={{ minWidth: 220 }}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="muted small">
          {t('ချိန်ညှိပြီး')}: {touched.length} · {t('ကွာဟမှု တန်ဖိုး')}: {money(Math.round(diffValue))}
        </span>
      </div>

      {!rows ? (
        <Empty text={t('ချိန်ညှိမည့် စာရင်း ရယူနေသည်…')} />
      ) : visible.length === 0 ? (
        <Empty text={t('ပစ္စည်း မတွေ့ပါ')} />
      ) : narrow ? (
        <div className="sc-list">
          {visible.map((r) => {
            const diff = diffOf(r);
            return (
              <div className="sc-row" key={r.item_id}>
                <div className="sc-name">
                  <strong>{r.name}</strong>
                  <small className="muted"> ({r.unit})</small>
                </div>
                <div className="sc-ctrl">
                  <span className="sc-sys">{t('စနစ် လက်ကျန်')} {fmtQty(r.system_qty)}</span>
                  <input
                    className="sc-input"
                    type="number"
                    step="0.001"
                    inputMode="decimal"
                    value={r.counted}
                    placeholder={fmtQty(r.system_qty)}
                    onChange={(e) => setCounted(r.item_id, e.target.value)}
                  />
                  <span className={`sc-diff ${diff < 0 ? 'neg' : diff > 0 ? 'pos' : ''}`}>
                    {r.counted === '' ? '—' : `${diff > 0 ? '+' : ''}${fmtQty(diff)}`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
          <table className="table">
            <thead>
              <tr>
                <th>{t('ပစ္စည်း')}</th>
                <th className="right">{t('စနစ် လက်ကျန်')}</th>
                <th className="right">{t('တကယ် ရေတွက်မှု')}</th>
                <th className="right">{t('ကွာဟမှု')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const diff = diffOf(r);
                return (
                  <tr key={r.item_id}>
                    <td>
                      <strong>{r.name}</strong>
                      <small className="muted"> ({r.unit})</small>
                    </td>
                    <td className="right muted">{fmtQty(r.system_qty)}</td>
                    <td className="right">
                      <input
                        type="number"
                        step="0.001"
                        style={{ width: 110, textAlign: 'right' }}
                        value={r.counted}
                        placeholder={fmtQty(r.system_qty)}
                        onChange={(e) => setCounted(r.item_id, e.target.value)}
                      />
                    </td>
                    <td className="right" style={{ color: diff === 0 ? 'inherit' : diff < 0 ? '#dc2626' : '#059669' }}>
                      {r.counted === '' ? '—' : `${diff > 0 ? '+' : ''}${fmtQty(diff)}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Field label={t('မှတ်ချက်')}>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('ဥပမာ — လစဉ် ဂိုဒေါင်း စာရင်း')} />
      </Field>
    </Modal>
  );
}
