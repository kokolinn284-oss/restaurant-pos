import React, { useState, useRef } from 'react';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, SearchBox, useMediaQuery } from './ui.jsx';
import { Chip3D, QuerySheet, SheetOption } from './datapos.jsx';
import { downloadCsv, parseCsv } from '../csv.js';

/* ============================================================
   DataPOS_Lite-style query bar (single-row command bar).
   API unchanged from the previous DataTableToolbar, so every
   screen keeps working while the look/behaviour upgrades:

   - All controls are 44dp Soft-3D tactile chips (semantic tones).
   - One row on every width; overflow moves into a More sheet on phones.
   - Category / Sort / Advanced filters open docked bottom sheets
     (phone) or centered dialogs (wide) with Reset / Apply footers.
   - Bulk mode replaces the whole bar (no stacking).
   ============================================================ */
export function DataTableToolbar({
  search,
  setSearch,
  categoryFilter,
  advancedFilters,
  setAdvancedFilters,
  filterOptions = {},
  sortField = '',
  setSortField = () => {},
  sortOrder = 'desc',
  setSortOrder = () => {},
  sortOptions = [],
  viewMode,
  setViewMode,
  selectedCount = 0,
  totalCount = 0,
  filteredCount = 0,
  onSelectAll = () => {},
  onDeselectAll = () => {},
  allSelected = false,
  bulkActions = [],
  onExportExcel,
  onImportExcel,
  sampleTemplate,
  primaryAction,
  activeFilterCount = 0,
  toolbarStart = null,
  toolbarEnd = null,
}) {
  const { t } = useI18n();
  const narrow = useMediaQuery('(max-width: 1180px)');
  const compact = useMediaQuery('(max-width: 1360px)');
  const phone = useMediaQuery('(max-width: 720px)');
  const [sheet, setSheet] = useState(null); // 'category' | 'sort' | 'advanced' | 'more'
  const [importModal, setImportModal] = useState(false);

  const closeSheet = () => setSheet(null);
  const currentSort = sortOptions.find(o => o.value === sortField);

  /* ---------------- Bulk mode replaces the bar ---------------- */
  if (selectedCount > 0) {
    return (
      <div className="data-toolbar-wrapper">
        <div className="bulk-actions-bar">
          <div className="bulk-selection-info">
            <span className="bulk-badge">{selectedCount}</span>
            <strong>{t('ခု ရွေးချယ်ထားသည်')}</strong>
            <button
              type="button"
              className="link-btn small"
              onClick={allSelected ? onDeselectAll : onSelectAll}
            >
              {allSelected ? t('ရွေးချယ်မှု ပယ်ဖျက်') : t('အားလုံး ရွေးမည်')} ({filteredCount})
            </button>
          </div>
          <div className="bulk-action-buttons">
            {bulkActions.map((action, idx) => (
              <button
                key={idx}
                type="button"
                className={`btn sm ${action.variant || 'ghost'}`}
                onClick={action.onClick}
              >
                {action.icon && <Icon name={action.icon} size={14} />}
                {action.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- Shared sheets ---------------- */
  const categorySheet = categoryFilter && (
    <QuerySheet
      title={t('အမျိုးအစား ရွေးချယ်ရန်')}
      tone="filter"
      icon="tag"
      onClose={closeSheet}
      onReset={() => { categoryFilter.onChange('all'); closeSheet(); }}
      onApply={closeSheet}
      dirty
    >
      <SheetOption
        label={t('အမျိုးအစား အားလုံး')}
        count={categoryFilter.counts ? categoryFilter.counts('all') : totalCount}
        selected={categoryFilter.value === 'all' || categoryFilter.value === ''}
        onClick={() => { categoryFilter.onChange('all'); closeSheet(); }}
      />
      {categoryFilter.options?.map((c) => (
        <SheetOption
          key={c.id}
          label={t(c.name)}
          count={categoryFilter.counts ? categoryFilter.counts(c.id) : null}
          selected={categoryFilter.value === c.id}
          onClick={() => { categoryFilter.onChange(c.id); closeSheet(); }}
        />
      ))}
    </QuerySheet>
  );

  const sortSheet = sortOptions.length > 0 && (
    <QuerySheet
      title={t('စီစဉ်ရန်')}
      tone="sort"
      icon="sort"
      onClose={closeSheet}
      onApply={closeSheet}
      dirty
    >
      {sortOptions.map((o) => (
        <SheetOption
          key={o.value}
          label={o.label}
          selected={sortField === o.value}
          onClick={() => setSortField(o.value)}
        />
      ))}
      <div className="row gap mt-10">
        <Chip3D
          tone="sort"
          icon="sortAsc"
          label={t('အငယ်မှ အကြီး')}
          selected={sortOrder === 'asc'}
          onClick={() => setSortOrder('asc')}
        />
        <Chip3D
          tone="sort"
          icon="sortDesc"
          label={t('အကြီးမှ အငယ်')}
          selected={sortOrder === 'desc'}
          onClick={() => setSortOrder('desc')}
        />
      </div>
    </QuerySheet>
  );

  const advancedSheet = (
    <QuerySheet
      title={t('အသေးစိတ် ရှာဖွေ/စစ်ထုတ်ခြင်း')}
      tone="filter"
      icon="filter"
      onClose={closeSheet}
      onReset={() => { if (setSearch) setSearch(''); if (setAdvancedFilters) setAdvancedFilters({}); }}
      onApply={closeSheet}
      dirty
    >
      <div className="advanced-filter-panel" style={{ border: 'none', boxShadow: 'none', padding: 0 }}>
        <div className="filter-grid">
          {filterOptions.status && (
            <label className="filter-field">
              <span>{t('အခြေအနေ')}</span>
              <select
                value={advancedFilters.status ?? 'all'}
                onChange={(e) => setAdvancedFilters({ ...advancedFilters, status: e.target.value })}
              >
                <option value="all">{t('အားလုံး')}</option>
                {filterOptions.status.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </label>
          )}

          {filterOptions.category && (
            <label className="filter-field">
              <span>{t('အမျိုးအစား')}</span>
              <select
                value={advancedFilters.category ?? 'all'}
                onChange={(e) => setAdvancedFilters({ ...advancedFilters, category: e.target.value })}
              >
                <option value="all">{t('အားလုံး')}</option>
                {filterOptions.category.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </label>
          )}

          {filterOptions.station && (
            <label className="filter-field">
              <span>{t('ဌာန')}</span>
              <select
                value={advancedFilters.station ?? 'all'}
                onChange={(e) => setAdvancedFilters({ ...advancedFilters, station: e.target.value })}
              >
                <option value="all">{t('အားလုံး')}</option>
                {(Array.isArray(filterOptions.station)
                  ? filterOptions.station
                  : [
                      { value: 'kitchen', label: t('မီးဖိုချောင်') },
                      { value: 'bar', label: t('ဘား') },
                    ]
                ).map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </label>
          )}

          <label className="filter-field">
            <span>{t('အနည်းဆုံး စျေးနှုန်း/တန်ဖိုး')}</span>
            <input
              type="number"
              value={advancedFilters.minPrice ?? ''}
              onChange={(e) => setAdvancedFilters({ ...advancedFilters, minPrice: e.target.value })}
              placeholder="0"
            />
          </label>

          <label className="filter-field">
            <span>{t('အများဆုံး စျေးနှုန်း/တန်ဖိုး')}</span>
            <input
              type="number"
              value={advancedFilters.maxPrice ?? ''}
              onChange={(e) => setAdvancedFilters({ ...advancedFilters, maxPrice: e.target.value })}
              placeholder="100,000"
            />
          </label>

          {filterOptions.hasImage !== undefined && (
            <label className="filter-field">
              <span>{t('ဓာတ်ပုံ ပါ/မပါ')}</span>
              <select
                value={advancedFilters.hasImage ?? 'all'}
                onChange={(e) => setAdvancedFilters({ ...advancedFilters, hasImage: e.target.value })}
              >
                <option value="all">{t('အားလုံး')}</option>
                <option value="yes">{t('ဓာတ်ပုံ ပါရှိသည်')}</option>
                <option value="no">{t('ဓာတ်ပုံ မပါရှိပါ')}</option>
              </select>
            </label>
          )}
        </div>
      </div>
    </QuerySheet>
  );

  /* More sheet collects the actions the narrow row cannot fit */
  const moreSheet = (
    <QuerySheet
      title={t('ပိုမို ရွေးချယ်ရန်')}
      tone="more"
      icon="more"
      onClose={closeSheet}
    >
      {phone && toolbarStart && (
        <div className="more-toolbar-row">
          <span className="more-toolbar-label">{t('လုပ်ဆောင်ချက်များ')}</span>
          <div className="more-toolbar-actions">{toolbarStart}</div>
        </div>
      )}
      {categoryFilter && (
        <SheetOption
          label={t('အမျိုးအစား ရွေးချယ်ရန်')}
          count={activeFilterCount + (categoryFilter.value !== 'all' && categoryFilter.value !== '' ? 1 : 0) || undefined}
          tone="tag"
          selected={false}
          onClick={() => setSheet('category')}
        />
      )}
      {sortOptions.length > 0 && (
        <SheetOption
          label={t('စီစဉ်ရန်')}
          tone="sort"
          selected={false}
          onClick={() => setSheet('sort')}
        />
      )}
      <SheetOption
        label={t('အသေးစိတ် ရှာဖွေ/စစ်ထုတ်ခြင်း')}
        tone="filter"
        count={activeFilterCount}
        selected={false}
        onClick={() => setSheet('advanced')}
      />
      {onExportExcel && (
        <SheetOption
          label={t('Excel သို့ ထုတ်ယူမည်')}
          tone="excel"
          selected={false}
          onClick={() => { closeSheet(); onExportExcel(); }}
        />
      )}
      {onImportExcel && (
        <SheetOption
          label={t('Excel မှ တင်သွင်းမည်')}
          tone="upload"
          selected={false}
          onClick={() => { closeSheet(); setImportModal(true); }}
        />
      )}
    </QuerySheet>
  );

  /* ---------------- Bar ---------------- */
  const filterChip = (
    <Chip3D
      tone="filter"
      icon="filter"
      label={narrow ? undefined : t('အသေးစိတ်')}
      iconOnly={narrow || compact}
      badge={activeFilterCount}
      selected={activeFilterCount > 0}
      onClick={() => setSheet('advanced')}
      title={t('အသေးစိတ်ရှာဖွေမှု')}
    />
  );

  const currentCategory = categoryFilter?.options?.find((c) => String(c.id) === String(categoryFilter.value));
  const categoryChip = categoryFilter && !narrow && (
    <Chip3D
      tone="filter"
      icon="tag"
      label={currentCategory ? t(currentCategory.label ?? currentCategory.name) : t('အမျိုးအစား')}
      iconOnly={compact}
      selected={!!currentCategory}
      onClick={() => setSheet('category')}
      title={t('အမျိုးအစား ရွေးချယ်ရန်')}
    />
  );
  const sortChip = sortOptions.length > 0 && !narrow && (
    <Chip3D
      tone="sort"
      icon={sortOrder === 'asc' ? 'sortAsc' : 'sortDesc'}
      label={currentSort ? t(currentSort.label) : t('စီစဉ်ရန်')}
      iconOnly={compact}
      onClick={() => setSheet('sort')}
      title={t('စီစဉ်ရန်')}
    />
  );

  const viewChip = viewMode && setViewMode && (
    <Chip3D
      tone="view"
      icon={viewMode === 'grid' ? 'list' : 'grid'}
      selected={viewMode !== 'grid'}
      iconOnly={narrow || compact}
      label={viewMode === 'grid' ? t('ဇယား') : t('ကတ်ကွက်')}
      onClick={() => setViewMode(viewMode === 'grid' ? 'table' : 'grid')}
      title={viewMode === 'grid' ? t('ဇယားကွက် မြင်ကွင်း') : t('ကတ်ကွက် မြင်ကွင်း')}
    />
  );

  const excelChip = onExportExcel && !narrow && (
    <Chip3D tone="excel" icon="download" iconOnly={compact} label="Excel" onClick={onExportExcel} title={t('Excel သို့ ထုတ်ယူမည်')} />
  );

  const importChip = onImportExcel && !narrow && (
    <Chip3D tone="excel" icon="upload" iconOnly={compact} label={t('တင်သွင်း')} onClick={() => setImportModal(true)} title={t('Excel မှ တင်သွင်းမည်')} />
  );

  const moreChip = (
    <Chip3D
      tone="more"
      icon="more"
      iconOnly={compact}
      label={narrow ? t('ပိုမို') : undefined}
      onClick={() => setSheet('more')}
      title={t('ပိုမို ရွေးချယ်ရန်')}
    />
  );

  return (
    <div className="data-toolbar-wrapper">
      <div className="data-toolbar qbar">
        {toolbarStart && !phone && <span className="qbar-start">{toolbarStart}</span>}
        <div className="toolbar-search-group qbar-search">
          <SearchBox value={search} onChange={setSearch} placeholder={t('အမြန် ရှာဖွေပါ...')} className="capsule" />
          {!narrow && <span className="qbar-search-fill" aria-hidden="true" />}
        </div>

        {narrow ? (
          <>
            {filterChip}
            {viewChip}
            {primaryAction && <span className="qbar-add">{primaryAction}</span>}
            {moreChip}
          </>
        ) : (
          <>
            {categoryChip}
            {filterChip}
            {sortChip}
            {viewChip}
            <span className="qbar-spacer" />
            {excelChip}
            {importChip}
            {primaryAction && <span className="qbar-add">{primaryAction}</span>}
            {moreChip}
          </>
        )}
        {toolbarEnd && <span className="qbar-end">{toolbarEnd}</span>}
      </div>

      {sheet === 'category' && categorySheet}
      {sheet === 'sort' && sortSheet}
      {sheet === 'advanced' && advancedSheet}
      {sheet === 'more' && moreSheet}

      {importModal && onImportExcel && (
        <ExcelImportModal
          onClose={() => setImportModal(false)}
          onImport={async (items) => {
            await onImportExcel(items);
            setImportModal(false);
          }}
          sampleTemplate={sampleTemplate}
        />
      )}
    </div>
  );
}

// Reusable Pagination Component
export function Pagination({
  currentPage,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
  label,
}) {
  const { t, isEn } = useI18n();
  const totalPages = pageSize === 'all' ? 1 : Math.ceil(totalItems / pageSize) || 1;
  const startItem = totalItems === 0 ? 0 : pageSize === 'all' ? 1 : (currentPage - 1) * pageSize + 1;
  const endItem = pageSize === 'all' ? totalItems : Math.min(currentPage * pageSize, totalItems);

  if (totalItems === 0) return null;

  return (
    <div className="pagination-bar">
      <div className="pagination-info">
        <span>
          <strong>{startItem}–{endItem}</strong> {isEn ? 'of' : '/'} <strong>{totalItems}</strong>
          {label ? <span className="pagination-label"> · {label}</span> : null}
        </span>

        {onPageSizeChange && (
          <div className="page-size-selector">
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              aria-label={t('တစ်မျက်နှာလျှင် ပြသမည့် အရေအတွက်')}
            >
              {pageSizeOptions.map((sz) => (
                <option key={sz} value={sz}>{sz}</option>
              ))}
              <option value="all">{t('အားလုံး')}</option>
            </select>
            {pageSize !== 'all' && <span>/ {t('စာမျက်နှာ')}</span>}
          </div>
        )}
      </div>

      {pageSize !== 'all' && totalPages > 1 && (
        <div className="pagination-controls">
          <button type="button" className="icon-btn" disabled={currentPage <= 1} onClick={() => onPageChange(1)}
            title={t('ပထမဆုံး စာမျက်နှာ')} aria-label={t('ပထမဆုံး စာမျက်နှာ')}>
            <Icon name="chevronsLeft" size={16} />
          </button>
          <button type="button" className="icon-btn" disabled={currentPage <= 1} onClick={() => onPageChange(currentPage - 1)}
            title={t('ရှေ့ စာမျက်နှာ')} aria-label={t('ရှေ့ စာမျက်နှာ')}>
            <Icon name="chevronLeft" size={16} />
          </button>

          <span className="page-indicator">{currentPage} / {totalPages}</span>

          <button type="button" className="icon-btn" disabled={currentPage >= totalPages} onClick={() => onPageChange(currentPage + 1)}
            title={t('နောက် စာမျက်နှာ')} aria-label={t('နောက် စာမျက်နှာ')}>
            <Icon name="chevronRight" size={16} />
          </button>
          <button type="button" className="icon-btn" disabled={currentPage >= totalPages} onClick={() => onPageChange(totalPages)}
            title={t('နောက်ဆုံး စာမျက်နှာ')} aria-label={t('နောက်ဆုံး စာမျက်နှာ')}>
            <Icon name="chevronsRight" size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

// Excel / CSV Import Modal Dialog
function ExcelImportModal({ onClose, onImport, sampleTemplate }) {
  const { t } = useI18n();
  const [parsedRows, setParsedRows] = useState([]);
  const [headerMap, setHeaderMap] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = reader.result;
        const rows = parseCsv(text);
        if (!rows || rows.length < 2) {
          setError(t('ဖိုင်တွင် အချက်အလက်များ မတွေ့ပါ သို့မဟုတ် ခေါင်းစဉ်သာ ပါရှိပါသည်'));
          return;
        }

        const headers = rows[0].map((h) => h.trim().toLowerCase());
        const dataRows = rows.slice(1);

        // Map column indexes
        const map = {
          name: headers.findIndex((h) => h.includes('အမည်') || h.includes('name') || h.includes('item')),
          category: headers.findIndex((h) => h.includes('အမျိုးအစား') || h.includes('cat')),
          price: headers.findIndex((h) => h.includes('ဈေး') || h.includes('စျေး') || h.includes('price')),
          cost: headers.findIndex((h) => h.includes('ကုန်ကျ') || h.includes('cost')),
          unit: headers.findIndex((h) => h.includes('ယူနစ်') || h.includes('unit')),
          code: headers.findIndex((h) => h.includes('ကုဒ်') || h.includes('code') || h.includes('sku')),
          station: headers.findIndex((h) => h.includes('ဌာန') || h.includes('station')),
          qty: headers.findIndex((h) => h.includes('လက်ကျန်') || h.includes('အရေအတွက်') || h.includes('qty')),
          reorder: headers.findIndex((h) => h.includes('သတိပေး') || h.includes('reorder')),
        };

        if (map.name === -1) {
          setError(t('ဖိုင်တွင် "အမည်" (Name) ကော်လံ မပါရှိပါ'));
          return;
        }

        setHeaderMap(map);
        const mapped = dataRows
          .map((r) => ({
            name: r[map.name] || '',
            category_name: map.category !== -1 ? r[map.category] : '',
            price: map.price !== -1 ? Number(r[map.price]) || 0 : 0,
            cost: map.cost !== -1 ? Number(r[map.cost]) || 0 : 0,
            unit: map.unit !== -1 ? r[map.unit] : '',
            code: map.code !== -1 ? r[map.code] : '',
            station: map.station !== -1 ? r[map.station] : 'kitchen',
            qty: map.qty !== -1 ? Number(r[map.qty]) || 0 : 0,
            reorder_level: map.reorder !== -1 ? Number(r[map.reorder]) || 0 : 0,
          }))
          .filter((it) => it.name.trim() !== '');

        setParsedRows(mapped);
      } catch (err) {
        setError(err.message);
      }
    };
    reader.readAsText(file, 'UTF-8');
  };

  const handleDownloadSample = () => {
    if (sampleTemplate) {
      downloadCsv(sampleTemplate.filename, sampleTemplate.headers, sampleTemplate.sampleRows);
    }
  };

  const handleConfirm = async () => {
    if (!parsedRows.length) return;
    setBusy(true);
    try {
      await onImport(parsedRows);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title={t('Excel / CSV မှ အချက်အလက် တင်သွင်းမည်')}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>
          {t('မလုပ်တော့')}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy || parsedRows.length === 0}
          onClick={handleConfirm}
        >
          {busy ? t('တင်သွင်းနေပါသည်...') : `${t('အတည်ပြု တင်သွင်းမည်')} (${parsedRows.length} ${t('ခု')})`}
        </button>
      </>}
    >
      <div className="stack gap-14">
        <div className="row between wrap gap">
          <p className="muted small m-0">
            {t('CSV ဖိုင် (Excel မှ သိမ်းဆည်းထားသော CSV UTF-8) ကို ရွေးချယ်ပါ')}
          </p>
          {sampleTemplate && (
            <button type="button" className="link-btn small" onClick={handleDownloadSample}>
              <Icon name="download" size={14} /> {t('နမူနာ Excel Template ဒေါင်းလုဒ်')}
            </button>
          )}
        </div>

        <div className="upload-dropzone" onClick={() => fileRef.current?.click()}>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="is-hidden"
            onChange={handleFile}
          />
          <div className="upload-icon"><Icon name="file" size={32} /></div>
          <h4>{t('CSV ဖိုင် ရွေးချယ်ရန် နှိပ်ပါ')}</h4>
          <p className="muted small">{t('သို့မဟုတ် ဤနေရာသို့ ဖိုင်ဆွဲထည့်ပါ')}</p>
        </div>

        {error && <div className="alert-box error">{error}</div>}

        {parsedRows.length > 0 && (
          <div className="import-preview-section">
            <div className="row between mb-8">
              <strong>{t('တင်သွင်းမည့် အချက်အလက်များ')} ({parsedRows.length} {t('ခု')})</strong>
            </div>
            <div className="table-wrap scroll-sm">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t('အမည်')}</th>
                    <th>{t('အမျိုးအစား')}</th>
                    <th>{t('ဈေးနှုန်း')}</th>
                    <th>{t('ကုန်ကျစရိတ်')}</th>
                    <th>{t('ယူနစ်')}</th>
                  </tr>
                </thead>
                <tbody>
                  {parsedRows.slice(0, 15).map((row, i) => (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      <td><strong>{row.name}</strong></td>
                      <td className="muted">{row.category_name || '—'}</td>
                      <td>{row.price?.toLocaleString()}</td>
                      <td className="muted">{row.cost?.toLocaleString()}</td>
                      <td>{row.unit || '—'}</td>
                    </tr>
                  ))}
                  {parsedRows.length > 15 && (
                    <tr>
                      <td colSpan="6" className="center muted">
                        ... {t('နောက်ထပ်')} {parsedRows.length - 15} {t('ခု ကျန်ရှိပါသည်')} ...
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
