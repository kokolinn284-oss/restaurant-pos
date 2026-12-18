import React, { useEffect, useState } from 'react';
import { api, money } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty, SelectAdd, ConfirmDialog } from '../components/ui.jsx';
import { DataTableToolbar, Pagination } from '../components/DataTableToolbar.jsx';
import CardActionMenu from '../components/CardMenu.jsx';
import StockCountModal from '../components/StockCountModal.jsx';
import { downloadCsv } from '../csv.js';
import { shopDateTime } from '../time.js';

const fmtQty = (value) => String(Math.round((Number(value) || 0) * 1000) / 1000);


export default function Inventory({ reload, showToast, go }) {
  const { t } = useI18n();
  const [inv, setInv] = useState({ items: [], moves: [] });
  const [moveItem, setMoveItem] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [form, setForm] = useState({
    name: '',
    unit: 'ကီလို',
    qty: 0,
    reorder_level: 0,
    cost: 0,
    sku: '',
    category: '',
    supplier_id: '',
  });
  const [move, setMove] = useState({ type: 'in', qty: '', note: '', reason: '' });
  const [countOpen, setCountOpen] = useState(false);
  const [suggestions, setSuggestions] = useState({ rows: [], totalCost: 0 });
  const [suppliers, setSuppliers] = useState([]);

  // Toolbar & Data Management States
  const [search, setSearch] = useState('');
  const [advancedFilters, setAdvancedFilters] = useState({});
  const [sortField, setSortField] = useState('name');
  const [sortOrder, setSortOrder] = useState('asc');
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'table' | 'compact'
  const [selectedIds, setSelectedIds] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [bulkMoveModal, setBulkMoveModal] = useState(false);
  const [bulkMoveForm, setBulkMoveForm] = useState({ type: 'in', qty: '', note: '' });
  const [menuOpenId, setMenuOpenId] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);

  const load = async () => {
    try {
      setInv(await api('/inventory'));
    } catch {}
    try {
      setSuggestions(await api('/inventory/suggestions'));
    } catch {}
    try {
      setSuppliers((await api('/suppliers')).suppliers || []);
    } catch {}
  };
  useEffect(() => {
    load();
  }, []);

  // Reset page when filtering or searching
  useEffect(() => {
    setCurrentPage(1);
  }, [search, advancedFilters, sortField, sortOrder, pageSize]);

  const saveItem = async () => {
    try {
      if (!form.name.trim()) return showToast(t('အမည် ထည့်ပါ'));
      const payload = {
        name: form.name.trim(),
        unit: form.unit || 'ကီလို',
        qty: Number(form.qty) || 0,
        reorder_level: Number(form.reorder_level) || 0,
        cost: Math.round(Number(form.cost) || 0),
        sku: form.sku || '',
        category: form.category || '',
        supplier_id: form.supplier_id ? Number(form.supplier_id) : null,
      };
      if (editItem) {
        await api(`/inventory/${editItem.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        showToast(t('ပစ္စည်း ပြင်ဆင်ပြီးပါပြီ'));
      } else {
        await api('/inventory', { method: 'POST', body: JSON.stringify(payload) });
        showToast(t('ပစ္စည်း ထည့်ပြီးပါပြီ'));
      }
      setAddOpen(false);
      setEditItem(null);
      setForm({ name: '', unit: 'ကီလို', qty: 0, reorder_level: 0, cost: 0, sku: '', category: '', supplier_id: '' });
      await load();
    } catch (e) {
      showToast(e.message);
    }
  };

  const deleteItem = async (it) => {
    setPendingDelete(null);
    try {
      await api(`/inventory/${it.id}`, { method: 'DELETE' });
      await load();
      showToast(t('ဖျက်ပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  const applyMove = async () => {
    if (!move.qty) return showToast(t('အရေအတွက် ထည့်ပါ'));
    try {
      await api(`/inventory/${moveItem.id}/move`, { method: 'POST', body: JSON.stringify(move) });
      setMoveItem(null);
      setMove({ type: 'in', qty: '', note: '', reason: '' });
      await load();
      showToast(t('စာရင်း ပြင်ပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  // Bulk Actions
  const handleBulkDelete = async () => {
    setPendingDelete(null);
    try {
      await api('/inventory/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds }),
      });
      setSelectedIds([]);
      await load();
      showToast(t('ဖျက်ပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  const handleBulkMoveSubmit = async () => {
    if (!bulkMoveForm.qty) return showToast(t('အရေအတွက် ထည့်ပါ'));
    try {
      await api('/inventory/bulk-move', {
        method: 'POST',
        body: JSON.stringify({
          ids: selectedIds,
          type: bulkMoveForm.type,
          qty: Number(bulkMoveForm.qty),
          note: bulkMoveForm.note,
        }),
      });
      setSelectedIds([]);
      setBulkMoveModal(false);
      setBulkMoveForm({ type: 'in', qty: '', note: '' });
      await load();
      showToast(t('စာရင်း ပြင်ပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    }
  };

  // Filtering & Sorting
  const filteredItems = (inv.items || []).filter((it) => {
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const matchName = (it.name || '').toLowerCase().includes(q);
      const matchSku = (it.sku || '').toLowerCase().includes(q);
      const matchCat = (it.category || '').toLowerCase().includes(q);
      if (!matchName && !matchSku && !matchCat) return false;
    }

    if (advancedFilters.status && advancedFilters.status !== 'all') {
      const isLow = it.qty <= it.reorder_level;
      const isOut = it.qty <= 0;
      if (advancedFilters.status === 'low' && !isLow) return false;
      if (advancedFilters.status === 'out' && !isOut) return false;
      if (advancedFilters.status === 'in_stock' && isLow) return false;
    }

    if (advancedFilters.category && advancedFilters.category !== 'all') {
      const cat = it.category || '';
      if (advancedFilters.category === '__none') {
        if (cat) return false;
      } else if (cat !== advancedFilters.category) {
        return false;
      }
    }

    if (advancedFilters.minPrice && it.cost < Number(advancedFilters.minPrice)) return false;
    if (advancedFilters.maxPrice && it.cost > Number(advancedFilters.maxPrice)) return false;

    return true;
  });

  const sortedItems = [...filteredItems].sort((a, b) => {
    let valA = a[sortField];
    let valB = b[sortField];
    if (typeof valA === 'string') {
      return sortOrder === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
    }
    return sortOrder === 'asc' ? (Number(valA) || 0) - (Number(valB) || 0) : (Number(valB) || 0) - (Number(valA) || 0);
  });

  const paginatedItems =
    pageSize === 'all'
      ? sortedItems
      : sortedItems.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  // Selection
  const toggleSelect = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };
  const handleSelectAll = () => setSelectedIds(filteredItems.map((i) => i.id));
  const handleDeselectAll = () => setSelectedIds([]);
  const allSelected = filteredItems.length > 0 && selectedIds.length === filteredItems.length;

  // Active Filters Count
  const activeFilterCount = Object.keys(advancedFilters).filter(
    (k) => advancedFilters[k] && advancedFilters[k] !== 'all' && advancedFilters[k] !== ''
  ).length + (search ? 1 : 0);

  // Excel Export
  const handleExportExcel = () => {
    const list = selectedIds.length > 0
      ? inv.items.filter((i) => selectedIds.includes(i.id))
      : filteredItems;

    const headers = ['SKU/ကုဒ်', 'ပစ္စည်းအမည်', 'အမျိုးအစား', 'လက်ကျန်', 'ယူနစ်', 'သတိပေးအဆင့်', 'ကုန်ကျစရိတ်'];
    const rows = list.map((it) => [
      it.sku || '',
      it.name,
      it.category || '',
      fmtQty(it.qty),
      it.unit,
      it.reorder_level,
      it.cost,
    ]);
    const dateStr = new Date().toISOString().slice(0, 10);
    downloadCsv(`inventory_${dateStr}.csv`, headers, rows);
    showToast(t('Excel သို့ ထုတ်ယူပြီးပါပြီ'));
  };

  // Excel Import
  const handleImportExcel = async (importedItems) => {
    try {
      const res = await api('/inventory/bulk-import', {
        method: 'POST',
        body: JSON.stringify({ items: importedItems }),
      });
      await load();
      showToast(
        `${t('ပစ္စည်းများ တင်သွင်းပြီးပါပြီ')} — ${res.total || importedItems.length} ${t('ခု')}`
      );
    } catch (err) {
      showToast(err.message);
    }
  };

  const sampleInventoryTemplate = {
    filename: 'sample_inventory_template.csv',
    headers: ['ပစ္စည်းအမည် (Name)', 'ယူနစ် (Unit)', 'လက်ကျန် (Qty)', 'သတိပေးအဆင့် (Reorder)', 'ကုန်ကျစရိတ် (Cost)', 'SKU/ကုဒ်'],
    sampleRows: [
      ['ဆန်', 'အိတ်', '10', '3', '45000', 'INV01'],
      ['ကြက်သား', 'ကီလို', '25', '5', '9000', 'INV02'],
      ['ဆီ', 'လီတာ', '30', '8', '6500', 'INV03'],
    ],
  };

  const sortOptions = [
    { value: 'name', label: t('အမည် (A–Z)') },
    { value: 'qty', label: t('လက်ကျန် အရေအတွက်') },
    { value: 'reorder_level', label: t('သတိပေးအဆင့်') },
    { value: 'cost', label: t('ကုန်ကျစရိတ်') },
  ];

  const bulkActions = [
    {
      label: t('လက်ကျန် ဖြည့်/ထုတ်'),
      icon: 'box',
      variant: 'ghost',
      onClick: () => {
        setBulkMoveForm({ type: 'in', qty: '', note: '' });
        setBulkMoveModal(true);
      },
    },
    {
      label: t('Export လုပ်မည်'),
      icon: 'download',
      variant: 'ghost',
      onClick: handleExportExcel,
    },
    {
      label: t('ဖျက်မည်'),
      icon: 'trash',
      variant: 'danger',
      onClick: () => setPendingDelete({ kind: 'bulk' }),
    },
  ];

  const lowCount = (inv.items || []).filter((it) => it.qty <= it.reorder_level).length;

  // အမျိုးအစား စာရင်း — inventory_categories ဇယားမှ (စီမံရန် id ပါသည်)
  const catRows = inv.categories || [];
  const catList = [
    ...catRows,
    // ဇယားမရှိသေးဘဲ ပစ္စည်းပေါ်တွင် ရိုက်ထည့်ထားသော စာသားများ (အနည်းဆုံး ပြရန်)
    ...Array.from(new Set((inv.items || []).map((it) => (it.category || '').trim()).filter(Boolean)))
      .filter((name) => !catRows.some((c) => (c.name || '').toLowerCase() === String(name || '').toLowerCase()))
      .map((name) => ({ id: `legacy-${name}`, name, count: 0 })),
  ];
  const invCategories = catList.map((c) => c.name).sort((a, b) => a.localeCompare(b));

  // ယူနစ် စာရင်း — inventory_units ဇယားမှ (ဖောင် select အတွက်)
  const unitRows = inv.units || [];
  const unitList = unitRows.length
    ? unitRows
    : Array.from(new Set((inv.items || []).map((it) => (it.unit || '').trim()).filter(Boolean)))
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ id: `u-${name}`, name, short: '' }));

  return (
    <div className="stack">

      {/* Enhanced DataTable Toolbar */}
      <DataTableToolbar
        search={search}
        setSearch={setSearch}
        advancedFilters={advancedFilters}
        setAdvancedFilters={setAdvancedFilters}
        filterOptions={{
          status: [
            { value: 'low', label: t('ပြတ်တော့မည် / သတိပေးအဆင့်') },
            { value: 'out', label: t('ကုန်သွားသည် (0)') },
            { value: 'in_stock', label: t('လက်ကျန် လုံလောက်သည်') },
          ],
          category: [
            ...invCategories.map((c) => ({ value: c, label: c })),
            ...((inv.items || []).some((it) => !it.category)
              ? [{ value: '__none', label: t('မသတ်မှတ်') }]
              : []),
          ],
        }}
        sortField={sortField}
        setSortField={setSortField}
        sortOrder={sortOrder}
        setSortOrder={setSortOrder}
        sortOptions={sortOptions}
        viewMode={viewMode}
        setViewMode={setViewMode}
        selectedCount={selectedIds.length}
        totalCount={(inv.items || []).length}
        filteredCount={filteredItems.length}
        onSelectAll={handleSelectAll}
        onDeselectAll={handleDeselectAll}
        allSelected={allSelected}
        bulkActions={bulkActions}
        onExportExcel={handleExportExcel}
        onImportExcel={handleImportExcel}
        sampleTemplate={sampleInventoryTemplate}
        activeFilterCount={activeFilterCount}
        toolbarStart={
          <span className="qbar-tools">
            {lowCount > 0 && <span className="badge bad">{lowCount} {t('ပြတ်တော့မည်')}</span>}
            <button type="button" className="btn ghost" title={t('အသုံးစရိတ်')} aria-label={t('အသုံးစရိတ်')} onClick={() => go('expenses')}>
              <Icon name="cash" size={16} /> <span className="lbl">{t('အသုံးစရိတ်')}</span>
            </button>
            <button type="button" className="btn ghost" title={t('စာရင်းချိန်ညှိ')} aria-label={t('စာရင်းချိန်ညှိ')} onClick={() => setCountOpen(true)}>
              <Icon name="checkSquare" size={16} /> <span className="lbl">{t('စာရင်းချိန်ညှိ')}</span>
            </button>
          </span>
        }
        primaryAction={
          <button
            type="button"
            className="btn"
            data-action="add-inventory"
            onClick={() => {
              setEditItem(null);
              setForm({ name: '', unit: 'ကီလို', qty: 0, reorder_level: 0, cost: 0, sku: '', category: '', supplier_id: '' });
              setAddOpen(true);
            }}
          >
            <Icon name="plus" size={16} /> <span className="lbl">{t('ပစ္စည်း')}</span>
          </button>
        }
      />

      {sortedItems.length === 0 ? (
        <Empty text={search.trim() || activeFilterCount ? t('ကိုက်ညီသော ပစ္စည်း မတွေ့ပါ') : t('ပစ္စည်း စာရင်း မရှိသေးပါ')} />
      ) : (
        <>
          {/* VIEW MODE 1: GRID VIEW */}
          {viewMode === 'grid' && (
            <div className="inv-grid view-switch-panel">
              {paginatedItems.map((it) => {
                const low = it.qty <= it.reorder_level;
                const isSelected = selectedIds.includes(it.id);
                const pct =
                  it.reorder_level > 0
                    ? Math.max(4, Math.min(100, (it.qty / (it.reorder_level * 3)) * 100))
                    : 100;

                return (
                  <div
                    className={`inv-card ${low ? 'low' : ''} ${isSelected ? 'selected' : ''} ${menuOpenId === it.id ? 'menu-open' : ''}`}
                    key={it.id}
                  >
                    <div className="row between top">
                      <label className="row gap checkbox-row">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(it.id)}
                        />
                        <div>
                          <strong className="inv-title">{it.name}</strong>
                          {it.sku && <small className="muted block">{it.sku}</small>}
                        </div>
                      </label>
                      <div className="inv-card-top-right">
                        <CardActionMenu
                          open={menuOpenId === it.id}
                          onOpenChange={(next) => setMenuOpenId(next ? it.id : null)}
                          label={t('လုပ်ဆောင်ချက်များ')}
                          actions={[
                            {
                              key: 'in',
                              icon: 'plus',
                              label: t('ဖြည့်'),
                              onClick: () => {
                                setMoveItem(it);
                                setMove({ type: 'in', qty: '', note: '', reason: '' });
                              },
                            },
                            {
                              key: 'out',
                              icon: 'minus',
                              label: t('ထုတ်'),
                              onClick: () => {
                                setMoveItem(it);
                                setMove({ type: 'out', qty: '', note: '', reason: '' });
                              },
                            },
                            {
                              key: 'edit',
                              icon: 'edit',
                              label: t('ပြင်'),
                              onClick: () => {
                                setEditItem(it);
                                setForm({ ...it });
                                setAddOpen(true);
                              },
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
                    </div>

                    <div className="inv-stock-display">
                      <span className="inv-stock-number" style={{ color: low ? '#dc2626' : 'inherit' }}>
                        {fmtQty(it.qty)}
                      </span>
                      <span className="inv-stock-unit">{it.unit}</span>
                      <span className={`badge ${low ? 'bad' : 'ok'} inv-stock-badge`}>
                        {low ? t('ပြတ်တော့မည်') : t('ပုံမှန်')}
                      </span>
                    </div>

                    <div className="stock-bar-wrap">
                      <div className="stock-bar">
                        <i style={{ width: `${pct}%`, background: low ? '#ef4444' : '#10b981' }} />
                      </div>
                      <div className="row between small muted mt-4">
                        <span>{t('သတိပေးအဆင့်')} {it.reorder_level} {it.unit}</span>
                        <span>{t('ကုန်ကျ')} {money(it.cost)}</span>
                      </div>
                      {it.supplier_name && (
                        <div className="row between small muted mt-4">
                          <span>{t('ကုန်သည်')} {it.supplier_name}</span>
                          <button type="button" className="link-btn" onClick={() => go('purchasing')}>
                            {t('မှာယူမည်')}
                          </button>
                        </div>
                      )}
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
                    <th>{t('ပစ္စည်း အမည်')}</th>
                    <th>{t('ကုန်သည်')}</th>
                    <th>{t('လက်ကျန်')}</th>
                    <th>{t('ယူနစ်')}</th>
                    <th>{t('သတိပေးအဆင့်')}</th>
                    <th>{t('ကုန်ကျစရိတ်')}</th>
                    <th>{t('အခြေအနေ')}</th>
                    <th className="right">{t('လုပ်ဆောင်ချက်')}</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedItems.map((it) => {
                    const low = it.qty <= it.reorder_level;
                    const isSelected = selectedIds.includes(it.id);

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
                          <strong>{it.name}</strong>
                          {it.sku && <small className="muted"> ({it.sku})</small>}
                        </td>
                        <td className="muted">{it.supplier_name || '—'}</td>
                        <td>
                          <strong style={{ color: low ? '#ef4444' : 'inherit' }}>{fmtQty(it.qty)}</strong>
                        </td>
                        <td className="muted">{it.unit}</td>
                        <td className="muted">{it.reorder_level}</td>
                        <td>{money(it.cost)}</td>
                        <td>
                          {low ? (
                            <span className="badge bad">{t('ပြတ်တော့မည်')}</span>
                          ) : (
                            <span className="badge ok">{t('ပုံမှန်')}</span>
                          )}
                        </td>
                        <td className="right nowrap">
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => {
                              setMoveItem(it);
                              setMove({ type: 'in', qty: '', note: '', reason: '' });
                            }}
                          >
                            {t('ဖြည့်')}
                          </button>
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => {
                              setMoveItem(it);
                              setMove({ type: 'out', qty: '', note: '', reason: '' });
                            }}
                          >
                            {t('ထုတ်')}
                          </button>
                          <button
                            type="button"
                            className="link-btn"
                            onClick={() => {
                              setEditItem(it);
                              setForm({ ...it });
                              setAddOpen(true);
                            }}
                          >
                            {t('ပြင်')}
                          </button>
                          <button
                            type="button"
                            className="link-btn danger"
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

          {/* Pagination */}
          <Pagination
            currentPage={currentPage}
            pageSize={pageSize}
            totalItems={filteredItems.length}
            onPageChange={(p) => setCurrentPage(p)}
            onPageSizeChange={(sz) => setPageSize(sz)}
          />
        </>
      )}

      {/* Reorder suggestions (Phase B): pace of real usage vs the shelf */}
      {(suggestions.rows || []).length > 0 && (
        <section className="panel mt-12">
          <div className="panel-head">
            <h3>
              <Icon name="cart" size={16} /> <span className="lbl">{t('မှာယူရန် အကြံပြုချက်')}</span>
              <span className="muted small">
                {' '}· {t('လာမည့်')} {suggestions.coverDays} {t('ရက် အတွက်')} · {money(suggestions.totalCost || 0)}
              </span>
            </h3>
            <div className="row gap">
              <button type="button" className="btn ghost" onClick={load}>
                <Icon name="arrow" size={14} /> {t('ပြန် တွက်ချက်')}
              </button>
              <button type="button" className="btn" onClick={() => go('purchasing')}>
                <Icon name="cart" size={14} /> {t('မှာယူမည်')}
              </button>
            </div>
          </div>
          <div className="list">
            {(suggestions.rows || []).slice(0, 6).map((r) => (
              <div className="list-row static" key={r.item_id}>
                <div className="grow">
                  <strong>{r.name}</strong>
                  <small className="muted">
                    {' '}{t('လက်ကျန်')} {fmtQty(r.qty)} {r.unit}
                    {' '}· {t('တစ်ရက် သုံး')} {fmtQty(r.avg_daily)} {r.unit}
                    {r.qty <= r.reorder_level && ` · ${t('သတိပေးအဆင့် ရောက်နေသည်')}`}
                    {r.supplier_name ? ` · ${t('ကုန်သည်')} ${r.supplier_name}` : ''}
                  </small>
                </div>
                <span className="amount">
                  +{fmtQty(r.suggest_qty)} {r.unit}
                  <small className="muted"> · {money(r.est_cost)}</small>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recent Movements Section */}
      <section className="panel mt-12">
        <div className="panel-head">
          <h3>
            <Icon name="box" size={16} /> <span className="lbl">{t('မကြာမီ လှုပ်ရှားမှုများ')}</span>
          </h3>
        </div>
        {inv.moves.length === 0 ? (
          <div className="empty">{t('မရှိသေးပါ')}</div>
        ) : (
          <div className="list">
            {inv.moves.slice(0, 15).map((m) => {
              const item = (inv.items || []).find((i) => i.id === m.item_id);
              /* sign comes from the stored (signed) delta, never from the type */
              const signed = Number(m.qty) || 0;
              const label =
                m.type === 'in'
                  ? t('ဝင်')
                  : m.type === 'purchase'
                  ? t('အဝယ်မှ ဝင်')
                  : m.type === 'out'
                  ? t('ထွက်')
                  : m.type === 'sale'
                  ? t('အရောင်း အတွက် နုတ်')
                  : m.type === 'sale_cancel'
                  ? t('ပြန်သွင်း')
                  : m.type === 'waste'
                  ? t('ပျက်စီး / အလေအလွင့်')
                  : m.type === 'transfer'
                  ? t('လွှဲပြောင်း')
                  : t('ညှိ');
              return (
                <div className="list-row static" key={m.id}>
                  <div className="grow">
                    <strong>
                      {(m.item_name || item?.name) || '—'}{' '}
                      <span
                        className={`badge ${signed < 0 ? 'bad' : 'ok'}`}
                      >
                        {label}
                      </span>
                    </strong>
                    <small className="muted">
                      {shopDateTime(m.created_at)}
                      {m.reason && `· ${m.reason === 'stock_count' ? t('စာရင်းချိန်ညှိ') : m.reason}`}
                      {m.note && `· ${m.note}`}
                    </small>
                  </div>
                  <span className="amount">
                    {signed < 0 ? '-' : '+'}
                    {fmtQty(Math.abs(signed))}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Add / Edit Inventory Modal */}
      {addOpen && (
        <Modal
          title={editItem ? t('ပစ္စည်း ပြင်ဆင်') : t('ပစ္စည်း အသစ်')}
          onClose={() => setAddOpen(false)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setAddOpen(false)}>
              {t('မလုပ်တော့')}
            </button>
            <button type="button" className="btn" onClick={saveItem}>
              {t('သိမ်းမည်')}
            </button>
          </>}
        >
          <Field label={t('အမည်')}>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={t('ဥပမာ — ဆန်၊ ကြက်သား')}
            />
          </Field>
          <div className="form-grid">
            <Field label={t('ယူနစ်')}>
              <SelectAdd
                value={form.unit || ''}
                onChange={(v) => setForm({ ...form, unit: v })}
                kind="unit"
                placeholder={t('ယူနစ် အသစ် — ဥပမာ ကီလို')}
                onAdded={async (name) => {
                  await api('/product-units', { method: 'POST', body: JSON.stringify({ name, short: '' }) });
                  await load();
                  setForm((f) => ({ ...f, unit: name }));
                }}>
                {form.unit && !unitList.some((u) => u.name === form.unit) && (
                  <option value={form.unit}>{form.unit}</option>
                )}
                {unitList.map((u) => (
                  <option key={u.id} value={u.name}>
                    {u.short && u.short !== u.name ? `${u.name} (${u.short})` : u.name}
                  </option>
                ))}
              </SelectAdd>
            </Field>
            <Field label={t('လက်ကျန်')}>
              <input
                type="number"
                value={form.qty}
                onChange={(e) => setForm({ ...form, qty: e.target.value })}
              />
            </Field>
            <Field label={t('သတိပေးအဆင့်')}>
              <input
                type="number"
                value={form.reorder_level}
                onChange={(e) => setForm({ ...form, reorder_level: e.target.value })}
              />
            </Field>
            <Field label={t('ကုန်ကျစရိတ်')}>
              <input
                type="number"
                value={form.cost}
                onChange={(e) => setForm({ ...form, cost: e.target.value })}
              />
            </Field>
            <Field label={t('ကုန်သည်')}>
              <SelectAdd
                value={form.supplier_id || ''}
                onChange={(v) => setForm({ ...form, supplier_id: v })}
                kind="supplier"
                placeholder={t('ကုန်သည် အမည် အသစ်')}
                onAdded={async (name) => {
                  const r = await api('/suppliers', { method: 'POST', body: JSON.stringify({ name }) });
                  await load();
                  setForm((f) => ({ ...f, supplier_id: String(r.id) }));
                }}>
                <option value="">{t('မသတ်မှတ်')}</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </SelectAdd>
            </Field>
            <Field label={t('အမျိုးအစား')}>
              <SelectAdd
                value={form.category || ''}
                onChange={(v) => setForm({ ...form, category: v })}
                kind="category"
                placeholder={t('အမျိုးအစား အသစ်')}
                onAdded={async (name) => {
                  await api('/product-categories', { method: 'POST', body: JSON.stringify({ name }) });
                  await load();
                  setForm((f) => ({ ...f, category: name }));
                }}>
                <option value="">{t('မသတ်မှတ်')}</option>
                {catList.map((c) => (
                  <option key={c.id} value={c.name}>{c.name}</option>
                ))}
              </SelectAdd>
            </Field>
            <Field label={t('SKU / ကုဒ်')}>
              <input
                value={form.sku || ''}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                placeholder="INV-01"
              />
            </Field>
          </div>

        </Modal>
      )}

      {/* Single Move Stock Modal */}
      {moveItem && (
        <Modal
          title={`${moveItem.name} — ${move.type === 'in' ? t('ဖြည့်မည်') : t('ထုတ်မည်')}`}
          onClose={() => setMoveItem(null)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setMoveItem(null)}>
              {t('မလုပ်တော့')}
            </button>
            <button type="button" className="btn" onClick={applyMove}>
              {t('အတည်ပြု')}
            </button>
          </>}
        >
          <Field label={t('အမျိုးအစား')}>
            <select
              value={move.type}
              onChange={(e) => setMove({ ...move, type: e.target.value })}
            >
              <option value="in">{t('ဖြည့်သွင်း (ဝင်)')}</option>
              <option value="out">{t('ထုတ်ယူ (ထွက်)')}</option>
              <option value="waste">{t('ပျက်စီး / အလေအလွင့်')}</option>
              <option value="adjust">{t('စာရင်းညှိ')}</option>
            </select>
          </Field>
          <Field label={`${t('အရေအတွက်')} (${moveItem.unit})`}>
            <input
              type="number"
              step="0.1"
              value={move.qty}
              onChange={(e) => setMove({ ...move, qty: e.target.value })}
            />
          </Field>
          {move.type === 'waste' && (
            <Field label={t('အကြောင်းရင်း')}>
              <select value={move.reason} onChange={(e) => setMove({ ...move, reason: e.target.value })}>
                <option value="">{t('ရွေးပါ')}</option>
                {(inv.wasteReasons || []).map((r) => (
                  <option key={r.id} value={r.name}>{r.name}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label={t('မှတ်ချက်')}>
            <input
              value={move.note}
              onChange={(e) => setMove({ ...move, note: e.target.value })}
              placeholder={t('ဥပမာ — စျေးဝယ်ယူလာခြင်း')}
            />
          </Field>
        </Modal>
      )}

      {/* Bulk Move Stock Modal */}
      {bulkMoveModal && (
        <Modal
          title={t('ရွေးချယ်ထားသော ပစ္စည်းများ လက်ကျန် ဖြည့်/ထုတ်')}
          onClose={() => setBulkMoveModal(false)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => setBulkMoveModal(false)}>
              {t('မလုပ်တော့')}
            </button>
            <button type="button" className="btn" onClick={handleBulkMoveSubmit}>
              {t('အတည်ပြု')}
            </button>
          </>}
        >
          <p className="muted small">
            {selectedIds.length} {t('ခု အတွက် စာရင်း ထည့်သွင်းမည်-')}
          </p>
          <Field label={t('အမျိုးအစား')}>
            <select
              value={bulkMoveForm.type}
              onChange={(e) => setBulkMoveForm({ ...bulkMoveForm, type: e.target.value })}
            >
              <option value="in">{t('ဖြည့်သွင်း (ဝင်)')}</option>
              <option value="out">{t('ထုတ်ယူ (ထွက်)')}</option>
            </select>
          </Field>
          <Field label={t('အရေအတွက်')}>
            <input
              type="number"
              step="0.1"
              value={bulkMoveForm.qty}
              onChange={(e) => setBulkMoveForm({ ...bulkMoveForm, qty: e.target.value })}
            />
          </Field>
          <Field label={t('မှတ်ချက်')}>
            <input
              value={bulkMoveForm.note}
              onChange={(e) => setBulkMoveForm({ ...bulkMoveForm, note: e.target.value })}
              placeholder={t('ဥပမာ — လက်ကျန်စစ်ဆေးခြင်း')}
            />
          </Field>
        </Modal>
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={pendingDelete.kind === 'bulk' ? t('ပစ္စည်းများ ဖျက်မည်') : t('ပစ္စည်း ဖျက်မည်')}
          message={t('ဖျက်မှာ သေချာပါသလား?')}
          detail={pendingDelete.kind === 'bulk'
            ? <strong>{selectedIds.length} {t('ခု')}</strong>
            : <strong>{pendingDelete.item.name}</strong>}
          confirmLabel={t('ဖျက်')}
          onConfirm={() => (pendingDelete.kind === 'bulk' ? handleBulkDelete() : deleteItem(pendingDelete.item))}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {countOpen && (
        <StockCountModal
          showToast={showToast}
          onClose={() => setCountOpen(false)}
          onDone={(res) => {
            load();
            showToast(`${res.count_no} · ${t('ချိန်ညှိပြီး')} ${res.diff_lines}`);
          }}
        />
      )}
    </div>
  );
}
