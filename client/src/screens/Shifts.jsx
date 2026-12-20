import React, { useEffect, useState } from 'react';
import { api, money, apiWithMeta } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field } from '../components/ui.jsx';
import { ActionBar, LoadMoreBar } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { shopDate, shopTime } from '../time.js';

const SHIFT_PAGE = 60;

export default function Shifts({ showToast }) {
  const { t } = useI18n();
  const [shift, setShift] = useState(null);
  const [history, setHistory] = useState([]);
  const [totalCount, setTotalCount] = useState(null);
  const [moreBusy, setMoreBusy] = useState(false);
  const [modal, setModal] = useState(null);
  const [cash, setCash] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('shifts');

  const load = async () => {
    setLoading(true);
    try {
      const [cur, hist] = await Promise.all([
        api('/shifts/current'),
        apiWithMeta(`/shifts?limit=${SHIFT_PAGE}&offset=0`)
      ]);
      setShift(cur);
      setHistory(hist.rows || []);
      setTotalCount(hist.totalCount);
    } catch (e) {
      showToast?.(String(e?.message || e) || t('ဖတ်ရန် မအောင်မြင်ပါ'));
    } finally {
      setLoading(false);
    }
  };

  const loadMore = async () => {
    setMoreBusy(true);
    try {
      const { rows, totalCount } = await apiWithMeta(`/shifts?limit=${SHIFT_PAGE}&offset=${history.length}`);
      const seen = new Set(history.map(h => h.shift.id));
      setHistory(prev => [...prev, ...(rows || []).filter(h => !seen.has(h.shift.id))]);
      if (totalCount != null) setTotalCount(totalCount);
    } catch (e) {
      showToast?.(String(e?.message || e) || t('ဖတ်ရန် မအောင်မြင်ပါ'));
    } finally {
      setMoreBusy(false);
    }
  };
  useEffect(() => { load(); }, []);

  const submitShift = async () => {
    try {
      if (modal === 'open') {
        await api('/shifts/open', { method: 'POST', body: JSON.stringify({ opening_cash: cash }) });
        showToast(t('ဆိုင်ဖွင့်ပြီးပါပြီ'));
      } else {
        const r = await api('/shifts/close', { method: 'POST', body: JSON.stringify({ closing_cash: cash, note }) });
        showToast(`${t('ဆိုင်ပိတ်ပြီး')} · ${t('ကွာခြားငွေ')} ${money(r.difference || 0)}`);
      }
      setModal(null);
      setCash('');
      setNote('');
      await load();
    } catch (e) { showToast(e.message); }
  };

  const creditCash = shift?.creditCash || 0;
  const creditTotal = shift?.creditTotal || 0;

  return (
    <div className="stack">
      <div className="page-head">
        <h2>{t('ဆိုင် ဖွင့်/ပိတ် · ငွေရှင်း')}</h2>
      </div>

      <ActionBar
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('ဆိုင် ဖွင့်/ပိတ် အနှစ်ချုပ်') }}
        primaryAction={shift ? (
          <button type="button" className="btn btn-add" onClick={() => { setCash(''); setNote(''); setModal('close'); }}><Icon name="check" size={15} /> <span className="lbl">{t('ဆိုင်ပိတ်')}</span></button>
        ) : (
          <button type="button" className="btn btn-add" onClick={() => { setCash(''); setModal('open'); }}><Icon name="cash" size={15} /> <span className="lbl">{t('ဆိုင်ဖွင့်')}</span></button>
        )} />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <section className="panel">
        <div className="panel-head">
          <h3><Icon name="clock" size={16} /> {t('ဆိုင် ဖွင့်/ပိတ် · ငွေရှင်း')}</h3>
        </div>
        {loading ? <div className="empty">{t('ဖတ်နေသည်…')}</div>
          : !shift ? <div className="empty">{t('ဆိုင် မဖွင့်ရသေးပါ')}</div> : (
          <div className="shift-grid">
            <div><span>{t('ဖွင့်ချိန်')}</span><strong>{shopDate(shift.shift.opened_at)} {shopTime(shift.shift.opened_at)}</strong></div>
            <div><span>{t('အစ လက်ကျန်ငွေ')}</span><strong>{money(shift.shift.opening_cash || 0)}</strong></div>
            <div><span>{t('ဝင်ငွေ')}</span><strong>{money(shift.sales)}</strong></div>
            <div><span>{t('Order')}</span><strong>{shift.orderCount}</strong></div>
            <div><span>{t('လက်ငင်း ငွေ')}</span><strong>{money(shift.cash)}</strong></div>
            <div><span>{t('အကြွေး')}</span><strong>{money(shift.byMethod.find(m => m.method === 'credit')?.amount || 0)}</strong></div>
            <div><span>{t('အကြွေး ပြန်ရငွေ')}</span><strong>{money(creditTotal)}</strong></div>
            <div><span>{t('လက်ငင်း အသုံးစရိတ်')}</span><strong>{money(shift.expenseCash || 0)}</strong></div>
            <div><span>{t('ပိတ်ရန် မျှော်မှန်း')}</span><strong>{money(shift.expectedCash)}</strong></div>
          </div>
        )}
        {shift && (
          <>
            <div className="shift-formula hint">
              {t('အစ လက်ကျန်ငွေ')} {money(shift.shift.opening_cash || 0)} + {t('လက်ငင်း ငွေ')} {money(shift.cash)} + {t('အကြွေး ပြန်ရငွေ')} {money(creditCash)} − {t('လက်ငင်း အသုံးစရိတ်')} {money(shift.expenseCash || 0)} = {t('ပိတ်ရန် မျှော်မှန်း')} {money(shift.expectedCash)}
            </div>
            {creditTotal !== creditCash && (
              <div className="hint">
                {t('အကြွေးပြန်ရငွေအနက် လက်ငင်းငွေ')} {money(creditCash)} {t('သာ ငွေရှင်းပုံးထဲ ပါသည်')}
              </div>
            )}
          </>
        )}
      </section>
      </SummarySection>

      <section className="panel">
        <div className="panel-head">
          <h3><Icon name="clock" size={16} /> {t('ဆိုင်ဖွင့်/ပိတ် မှတ်တမ်း')}</h3>
          <span className="badge">{totalCount ?? history.length}</span>
        </div>
        {history.length === 0 ? <div className="empty">{t('ဒေတာ မရှိပါ')}</div> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('ဖွင့်ချိန်')}</th>
                  <th>{t('ဝန်ထမ်း')}</th>
                  <th>{t('အရောင်း')}</th>
                  <th>{t('လက်ငင်း ငွေ')}</th>
                  <th>{t('အကြွေး ပြန်ရငွေ')}</th>
                  <th>{t('မျှော်မှန်း')}</th>
                  <th>{t('ပိတ်ငွေ')}</th>
                  <th>{t('ကွာခြားငွေ')}</th>
                </tr>
              </thead>
              <tbody>
                {history.map(h => (
                  <tr key={h.shift.id}>
                    <td>
                      <div>{shopDate(h.shift.opened_at)}</div>
                      <small className="muted">{shopTime(h.shift.opened_at)}{h.shift.closed_at ? ` → ${shopTime(h.shift.closed_at)}` : ` · ${t('ဖွင့်ထားဆဲ')}`}</small>
                    </td>
                    <td>{h.staff_name || '—'}</td>
                    <td>{money(h.sales)}</td>
                    <td>{money(h.cash)}</td>
                    <td>{money(h.creditCash || 0)}</td>
                    <td>{money(h.expectedCash)}</td>
                    <td>{h.shift.closing_cash != null ? money(h.shift.closing_cash) : '—'}</td>
                    <td><strong className={h.difference ? (h.difference < 0 ? 'neg' : 'pos') : ''}>{h.difference != null ? money(h.difference) : '—'}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <LoadMoreBar shown={history.length} total={totalCount ?? history.length} loading={moreBusy} onLoadMore={loadMore} />
      </section>

      {modal && (
        <Modal title={modal === 'open' ? t('ဆိုင် ဖွင့်') : t('ဆိုင် ပိတ် · ငွေရှင်း')} onClose={() => setModal(null)} footer={<>
          <button className="btn ghost" onClick={() => setModal(null)}>{t('မလုပ်တော့')}</button>
          <button className="btn" onClick={submitShift}>{modal === 'open' ? t('ဖွင့်မည်') : t('ပိတ်မည်')}</button>
        </>}>
          {modal === 'close' && shift && (
            <div className="pay-summary">
              <div className="row between"><span>{t('မျှော်မှန်း လက်ကျန်ငွေ')}</span><strong>{money(shift.expectedCash)}</strong></div>
              <div className="row between"><span>{t('စုစုပေါင်း အရောင်း')}</span><span>{money(shift.sales)}</span></div>
            </div>
          )}
          <Field label={modal === 'open' ? t('အစ လက်ကျန်ငွေ') : t('ပိတ်ချိန် လက်ကျန်ငွေ')}>
            <input type="number" value={cash} onChange={e => setCash(e.target.value)} placeholder="0" />
          </Field>
          {modal === 'close' && (
            <Field label={t('မှတ်ချက်')}><input value={note} onChange={e => setNote(e.target.value)} /></Field>
          )}
        </Modal>
      )}
    </div>
  );
}
