import React, { useEffect, useMemo, useState } from 'react';
import { api, money, apiWithMeta } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field } from '../components/ui.jsx';
import { DataTableToolbar, LoadMoreBar } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';

const TIER_KEY = { normal: 'ပုံမှန်', silver: 'ငွေရောင်', gold: 'ရွှေရောင်' };
const TIER_ORDER = ['gold', 'silver', 'normal'];
const MEMBER_PAGE = 200;

export default function Members({ data, reload, showToast, go }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('members');
  const [q, setQ] = useState('');
  const [tier, setTier] = useState('all');
  const [edit, setEdit] = useState(null);
  const [del, setDel] = useState(null);
  const [delBusy, setDelBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', note: '' });
  const [rows, setRows] = useState(null);
  const [totalCount, setTotalCount] = useState(null);
  const [moreBusy, setMoreBusy] = useState(false);
  /* When the endpoint cannot be reached the whole local list is shown instead of a page. */
  const [paged, setPaged] = useState(true);

  const customers = data.customers || [];
  const totalPoints = useMemo(() => customers.reduce((s, c) => s + Number(c.points || 0), 0), [customers]);
  const creditTotal = Number(data.creditOutstanding || 0);

  const localList = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return customers.filter(c => {
      if (tier !== 'all' && (c.tier || 'normal') !== tier) return false;
      if (!needle) return true;
      return (c.name || '').toLowerCase().includes(needle) || (c.phone || '').includes(needle);
    });
  }, [customers, q, tier]);

  const list = paged ? (rows ?? localList.slice(0, MEMBER_PAGE)) : localList;
  const total = paged ? (totalCount ?? localList.length) : localList.length;

  const fetchPage = async (offset, append) => {
    const p = new URLSearchParams({ limit: String(MEMBER_PAGE), offset: String(offset) });
    if (q.trim()) p.set('q', q.trim());
    if (tier !== 'all') p.set('tier', tier);
    try {
      const { rows: got, totalCount: tc } = await apiWithMeta(`/customers?${p}`);
      const page = got || [];
      setPaged(true);
      setRows(prev => {
        if (!append || !prev) return page;
        const seen = new Set(prev.map(r => r.id));
        return [...prev, ...page.filter(r => !seen.has(r.id))];
      });
      setTotalCount(tc ?? (offset + page.length));
    } catch {
      setPaged(false);
      setRows(null);
    }
  };

  useEffect(() => {
    setRows(null);
    setTotalCount(null);
    const id = setTimeout(() => fetchPage(0, false), 250);
    return () => clearTimeout(id);
  }, [q, tier]);

  const loadMore = async () => {
    setMoreBusy(true);
    await fetchPage(list.length, true);
    setMoreBusy(false);
  };

  const add = async () => {
    if (!form.name.trim()) return showToast(t('အမည် ထည့်ပါ'));
    try {
      await api('/customers', { method: 'POST', body: JSON.stringify(form) });
      setAddOpen(false);
      setForm({ name: '', phone: '', note: '' });
      await reload();
      await fetchPage(0, false);
      showToast(t('အဖွဲ့ဝင် ထည့်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  const save = async () => {
    if (!edit) return;
    if (!(edit.name || '').trim()) return showToast(t('အမည် ထည့်ပါ'));
    try {
      await api(`/customers/${edit.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: edit.name.trim(),
          phone: edit.phone || '',
          points: edit.points,
          tier: edit.tier || 'normal',
          note: edit.note || ''
        })
      });
      setEdit(null);
      await reload();
      await fetchPage(0, false);
      showToast(t('သိမ်းပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

  const initialOf = (name) => (name || '?').trim().slice(0, 1);

  /* The server refuses a member with bills or outstanding credit; the paged list carries the same
     two counts so the button explains itself instead of failing after a click. */
  const delBlocked = del && (Number(del.bill_count) > 0 || Number(del.open_credits) > 0);
  const remove = async () => {
    if (!del || delBlocked) return;
    setDelBusy(true);
    try {
      await api(`/customers/${del.id}`, { method: 'DELETE' });
      setDel(null);
      await reload();
      await fetchPage(0, false);
      showToast(t('ဖျက်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); setDel(null); }
    finally { setDelBusy(false); }
  };

  return (
    <div className="stack members-page">
      <div className="page-head inline">
        <div>
          <h2>{t('ဖောက်သည်များ')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        searchPlaceholder={t('အမည် / ဖုန်း ရှာရန်…')}
        filterGroups={[{
          key: 'tier',
          icon: 'star',
          label: t('အဆင့်'),
          sheetTitle: t('အဖွဲ့ဝင် အဆင့် ရွေးရန်'),
          allLabel: t('အဆင့် အားလုံး'),
          allValue: 'all',
          value: tier,
          onChange: setTier,
          totalCount: customers.length,
          options: TIER_ORDER.map((k) => ({
            value: k,
            label: t(TIER_KEY[k]),
            count: customers.filter((c) => (c.tier || 'normal') === k).length,
          })),
        }]}
        secondaryTools={[{
          key: 'credits',
          icon: 'receipt',
          label: t('အကြွေး'),
          tone: creditTotal > 0 ? 'warn' : null,
          onClick: () => go('credits'),
        }]}
        primaryAction={
          <button type="button" className="btn btn-add" data-action="add-member" onClick={() => setAddOpen(true)}>
            <Icon name="plus" size={16} /> <span className="lbl">{t('အဖွဲ့ဝင် အသစ်')}</span>
          </button>
        }
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('ဖောက်သည် အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stat-grid compact">
        <div className="stat-card indigo">
          <span><Icon name="users" size={14} /> {t('အဖွဲ့ဝင်')}</span>
          <strong>{customers.length}</strong>
        </div>
        <div className="stat-card amber">
          <span><Icon name="spark" size={14} /> {t('စုစုပေါင်း အမှတ်')}</span>
          <strong>{totalPoints.toLocaleString()}</strong>
        </div>
        <div className="stat-card rose">
          <span><Icon name="receipt" size={14} /> {t('ကျန်ငွေ အကြွေး')}</span>
          <strong>{money(creditTotal)}</strong>
        </div>
      </div>
      </SummarySection>

      {list.length === 0 ? (
        <div className="empty member-empty">
          <span className="member-empty-icon"><Icon name="users" size={22} /></span>
          <strong>{t('အဖွဲ့ဝင် မတွေ့ပါ')}</strong>
          <p className="muted small">
            {q || tier !== 'all'
              ? t('ရှာဖွေမှုနှင့် ကိုက်ညီသော အဖွဲ့ဝင် မတွေ့ပါ')
              : t('အဖွဲ့ဝင် အသစ် ထည့်သွင်းပါ')}
          </p>
          <button className="btn sm" onClick={() => setAddOpen(true)}>
            <Icon name="plus" size={14} /> {t('အဖွဲ့ဝင် အသစ်')}
          </button>
        </div>
      ) : (
        <div className="member-grid">
          {list.map(c => {
            const tierKey = c.tier || 'normal';
            return (
              <button className={`member-card tier-${tierKey}`} key={c.id} onClick={() => setEdit({ ...c })}>
                <span className="member-avatar">{initialOf(c.name)}</span>
                <span className="member-main">
                  <strong className="member-name" title={c.name}>{c.name}</strong>
                  <span className="member-meta">
                    <span className={`tier-chip ${tierKey}`}>{t(TIER_KEY[tierKey] || 'ပုံမှန်')}</span>
                    <Icon name="phone" size={12} />
                    <span className="member-ellipsis">{c.phone || t('ဖုန်းနံပါတ် မရှိ')}</span>
                  </span>
                </span>
                <span className="member-points">
                  <span className="member-points-value">
                    <Icon name="spark" size={13} />
                    <strong>{Number(c.points || 0).toLocaleString()}</strong>
                  </span>
                  <small>{t('အမှတ်')}</small>
                </span>
              </button>
            );
          })}
        </div>
      )}
      <LoadMoreBar shown={list.length} total={total} loading={moreBusy} onLoadMore={loadMore} />

      {addOpen && (
        <Modal title={t('အဖွဲ့ဝင် အသစ်')} onClose={() => setAddOpen(false)} footer={<>
          <button className="btn ghost" onClick={() => setAddOpen(false)}>{t('မလုပ်တော့')}</button>
          <button className="btn" onClick={add} disabled={!form.name.trim()}>{t('သိမ်းမည်')}</button>
        </>}>
          <Field label={t('အမည်')}>
            <input autoFocus value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') add(); }} />
          </Field>
          <Field label={t('ဖုန်း')}>
            <input type="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label={t('မှတ်ချက်')}>
            <input value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} />
          </Field>
        </Modal>
      )}

      {edit && (
        <Modal title={t('အဖွဲ့ဝင် အချက်အလက်')} onClose={() => setEdit(null)} footer={<>
          <button className="btn ghost" onClick={() => setEdit(null)}>{t('ပိတ်')}</button>
          <button className="btn danger" onClick={() => { setDel({ ...edit }); setEdit(null); }}>{t('ဖျက်')}</button>
          <button className="btn" onClick={save}>{t('သိမ်းမည်')}</button>
        </>}>
          <div className={`member-hero tier-${edit.tier || 'normal'}`}>
            <span className="avatar big">{initialOf(edit.name)}</span>
            <div className="member-hero-main">
              <strong className="member-ellipsis">{edit.name}</strong>
              <span className={`tier-chip ${edit.tier || 'normal'}`}>{t(TIER_KEY[edit.tier] || 'ပုံမှန်')}</span>
            </div>
            <div className="member-hero-points">
              <strong>{Number(edit.points || 0).toLocaleString()}</strong>
              <small>{t('အမှတ်')}</small>
            </div>
          </div>
          <div className="form-grid">
            <Field label={t('အမည်')}>
              <input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label={t('ဖုန်း')}>
              <input type="tel" value={edit.phone || ''} onChange={e => setEdit({ ...edit, phone: e.target.value })} />
            </Field>
            <Field label={t('အမှတ်')}>
              <input type="number" value={edit.points} onChange={e => setEdit({ ...edit, points: e.target.value })} />
            </Field>
            <Field label={t('အဆင့်')}>
              <select value={edit.tier || 'normal'} onChange={e => setEdit({ ...edit, tier: e.target.value })}>
                <option value="normal">{t('ပုံမှန်')}</option>
                <option value="silver">{t('ငွေရောင်')}</option>
                <option value="gold">{t('ရွှေရောင်')}</option>
              </select>
            </Field>
          </div>
          <Field label={t('မှတ်ချက်')}>
            <input value={edit.note || ''} onChange={e => setEdit({ ...edit, note: e.target.value })} />
          </Field>
          <p className="member-hint"><Icon name="spark" size={13} /> {t('1,000 ကျပ် = အမှတ် 1')}</p>
        </Modal>
      )}

      {del && (
        <Modal title={t('အဖွဲ့ဝင် ဖျက်ရန်')} onClose={() => setDel(null)} footer={<>
          <button type="button" className="btn ghost" onClick={() => setDel(null)}>{t('မလုပ်တော့')}</button>
          <button type="button" className="btn danger" disabled={delBlocked || delBusy} onClick={remove}>{t('ဖျက်')}</button>
        </>}>
          <p><strong>{del.name}</strong>{del.phone ? ` · ${del.phone}` : ''}</p>
          {Number(del.bill_count) > 0 ? (
            <p className="ps-warn">{t('ဒီအဖွဲ့ဝင်မှာ ဘီလ် ရှိနေသေး၍ ဖျက်လို့ မရပါ။')}</p>
          ) : Number(del.open_credits) > 0 ? (
            <p className="ps-warn">{t('ဒီအဖွဲ့ဝင်မှာ အကြွေး ကျန်နေသေး၍ ဖျက်လို့ မရပါ။')}</p>
          ) : (
            <p className="muted small">{t('ဖျက်မှာ သေချာပါသလား?')}</p>
          )}
        </Modal>
      )}
    </div>
  );
}
