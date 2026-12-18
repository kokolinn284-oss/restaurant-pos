import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty, ConfirmDialog } from '../components/ui.jsx';
import { DataTableToolbar, Pagination } from '../components/DataTableToolbar.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';

export default function MenuCategories({ showToast, go, reload }) {
  const { t } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('menu-categories');
  const [cats, setCats] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [catModal, setCatModal] = useState(false);
  const [catEdit, setCatEdit] = useState(null);
  const [catForm, setCatForm] = useState({ name: '', sort: 0 });
  const [pendingDelete, setPendingDelete] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      setCats(await api('/categories'));
    } catch (e) {
      showToast(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);
  useEffect(() => { setPage(1); }, [q, pageSize]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return [...cats]
      .filter((c) => (needle ? (c.name || '').toLowerCase().includes(needle) : true))
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));
  }, [cats, q]);

  const paged = useMemo(() => {
    if (pageSize === 'all') return filtered;
    const start = (page - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, page, pageSize]);

  const totalDishes = useMemo(
    () => cats.reduce((s, c) => s + Number(c.dish_count || 0), 0),
    [cats]
  );

  const openAdd = () => {
    setCatEdit(null);
    setCatForm({ name: '', sort: (cats.length + 1) * 10 });
    setCatModal(true);
  };

  const saveCat = async () => {
    if (!catForm.name.trim()) return showToast(t('အမျိုးအစား အမည် ထည့်ပါ'));
    try {
      const payload = {
        name: catForm.name.trim(),
        sort: Number(catForm.sort) || 0,
      };
      if (catEdit) {
        await api(`/categories/${catEdit.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        showToast(t('အမျိုးအစား ပြင်ဆင်ပြီးပါပြီ'));
      } else {
        await api('/categories', { method: 'POST', body: JSON.stringify(payload) });
        showToast(t('အမျိုးအစား အသစ် ထည့်ပြီးပါပြီ'));
      }
      setCatModal(false);
      setCatEdit(null);
      setCatForm({ name: '', sort: 0 });
      await load();
      await reload();
    } catch (e) {
      showToast(e.message);
    }
  };

  const moveCat = async (cat, direction) => {
    const list = [...cats].sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const idx = list.findIndex((c) => c.id === cat.id);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const other = list[targetIdx];
    try {
      const curSort = cat.sort ?? idx * 10;
      const otherSort = other.sort ?? targetIdx * 10;
      await api(`/categories/${cat.id}`, { method: 'PATCH', body: JSON.stringify({ sort: otherSort }) });
      await api(`/categories/${other.id}`, { method: 'PATCH', body: JSON.stringify({ sort: curSort }) });
      await load();
      await reload();
      showToast(t('အစီအစဉ် ပြောင်းလဲပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  const delCat = async (c) => {
    setPendingDelete(null);
    const dishCount = Number(c.dish_count || 0);
    if (dishCount > 0) {
      return showToast(`${t('ဒီအမျိုးအစားတွင် ဟင်း')} ${dishCount} ${t('မျိုး ရှိနေသောကြောင့် ဖျက်၍မရပါ')}`);
    }
    try {
      await api(`/categories/${c.id}`, { method: 'DELETE' });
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
          <h2>{t('ဟင်းပွဲ အမျိုးအစားများ')}</h2>
        </div>
      </div>

      <DataTableToolbar
        search={q}
        setSearch={setQ}
        searchPlaceholder={t('အမျိုးအစား ရှာဖွေပါ...')}
        secondaryTools={[{ key: 'dishes', icon: 'bowl', label: t('ဟင်းများ'), onClick: () => go('menu') }]}
        primaryAction={
          <button type="button" className="btn btn-add" data-action="add-category" onClick={openAdd}>
            <Icon name="plus" size={16} /> <span className="lbl">{t('အမျိုးအစား အသစ်')}</span>
          </button>
        }
        summary={{ open: sumOpen, onToggle: toggleSum, label: t('ဟင်းပွဲ အမျိုးအစား အနှစ်ချုပ်') }}
      />

      <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
      <div className="stats-grid">
        <div className="stat-card">
          <span className="stat-label"><Icon name="tag" size={14} /> {t('စုစုပေါင်း အမျိုးအစား')}</span>
          <strong className="stat-val">{cats.length}</strong>
        </div>
        <div className="stat-card indigo">
          <span className="stat-label"><Icon name="bowl" size={14} /> {t('စုစုပေါင်း ဟင်းပွဲ အရေအတွက်')}</span>
          <strong className="stat-val">{totalDishes}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label"><Icon name="chart" size={14} /> {t('ပျမ်းမျှ ဟင်းပွဲ ပါဝင်မှု')}</span>
          <strong className="stat-val">
            {cats.length ? (totalDishes / cats.length).toFixed(1) : 0} {t('မျိုး')}
          </strong>
        </div>
      </div>
      </SummarySection>

      {loading ? (
        <div className="empty">{t('ဖတ်နေသည်…')}</div>
      ) : filtered.length === 0 ? (
        <Empty text={t('အမျိုးအစား မရှိသေးပါ')} />
      ) : (
        <>
          <div className="cat-manage-grid">
            {paged.map((c, idx, arr) => (
              <div className="cat-manage-card" key={c.id}>
                <div className="cat-card-header">
                  <div className="cat-badge-icon">
                    <Icon name="tag" size={18} />
                  </div>
                  <div className="cat-card-info">
                    <h4 className="cat-card-name" title={c.name}>{c.name}</h4>
                    <span className="cat-sort-label muted small">
                      {t('အစီအစဉ်')} #{c.sort || idx + 1}
                    </span>
                  </div>
                  <div className="cat-card-actions">
                    <button
                      type="button"
                      className="icon-btn small"
                      disabled={idx === 0}
                      onClick={() => moveCat(c, 'up')}
                      title={t('အထက်သို့ ရွှေ့မည်')}
                    >
                      <Icon name="arrow" size={14} className="icon-up" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn small"
                      disabled={idx === arr.length - 1}
                      onClick={() => moveCat(c, 'down')}
                      title={t('အောက်သို့ ရွှေ့မည်')}
                    >
                      <Icon name="arrow" size={14} className="icon-down" />
                    </button>
                  </div>
                </div>

                <div className="cat-card-stats">
                  <div className="cat-stat-item">
                    <span className="stat-sub">{t('ဟင်းပွဲ အရေအတွက်')}</span>
                    <strong>{c.dish_count || 0} {t('မျိုး')}</strong>
                  </div>
                  <div className="cat-stat-item">
                    <span className="stat-sub">{t('ရောင်းချနေသည်')}</span>
                    <span className="badge ok mini">
                      {c.active_count || 0} {t('မျိုး')}
                    </span>
                  </div>
                </div>

                <div className="cat-card-footer">
                  <button
                    type="button"
                    className="link-btn small"
                    onClick={() => go('menu')}
                    title={t('ဒီအမျိုးအစားထဲရှိ ဟင်းပွဲများကို ကြည့်ရှုမည်')}
                  >
                    <Icon name="search" size={13} /> {t('ဟင်းများ ကြည့်ရန်')}
                  </button>
                  <div className="row gap ml-auto">
                    <button
                      type="button"
                      className="btn ghost sm icon-text act-edit"
                      onClick={() => {
                        setCatEdit(c);
                        setCatForm({ name: c.name, sort: c.sort || 0 });
                        setCatModal(true);
                      }}
                    >
                      <Icon name="edit" size={13} />
                      <span>{t('ပြင်')}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn small act-delete"
                      onClick={() => setPendingDelete(c)}
                      title={Number(c.dish_count || 0) > 0 ? t('ဒီအမျိုးအစားတွင် ဟင်းများ ရှိနေပါသည်') : t('ဖျက်')}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <Pagination
            currentPage={page}
            pageSize={pageSize}
            totalItems={filtered.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </>
      )}

      {catModal && (
        <Modal
          title={catEdit ? t('အမျိုးအစား ပြင်ဆင်') : t('အမျိုးအစား အသစ်')}
          onClose={() => {
            setCatModal(false);
            setCatEdit(null);
          }}
          footer={<>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setCatModal(false);
                setCatEdit(null);
              }}
            >
              {t('မလုပ်တော့')}
            </button>
            <button type="button" className="btn" onClick={saveCat}>
              {t('သိမ်းမည်')}
            </button>
          </>}
        >
          <Field label={t('အမည်')}>
            <input
              value={catForm.name}
              onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
              placeholder={t('ဥပမာ — ကြော်ချက်၊ အကင်၊ အအေး')}
            />
          </Field>
          <Field
            label={t('ပြသမည့် အစီအစဉ် (Sort Priority)')}
            hint={t('ဂဏန်းငယ်ပါက ရှေ့ဆုံးတွင် ဦးစားပေး ပြသမည် (ဥပမာ- 1, 2, 3)')}
          >
            <input
              type="number"
              value={catForm.sort}
              onChange={(e) => setCatForm({ ...catForm, sort: e.target.value })}
              placeholder="10"
            />
          </Field>
        </Modal>
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={t('အမျိုးအစား ဖျက်မည်')}
          message={t('ဖျက်မှာ သေချာပါသလား?')}
          detail={<strong>{pendingDelete.name}</strong>}
          confirmLabel={t('ဖျက်')}
          onConfirm={() => delCat(pendingDelete)}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}
