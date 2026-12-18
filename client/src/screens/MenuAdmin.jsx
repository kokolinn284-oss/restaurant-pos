import React, { useEffect, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty, AddableSelect, stationLabel, ConfirmDialog } from '../components/ui.jsx';
import { DataTableToolbar, Pagination } from '../components/DataTableToolbar.jsx';
import CardActionMenu from '../components/CardMenu.jsx';
import { SummarySection, useSummaryToggle } from '../components/datapos.jsx';
import { ImagePickerModal } from '../components/FoodPresetPicker.jsx';
import { getFoodImage } from '../foodPresets.js';
import { downloadCsv } from '../csv.js';

const emptyItem = {
  name: '',
  price: '',
  cost: '',
  unit: 'ပွဲ',
  category_id: null,
  available: 1,
  is_alcohol: 0,
  station: 'kitchen',
  image: '',
  code: '',
};

const compactMoney = (n) => Number(n || 0).toLocaleString('en-US');

export default function MenuAdmin({ data, reload, showToast }) {
  const { t, isEn, isMy } = useI18n();
  const [sumOpen, toggleSum, setSumOpen] = useSummaryToggle('menu');
  const [pendingDelete, setPendingDelete] = useState(null);
  const [catId, setCatId] = useState('all');

  const stations = data.stations?.length
    ? data.stations
    : [
        { value: 'kitchen', label: t('မီးဖိုချောင်'), label_en: 'Kitchen' },
        { value: 'bar', label: t('ဘား'), label_en: 'Bar' },
      ];
  const stationName = (value) => stationLabel(stations, value, !isMy);

  // Toolbar & Data Management States
  const [search, setSearch] = useState('');
  const [advancedFilters, setAdvancedFilters] = useState({});
  const [sortField, setSortField] = useState('sort');
  const [sortOrder, setSortOrder] = useState('asc');
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'table' | 'compact'
  const [selectedIds, setSelectedIds] = useState([]);
  const [menuOpenId, setMenuOpenId] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Modals
  const [edit, setEdit] = useState(null);
  const [imagePickerOpen, setImagePickerOpen] = useState(false);
  const [bulkCatModal, setBulkCatModal] = useState(false);
  const [targetCatId, setTargetCatId] = useState('');
  const [recipeFor, setRecipeFor] = useState(null);
  const [recipeLines, setRecipeLines] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [recipeBusy, setRecipeBusy] = useState(false);

  // Reset page when search or filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [search, catId, advancedFilters, sortField, sortOrder, pageSize]);

  // Load recipe inventory dependencies
  useEffect(() => {
    if (!recipeFor) return;
    let alive = true;
    Promise.all([api(`/recipes/${recipeFor.id}`), api('/inventory')])
      .then(([lines, inv]) => {
        if (!alive) return;
        setRecipeLines(lines.map((l) => ({ inventory_item_id: l.inventory_item_id, qty: l.qty })));
        setInventory(inv.items || []);
      })
      .catch((e) => showToast(e.message));
    return () => {
      alive = false;
    };
  }, [recipeFor]);

  // Filter & Search Logic
  const filteredItems = data.items.filter((i) => {
    // Quick Category Chip
    if (catId !== 'all' && i.category_id !== catId) return false;

    // Advanced Category
    if (
      advancedFilters.categoryId &&
      advancedFilters.categoryId !== 'all' &&
      i.category_id !== Number(advancedFilters.categoryId)
    ) {
      return false;
    }

    // Search query
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const matchName = (i.name || '').toLowerCase().includes(q);
      const matchCode = (i.code || '').toLowerCase().includes(q);
      const catName = (data.categories.find((c) => c.id === i.category_id)?.name || '').toLowerCase();
      if (!matchName && !matchCode && !catName.includes(q)) return false;
    }

    // Station
    if (
      advancedFilters.station &&
      advancedFilters.station !== 'all' &&
      (i.station || 'kitchen') !== advancedFilters.station
    ) {
      return false;
    }

    // Status
    if (advancedFilters.status && advancedFilters.status !== 'all') {
      if (advancedFilters.status === 'available' && !i.available) return false;
      if (advancedFilters.status === 'unavailable' && i.available) return false;
    }

    // Price range
    if (advancedFilters.minPrice && i.price < Number(advancedFilters.minPrice)) return false;
    if (advancedFilters.maxPrice && i.price > Number(advancedFilters.maxPrice)) return false;

    // Has image
    if (advancedFilters.hasImage === 'yes' && !i.image) return false;
    if (advancedFilters.hasImage === 'no' && i.image) return false;

    return true;
  });

  // Sorting
  const sortedItems = [...filteredItems].sort((a, b) => {
    let valA = a[sortField];
    let valB = b[sortField];
    if (sortField === 'category') {
      valA = data.categories.find((c) => c.id === a.category_id)?.name || '';
      valB = data.categories.find((c) => c.id === b.category_id)?.name || '';
    } else if (sortField === 'sort') {
      valA = a.sort || 0;
      valB = b.sort || 0;
    }
    if (typeof valA === 'string') {
      return sortOrder === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
    }
    return sortOrder === 'asc' ? (Number(valA) || 0) - (Number(valB) || 0) : (Number(valB) || 0) - (Number(valA) || 0);
  });

  // Pagination slicing
  const paginatedItems =
    pageSize === 'all'
      ? sortedItems
      : sortedItems.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Selection handlers
  const toggleSelect = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSelectAll = () => {
    setSelectedIds(filteredItems.map((i) => i.id));
  };

  const handleDeselectAll = () => {
    setSelectedIds([]);
  };

  const allSelected =
    filteredItems.length > 0 && selectedIds.length === filteredItems.length;

  // Active filter count
  const activeFilterCount = Object.keys(advancedFilters).filter(
    (k) => advancedFilters[k] && advancedFilters[k] !== 'all' && advancedFilters[k] !== ''
  ).length + (search ? 1 : 0);

  // Actions
  const saveItem = async () => {
    try {
      const cleanName = String(edit.name || '').trim();
      const priceNum = Number(edit.price);
      if (!cleanName || edit.price === '' || edit.price == null || !Number.isFinite(priceNum) || priceNum < 0) {
        return showToast(t('အမည်နှင့် စျေးနှုန်း ထည့်ပါ'));
      }
      const payload = {
        category_id: Number(edit.categoryId || edit.category_id || data.categories[0]?.id),
        name: cleanName,
        price: priceNum,
        cost: Number(edit.cost) || 0,
        unit: edit.unit || '',
        available: edit.available ? 1 : 0,
        sort: Number(edit.sort) || 0,
        is_alcohol: edit.is_alcohol ? 1 : 0,
        station: edit.station || 'kitchen',
        image: edit.image || '',
        code: edit.code || '',
      };
      if (edit.id) await api(`/items/${edit.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      else await api('/items', { method: 'POST', body: JSON.stringify(payload) });
      setEdit(null);
      await reload();
      showToast(t('သိမ်းပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  const removeItem = async (it) => {
    setPendingDelete(null);
    try {
      await api(`/items/${it.id}`, { method: 'DELETE' });
      await reload();
      showToast(t('ဖျက်ပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  const toggle = async (it) => {
    try {
      await api(`/items/${it.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ available: it.available ? 0 : 1 }),
      });
      await reload();
    } catch (e) {
      showToast(e.message);
    }
  };

  // Bulk Handlers
  const handleBulkDelete = async () => {
    setPendingDelete(null);
    try {
      await api('/items/bulk-delete', { method: 'POST', body: JSON.stringify({ ids: selectedIds }) });
      setSelectedIds([]);
      await reload();
      showToast(t('ဖျက်ပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  const handleBulkStatus = async (available) => {
    try {
      await api('/items/bulk-status', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds, available: available ? 1 : 0 }),
      });
      setSelectedIds([]);
      await reload();
      showToast(t('အခြေအနေ ပြောင်းပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  const handleBulkCategorySave = async () => {
    if (!targetCatId) return;
    try {
      await api('/items/bulk-category', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds, category_id: Number(targetCatId) }),
      });
      setSelectedIds([]);
      setBulkCatModal(false);
      await reload();
      showToast(t('အမျိုးအစား ပြောင်းလဲပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  // Excel Export
  const handleExportExcel = (itemsToExport = filteredItems) => {
    const list = selectedIds.length > 0
      ? data.items.filter((i) => selectedIds.includes(i.id))
      : itemsToExport;

    const headers = [
      'ကုဒ်',
      'အမည်',
      'အမျိုးအစား',
      'ရောင်းဈေး',
      'ကုန်ကျစရိတ်',
      'ယူနစ်',
      'ဌာန',
      'အခြေအနေ',
      'အရက်',
      'ပုံ URL',
    ];

    const rows = list.map((it) => [
      it.code || '',
      it.name,
      data.categories.find((c) => c.id === it.category_id)?.name || '',
      it.price,
      it.cost || 0,
      it.unit || 'ပွဲ',
      stationName(it.station),
      it.available ? 'ရောင်းချနေသည်' : 'ပိတ်ထားသည်',
      it.is_alcohol ? '18+' : 'ပုံမှန်',
      it.image || '',
    ]);

    const dateStr = new Date().toISOString().slice(0, 10);
    downloadCsv(`menu_items_${dateStr}.csv`, headers, rows);
    showToast(t('Excel သို့ ထုတ်ယူပြီးပါပြီ'));
  };

  // Excel Import
  const handleImportExcel = async (importedItems) => {
    try {
      const res = await api('/items/bulk-import', {
        method: 'POST',
        body: JSON.stringify({ items: importedItems }),
      });
      await reload();
      showToast(
        `${t('ဟင်းပွဲများ တင်သွင်းပြီးပါပြီ')} — ${res.total || importedItems.length} ${t('ခု')}`
      );
    } catch (err) {
      showToast(err.message);
    }
  };

  const sampleMenuTemplate = {
    filename: 'sample_menu_template.csv',
    headers: [
      'အမည် (Name)',
      'အမျိုးအစား (Category)',
      'ရောင်းဈေး (Price)',
      'ကုန်ကျစရိတ် (Cost)',
      'ယူနစ် (Unit)',
      'ကုဒ် (Code)',
      'ဌာန (Station)',
    ],
    sampleRows: [
      ['ကြက်သားထမင်းကြော်', 'ထမင်း', '3500', '1800', 'ပွဲ', 'M01', 'kitchen'],
      ['မုန့်ဟင်းခါး', 'မုန့်/ခေါက်ဆွဲ', '2500', '1200', 'ပွဲ', 'M02', 'kitchen'],
      ['မြန်မာဘီယာ (ဘူး)', 'ဘီယာ/အရက်', '4000', '2500', 'ဘူး', 'B01', 'bar'],
    ],
  };

  // Recipes
  const addRecipeLine = () => setRecipeLines((lines) => [...lines, { inventory_item_id: '', qty: 1 }]);
  const setLine = (i, patch) =>
    setRecipeLines((lines) => lines.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  const removeLine = (i) => setRecipeLines((lines) => lines.filter((_, idx) => idx !== i));

  const saveRecipe = async () => {
    setRecipeBusy(true);
    try {
      const lines = recipeLines
        .filter((l) => l.inventory_item_id && Number(l.qty) > 0)
        .map((l) => ({ inventory_item_id: Number(l.inventory_item_id), qty: Number(l.qty) }));
      await api(`/recipes/${recipeFor.id}`, { method: 'PUT', body: JSON.stringify({ lines }) });
      setRecipeFor(null);
      await reload();
      showToast(t('သိမ်းပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
    setRecipeBusy(false);
  };

  const sortOptions = [
    { value: 'sort', label: t('ပုံမှန် အစီအစဉ်') },
    { value: 'name', label: t('အမည် (A–Z)') },
    { value: 'price', label: t('ရောင်းဈေး') },
    { value: 'cost', label: t('ကုန်ကျစရိတ်') },
    { value: 'category', label: t('အမျိုးအစား') },
    { value: 'available', label: t('အခြေအနေ') },
  ];

  const bulkActions = [
    {
      label: t('ရောင်းချမှု ဖွင့်မည်'),
      icon: 'check',
      variant: 'ghost',
      onClick: () => handleBulkStatus(true),
    },
    {
      label: t('ရောင်းချမှု ပိတ်မည်'),
      icon: 'close',
      variant: 'ghost',
      onClick: () => handleBulkStatus(false),
    },
    {
      label: t('အမျိုးအစား ပြောင်းမည်'),
      icon: 'tag',
      variant: 'ghost',
      onClick: () => {
        setTargetCatId(data.categories[0]?.id || '');
        setBulkCatModal(true);
      },
    },
    {
      label: t('Export လုပ်မည်'),
      icon: 'download',
      variant: 'ghost',
      onClick: () => handleExportExcel(),
    },
    {
      label: t('ဖျက်မည်'),
      icon: 'trash',
      variant: 'danger',
      onClick: () => setPendingDelete({ kind: 'bulk' }),
    },
  ];

  const offSaleCount = data.items.filter((i) => !i.available).length;
  const alcoholCount = data.items.filter((i) => i.is_alcohol).length;
  const perCategory = data.categories.length
    ? Math.round(data.items.length / data.categories.length)
    : 0;

  return (
    <div className="stack">
          {/* Advanced Enhanced Toolbar with Dropdown Category Filter */}
          <DataTableToolbar
            search={search}
            setSearch={setSearch}
            categoryFilter={{
              value: catId,
              onChange: setCatId,
              options: data.categories,
              counts: (cId) =>
                cId === 'all'
                  ? data.items.length
                  : data.items.filter((i) => i.category_id === cId).length,
            }}
            advancedFilters={advancedFilters}
            setAdvancedFilters={setAdvancedFilters}
            filterOptions={{
              status: [
                { value: 'available', label: t('ရောင်းချနေသည်') },
                { value: 'unavailable', label: t('ပိတ်ထားသည်') },
              ],
              station: stations.map((st) => ({
                value: st.value,
                label: stationLabel(stations, st.value, !isMy),
              })),
              hasImage: true,
            }}
            sortField={sortField}
            setSortField={setSortField}
            sortOrder={sortOrder}
            setSortOrder={setSortOrder}
            sortOptions={sortOptions}
            viewMode={viewMode}
            setViewMode={setViewMode}
            selectedCount={selectedIds.length}
            totalCount={data.items.length}
            filteredCount={filteredItems.length}
            onSelectAll={handleSelectAll}
            onDeselectAll={handleDeselectAll}
            allSelected={allSelected}
            bulkActions={bulkActions}
            onExportExcel={() => handleExportExcel()}
            onImportExcel={handleImportExcel}
            sampleTemplate={sampleMenuTemplate}
            activeFilterCount={activeFilterCount}
            summary={{ open: sumOpen, onToggle: toggleSum, label: t('မီနူး အနှစ်ချုပ်') }}
            primaryAction={
              <button
                type="button"
                className="btn btn-add"
                data-action="add-dish"
                onClick={() =>
                  setEdit({
                    ...emptyItem,
                    categoryId: catId === 'all' ? data.categories[0]?.id : catId,
                  })
                }
              >
                <Icon name="plus" size={16} /> <span className="hide-mobile">{t('ဟင်း အသစ်')}</span>
              </button>
            }
          />

          <SummarySection bare open={sumOpen} onOpenChange={setSumOpen}>
          <div className="stat-grid compact">
            <div className="stat-card">
              <span>{t('ဟင်း စုစုပေါင်း')}</span>
              <strong>{data.items.length}</strong>
              <small className="muted">{filteredItems.length} / {data.items.length}</small>
            </div>
            <div className="stat-card amber">
              <span>{t('ပိတ်ထားသည်')}</span>
              <strong>{offSaleCount}</strong>
              <small className="muted">{data.items.length - offSaleCount} {t('ရောင်းချနေသည်')}</small>
            </div>
            <div className="stat-card indigo">
              <span>{t('အမျိုးအစား')}</span>
              <strong>{data.categories.length}</strong>
              <small className="muted">≈ {perCategory} {t('ဟင်း')}</small>
            </div>
            <div className="stat-card rose">
              <span>{t('အရက် ၁၈+')}</span>
              <strong>{alcoholCount}</strong>
              <small className="muted">{data.items.length - alcoholCount} {t('ပုံမှန်')}</small>
            </div>
          </div>
          </SummarySection>

          {/* Empty State */}
          {sortedItems.length === 0 ? (
            <Empty text={t('ဟင်း မတွေ့ပါ')} />
          ) : (
            <>
              {/* VIEW MODE 1: GRID VIEW (Redesigned for maximum clarity & convenience) */}
              {viewMode === 'grid' && (
                <div className="dish-card-grid view-switch-panel">
                  {paginatedItems.map((it) => {
                    const isSelected = selectedIds.includes(it.id);
                    const cat = data.categories.find((c) => c.id === it.category_id);
                    const imgUrl = getFoodImage(it, cat?.name);
                    const profit = it.cost > 0 ? (it.price - it.cost) : 0;
                    const marginPct = (it.cost > 0 && it.price > 0) ? Math.round((profit / it.price) * 100) : 0;

                    return (
                      <div
                        key={it.id}
                        className={`dish-card ${isSelected ? 'selected' : ''} ${!it.available ? 'off' : ''} ${menuOpenId === it.id ? 'menu-open' : ''}`}
                      >
                        {/* Top Media Header */}
                        <div
                          className="dish-card-media"
                          onClick={() => setEdit({ ...it, categoryId: it.category_id })}
                          title={`${it.name} — ${t('ပြင်ဆင်ရန် နှိပ်ပါ')}`}
                        >
                          <img
                            src={imgUrl}
                            alt={it.name}
                            className="dish-img"
                            loading="lazy"
                          />
                          <div className="dish-media-overlay" />

                          {/* Top-left: Selection Checkbox */}
                          <label className="dish-checkbox" onClick={(e) => e.stopPropagation()} title={t('ရွေးချယ်ရန်')}>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelect(it.id)}
                            />
                          </label>

                          {/* Top-right Badge (18+ only — details live in the meta line) */}
                          <div className="dish-media-badges">
                            {it.is_alcohol ? <span className="alc-badge">18+</span> : null}
                          </div>

                          {/* Bottom-right Status Toggle */}
                          <button
                            type="button"
                            className={`dish-status-badge ${it.available ? 'ok' : 'bad'}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggle(it);
                            }}
                            title={it.available ? t('ရောင်းချမှု ပိတ်မည်') : t('ရောင်းချမှု ဖွင့်မည်')}
                          >
                            <span className={`status-dot ${it.available ? 'on' : 'off'}`} />
                            {it.available ? t('ရောင်းချနေသည်') : t('ပိတ်ထားသည်')}
                          </button>
                        </div>

                        {/* ညာဘက်အပေါ်ထောင့် မီနူးခလုပ် — နှိပ်မှ လုပ်ဆောင်ချက်များ ပေါ်မည် */}
                        <div className="dish-card-menu">
                          <CardActionMenu
                            open={menuOpenId === it.id}
                            onOpenChange={(v) => setMenuOpenId(v ? it.id : null)}
                            label={t('လုပ်ဆောင်ချက်များ')}
                            actions={[
                              {
                                key: 'recipe',
                                icon: 'box',
                                label: t('ပါဝင်ပစ္စည်း'),
                                onClick: () => setRecipeFor(it),
                              },
                              {
                                key: 'edit',
                                icon: 'edit',
                                label: t('ပြင်'),
                                onClick: () => setEdit({ ...it, categoryId: it.category_id }),
                              },
                              {
                                key: 'delete',
                                icon: 'trash',
                                label: t('ဖျက်'),
                                danger: true,
                                onClick: () => setPendingDelete({ kind: 'item', item: it }),
                              },
                            ]}
                          />
                        </div>

                        {/* Card Body */}
                        <div className="dish-card-body">
                          {/* Title & Unit */}
                          <div className="dish-title-row">
                            <h4
                              className="dish-title"
                              title={it.name}
                              onClick={() => setEdit({ ...it, categoryId: it.category_id })}
                            >
                              {it.name}
                            </h4>
                            {it.unit && <span className="dish-unit-pill">/{it.unit}</span>}
                          </div>

                          {/* Category · Code · Station */}
                          <div className="dish-meta-row">
                            <span className="dish-cat-text" title={cat?.name || ''}>{cat?.name || '—'}</span>
                            {it.code ? (
                              <>
                                <span className="dish-meta-sep">·</span>
                                <span className="dish-meta-code">{it.code}</span>
                              </>
                            ) : null}
                            <span className="dish-meta-sep">·</span>
                            <span className="dish-meta-station">
                              {it.station === 'kitchen' ? t('မီးဖို') : stationName(it.station)}
                            </span>
                          </div>

                          {/* Price · Cost · Profit */}
                          <div className="dish-price-row">
                            <span className="dish-price" title={money(it.price)}>
                              {compactMoney(it.price)}<small>{isEn ? 'Ks' : 'ကျပ်'}</small>
                            </span>
                            <span className="dish-cost" title={it.cost > 0 ? money(it.cost) : ''}>
                              {t('ကုန်')} {it.cost > 0 ? compactMoney(it.cost) : '—'}
                            </span>
                            {profit > 0 && (
                              <span className="dish-profit" title={`${t('အသားတင် အမြတ်ငွေ')} ${money(profit)}`}>
                                +{compactMoney(profit)}<small> · {marginPct}%</small>
                              </span>
                            )}
                          </div>


                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* VIEW MODE 2: TABLE VIEW */}
              {viewMode === 'table' && (
                <div className="table-wrap view-switch-panel">
                  <table className="table">
                    <thead>
                      <tr>
                        <th className="col-xs">
                          <input
                            type="checkbox"
                            checked={allSelected}
                            onChange={allSelected ? handleDeselectAll : handleSelectAll}
                            aria-label={t('အားလုံး ရွေးမည်')}
                          />
                        </th>
                        <th className="col-thumb">{t('ပုံ')}</th>
                        <th>{t('အမည်')}</th>
                        <th>{t('ကုဒ်')}</th>
                        <th>{t('အမျိုးအစား')}</th>
                        <th>{t('ဈေးနှုန်း')}</th>
                        <th>{t('ကုန်ကျစရိတ်')}</th>
                        <th>{t('အခြေအနေ')}</th>
                        <th className="right">{t('လုပ်ဆောင်ချက်')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedItems.map((it) => {
                        const isSelected = selectedIds.includes(it.id);
                        const cat = data.categories.find((c) => c.id === it.category_id);
                        const imgUrl = getFoodImage(it, cat?.name);

                        return (
                          <tr key={it.id} className={isSelected ? 'selected-row' : ''}>
                            <td>
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelect(it.id)}
                              />
                            </td>
                            <td>
                              <div
                                className="table-thumb"
                                onClick={() => setEdit({ ...it, categoryId: it.category_id })}
                              >
                                <img src={imgUrl} alt="" className="thumb-img" />
                              </div>
                            </td>
                            <td>
                              <div className="row gap">
                                <strong>{it.name}</strong>
                                {it.is_alcohol && <span className="alc-flag">18+</span>}
                              </div>
                            </td>
                            <td className="muted">{it.code || '—'}</td>
                            <td className="muted">
                              {cat?.name} · {stationName(it.station)}
                            </td>
                            <td>
                              <strong>{money(it.price)}</strong>
                            </td>
                            <td className="muted">{money(it.cost)}</td>
                            <td>
                              <button
                                type="button"
                                className={`badge ${it.available ? 'ok' : 'bad'}`}
                                onClick={() => toggle(it)}
                              >
                                {it.available ? t('ရောင်းချနေသည်') : t('ပိတ်ထားသည်')}
                              </button>
                            </td>
                            <td className="right nowrap">
                              <button
                                type="button"
                                className="link-btn act-recipe"
                                onClick={() => setRecipeFor(it)}
                              >
                                <Icon name="box" size={13} /> {t('ပါဝင်ပစ္စည်း')}
                              </button>
                              <button
                                type="button"
                                className="link-btn act-edit"
                                onClick={() => setEdit({ ...it, categoryId: it.category_id })}
                              >
                                {t('ပြင်')}
                              </button>
                              <button
                                type="button"
                                className="link-btn act-delete"
                                onClick={() => setPendingDelete({ kind: 'item', item: it })}
                              >
                                {t('ဖျက်')}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pagination Bar */}
              <Pagination
                currentPage={currentPage}
                pageSize={pageSize}
                totalItems={filteredItems.length}
                onPageChange={(p) => setCurrentPage(p)}
                onPageSizeChange={(sz) => setPageSize(sz)}
              />
            </>
          )}

      {/* Edit / Add Dish Modal with Image Picker */}
      {edit && (
        <Modal
          wide
          title={edit.id ? t('ဟင်း ပြင်ဆင်') : t('ဟင်း အသစ်')}
          onClose={() => setEdit(null)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setEdit(null)}>
              {t('မလုပ်တော့')}
            </button>
            <button type="button" className="btn" onClick={saveItem}>
              {t('သိမ်းမည်')}
            </button>
          </>}
        >
          {/* Dish Image Section */}
          <div className="dish-image-uploader-card">
            <div className="dish-image-preview-box">
              <img
                src={
                  edit.image ||
                  getFoodImage(
                    edit,
                    data.categories.find((c) => c.id === (edit.categoryId || edit.category_id))?.name
                  )
                }
                alt=""
                className="dish-modal-img"
              />
            </div>
            <div className="dish-image-info">
              <strong>{t('ဟင်းပွဲ ဓာတ်ပုံ')}</strong>
              <p className="muted small">
                {edit.image
                  ? t('စိတ်ကြိုက်ဓာတ်ပုံ ရွေးချယ်ထားပါသည်')
                  : t('နမူနာ အစားအသောက်ပုံ အသုံးပြုနေပါသည်')}
              </p>
              <div className="row gap wrap">
                <button
                  type="button"
                  className="btn ghost sm icon-text"
                  onClick={() => setImagePickerOpen(true)}
                >
                  <Icon name="camera" size={14} /> {t('ဓာတ်ပုံ ရွေးချယ်မည်')}
                </button>
                {edit.image && (
                  <button
                    type="button"
                    className="btn ghost sm danger"
                    onClick={() => setEdit({ ...edit, image: '' })}
                  >
                    <Icon name="trash" size={14} /> {t('ပုံဖျက်')}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="form-grid mt-14">
            <Field label={t('အမည်')}>
              <input
                value={edit.name}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                placeholder={t('ဥပမာ — ကြက်သားထမင်းကြော်')}
              />
            </Field>

            <Field label={t('ကုဒ် / SKU')}>
              <input
                value={edit.code || ''}
                onChange={(e) => setEdit({ ...edit, code: e.target.value })}
                placeholder="M-01"
              />
            </Field>

            <Field label={t('အမျိုးအစား')}>
              <AddableSelect
                value={edit.categoryId || edit.category_id || data.categories[0]?.id || ''}
                onChange={(v) => setEdit({ ...edit, category_id: Number(v), categoryId: Number(v) })}
                onAdd={async (name) => {
                  const maxSort = data.categories.reduce((m, c) => Math.max(m, Number(c.sort) || 0), 0);
                  const created = await api('/categories', {
                    method: 'POST',
                    body: JSON.stringify({ name, sort: maxSort + 10 }),
                  });
                  await reload();
                  showToast(t('အမျိုးအစား အသစ် ထည့်ပြီးပါပြီ'));
                  return created.id;
                }}
                addLabel={t('အမျိုးအစား အသစ်')}
                namePlaceholder={t('အမျိုးအစားအမည်')}
              >
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </AddableSelect>
            </Field>

            <Field label={t('ရောင်းစျေး (ကျပ်)')}>
              <input
                type="number"
                value={edit.price}
                onChange={(e) => setEdit({ ...edit, price: e.target.value })}
                placeholder="3500"
              />
            </Field>

            <Field label={t('ကုန်ကျစရိတ် (ကျပ်)')}>
              <input
                type="number"
                value={edit.cost}
                onChange={(e) => setEdit({ ...edit, cost: e.target.value })}
                placeholder="1800"
              />
            </Field>

            <Field label={t('ယူနစ်')}>
              <AddableSelect
                value={edit.unit || ''}
                onChange={(v) => setEdit({ ...edit, unit: v })}
                onAdd={async (name) => {
                  const created = await api('/menu-units', {
                    method: 'POST',
                    body: JSON.stringify({ name }),
                  });
                  await reload();
                  showToast(t('ယူနစ် အသစ် ထည့်ပြီးပါပြီ'));
                  return created.value;
                }}
                addLabel={t('ယူနစ် အသစ်')}
                namePlaceholder={t('ယူနစ်အမည်')}
              >
                {(data.units?.length ? data.units : ['ပွဲ']).map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
                {edit.unit && !(data.units || []).includes(edit.unit) && (
                  <option value={edit.unit}>{edit.unit}</option>
                )}
              </AddableSelect>
            </Field>

            <Field label={t('ဌာန')} hint={t('ဌာနအလိုက် KDS တွင် သီးခြား ပြပါမည်')}>
              <AddableSelect
                value={edit.station || 'kitchen'}
                onChange={(v) => setEdit({ ...edit, station: v })}
                onAdd={async (name) => {
                  const created = await api('/stations', {
                    method: 'POST',
                    body: JSON.stringify({ name }),
                  });
                  await reload();
                  showToast(t('ဌာန အသစ် ထည့်ပြီးပါပြီ'));
                  return created.value;
                }}
                addLabel={t('ဌာန အသစ်')}
                namePlaceholder={t('ဌာနအမည်')}
              >
                {stations.map((st) => (
                  <option key={st.value} value={st.value}>
                    {stationLabel(stations, st.value, !isMy)}
                  </option>
                ))}
              </AddableSelect>
            </Field>

            <Field label={t('အရက် (18+)')}>
              <select
                value={edit.is_alcohol ? 1 : 0}
                onChange={(e) => setEdit({ ...edit, is_alcohol: Number(e.target.value) })}
              >
                <option value={0}>{t('ပုံမှန်')}</option>
                <option value={1}>18+</option>
              </select>
            </Field>

            <Field label={t('အခြေအနေ')}>
              <select
                value={edit.available ? 1 : 0}
                onChange={(e) => setEdit({ ...edit, available: Number(e.target.value) })}
              >
                <option value={1}>{t('ရောင်းချနေသည်')}</option>
                <option value={0}>{t('ပိတ်ထားသည်')}</option>
              </select>
            </Field>
          </div>
        </Modal>
      )}

      {/* Image Picker Sub-Modal */}
      {imagePickerOpen && (
        <ImagePickerModal
          currentImage={edit?.image}
          onSelect={(img) => setEdit((prev) => ({ ...prev, image: img }))}
          onClose={() => setImagePickerOpen(false)}
          showToast={showToast}
        />
      )}

      {/* Add / Edit Category Modal */}
      {/* Bulk Change Category Modal */}
      {bulkCatModal && (
        <Modal
          title={t('အမျိုးအစား ပြောင်းလဲမည်')}
          onClose={() => setBulkCatModal(false)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setBulkCatModal(false)}>
              {t('မလုပ်တော့')}
            </button>
            <button type="button" className="btn" onClick={handleBulkCategorySave}>
              {t('ပြောင်းလဲမည်')}
            </button>
          </>}
        >
          <p className="muted small">
            {selectedIds.length} {t('ခုအား အောက်ပါ အမျိုးအစားသို့ ပြောင်းရွှေ့မည်-')}
          </p>
          <Field label={t('အမျိုးအစား')}>
            <select
              value={targetCatId}
              onChange={(e) => setTargetCatId(e.target.value)}
            >
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </Modal>
      )}

      {/* Recipe Modal */}
      {recipeFor && (
        <Modal
          wide
          title={`${recipeFor.name} — ${t('ပါဝင်ပစ္စည်း')}`}
          onClose={() => setRecipeFor(null)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setRecipeFor(null)}>
              {t('မလုပ်တော့')}
            </button>
            <button type="button" className="btn" disabled={recipeBusy} onClick={saveRecipe}>
              {t('သိမ်းမည်')}
            </button>
          </>}
        >
          <p className="hint mt-0">
            {t('ဒီဟင်း ရောင်းပြီးတိုင်း ပါဝင်ပစ္စည်းများ လက်ကျန်မှ အလိုအလျောက် နုတ်သွားမည်။')}
          </p>
          <div className="recipe-lines">
            {recipeLines.length === 0 && (
              <div className="empty">{t('ပါဝင်ပစ္စည်း မသတ်မှတ်ရသေးပါ')}</div>
            )}
            {recipeLines.map((line, i) => {
              const inv = inventory.find((x) => x.id === Number(line.inventory_item_id));
              return (
                <div className="recipe-line" key={i}>
                  <select
                    value={line.inventory_item_id}
                    onChange={(e) => setLine(i, { inventory_item_id: e.target.value })}
                  >
                    <option value="">{t('ပစ္စည်း ရွေးပါ')}</option>
                    {inventory.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} ({x.qty} {x.unit})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={line.qty}
                    onChange={(e) => setLine(i, { qty: e.target.value })}
                    placeholder={t('ပမာဏ')}
                  />
                  <button
                    type="button"
                    className="icon-btn act-delete"
                    onClick={() => removeLine(i)}
                    aria-label={t('ဖျက်')}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                  {inv && (
                    <div className="hint" style={{ gridColumn: '1 / -1', marginTop: -3 }}>
                      {t('လက်ကျန်')} {inv.qty} {inv.unit}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <button type="button" className="btn ghost sm" onClick={addRecipeLine}>
            <Icon name="plus" size={15} /> {t('ပစ္စည်း ထည့်')}
          </button>
        </Modal>
      )}
      {pendingDelete && (
        <ConfirmDialog
          title={pendingDelete.kind === 'bulk' ? t('ဟင်းများ ဖျက်မည်') : t('ဟင်း ဖျက်မည်')}
          message={t('ဖျက်မှာ သေချာပါသလား?')}
          detail={pendingDelete.kind === 'bulk'
            ? <strong>{selectedIds.length} {t('ခု')}</strong>
            : <strong>{pendingDelete.item.name}</strong>}
          confirmLabel={t('ဖျက်')}
          onConfirm={() => {
            const p = pendingDelete;
            if (p.kind === 'item') removeItem(p.item);
            else handleBulkDelete();
          }}
          onCancel={() => setPendingDelete(null)}
        />
      )}

    </div>
  );
}
