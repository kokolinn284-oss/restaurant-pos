import React, { useState, useRef } from 'react';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, SearchBox, DateRangeField } from './ui.jsx';
import { Chip3D, QuerySheet, SheetOption, SummaryChip } from './datapos.jsx';
import { useToolbarBreakpoint } from './useToolbarBreakpoint.js';
import { PRESETS, fmtDay } from '../reportRange.js';
import { downloadCsv, parseCsv } from '../csv.js';

/* ============================================================
   One toolbar engine for every screen.

   Slot order (never varies):
     [Search] [Range] [Group 1] [Group 2] [Advanced] [Sort] [View]
       <spacer> [Tools] [Export] [Import] [+ Primary] [More]
   Report screens lead with the date presets instead of Search and have no
   primary action; they get the same engine through ReportToolbar.

   - One row at every width. Phone (<=720) keeps only
     [search][filter][view][+primary][More] and folds the rest into the
     More bottom sheet — nothing is ever hidden without a home.
   - Tablet (721-1024) stays single-row with icon-only controls (CSS
     collapses `.qbar-tools` labels), so Add and More remain right-pinned.
   - Geometry (40/40/42px, 11/11/10px radius, 8/8/6 gap) lives in ui-kit.css.
   ============================================================ */

const MAX_VISIBLE_GROUPS = 2;

const isActiveValue = (v) => v !== undefined && v !== null && v !== '' && v !== 'all';

const rangeSummary = (range) => {
  if (!range) return '';
  if (range.preset && range.preset !== 'custom') {
    const hit = PRESETS.find((p) => p.key === range.preset);
    if (hit) return hit.label;
  }
  if (range.from && range.to) {
    return range.from === range.to ? fmtDay(range.from) : `${fmtDay(range.from)}–${fmtDay(range.to)}`;
  }
  return range.label || '';
};

const presetsOf = (range) => (range.presets
  ? PRESETS.filter((p) => range.presets.includes(p.key))
  : PRESETS);

const groupLabel = (g) => {
  const hit = (g.options || []).find((o) => String(o.value) === String(g.value));
  return hit ? hit.label : (g.allLabel || g.label || '');
};

/* ---------------- sheets ---------------- */

function RangeSheet({ range, onClose, t }) {
  return (
    <QuerySheet
      title={t('ရက်လွှာ ရွေးချယ်ရန်')}
      tone="filter"
      icon="calendar"
      onClose={onClose}
      onApply={onClose}
      onReset={() => { range.onPreset(range.defaultPreset || 'd7'); onClose(); }}
      dirty={range.preset === 'custom'}
    >
      {presetsOf(range).filter((p) => p.key !== 'custom').map((p) => (
        <SheetOption
          key={p.key}
          label={t(p.label)}
          selected={range.preset === p.key}
          onClick={() => { range.onPreset(p.key); onClose(); }}
        />
      ))}
      <div className="range-sheet-field">
        <span className="more-toolbar-label">{t('ရက်စွဲ ကိုယ်တိုင် ရွေးရန်')}</span>
        <DateRangeField from={range.from} to={range.to} onFrom={range.onFrom} onTo={range.onTo} />
      </div>
    </QuerySheet>
  );
}

function GroupSheet({ group, onClose, t }) {
  const { allValue = '', value, options = [], onChange } = group;
  const pick = (next) => {
    onChange(group.multi && String(next) === String(value) ? allValue : next);
    onClose();
  };
  return (
    <QuerySheet
      title={group.sheetTitle || group.label}
      tone={group.tone || 'filter'}
      icon={group.icon || 'tag'}
      onClose={onClose}
      onReset={() => { onChange(allValue); onClose(); }}
      onApply={onClose}
      dirty={isActiveValue(value)}
    >
      {group.allLabel && (
        <SheetOption
          label={group.allLabel}
          count={group.counts ? group.counts(allValue) : group.totalCount}
          selected={!isActiveValue(value)}
          onClick={() => { onChange(allValue); onClose(); }}
        />
      )}
      {options.map((o) => (
        <SheetOption
          key={String(o.value)}
          label={o.label}
          count={o.count}
          multi={group.multi}
          selected={String(o.value) === String(value)}
          onClick={() => pick(o.value)}
        />
      ))}
    </QuerySheet>
  );
}

function AdvancedSheet({ advanced, onClose }) {
  const { t } = useI18n();
  const { value = {}, onChange, options = {}, onReset } = advanced;
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <QuerySheet
      title={t('အသေးစိတ် ရှာဖွေ/စစ်ထုတ်ခြင်း')}
      tone="filter"
      icon="filter"
      onClose={onClose}
      onReset={() => { if (onReset) onReset(); }}
      onApply={onClose}
      dirty
    >
      <div className="advanced-filter-panel" style={{ border: 'none', boxShadow: 'none', padding: 0 }}>
        <div className="filter-grid">
          {options.status && (
            <label className="filter-field">
              <span>{t('အခြေအနေ')}</span>
              <select value={value.status ?? 'all'} onChange={(e) => set({ status: e.target.value })}>
                <option value="all">{t('အားလုံး')}</option>
                {options.status.map((s) => (<option key={s.value} value={s.value}>{s.label}</option>))}
              </select>
            </label>
          )}
          {options.category && (
            <label className="filter-field">
              <span>{t('အမျိုးအစား')}</span>
              <select value={value.category ?? 'all'} onChange={(e) => set({ category: e.target.value })}>
                <option value="all">{t('အားလုံး')}</option>
                {options.category.map((c) => (<option key={c.value} value={c.value}>{c.label}</option>))}
              </select>
            </label>
          )}
          {options.station && (
            <label className="filter-field">
              <span>{t('ဌာန')}</span>
              <select value={value.station ?? 'all'} onChange={(e) => set({ station: e.target.value })}>
                <option value="all">{t('အားလုံး')}</option>
                {(Array.isArray(options.station)
                  ? options.station
                  : [{ value: 'kitchen', label: t('မီးဖိုချောင်') }, { value: 'bar', label: t('ဘား') }]
                ).map((s) => (<option key={s.value} value={s.value}>{s.label}</option>))}
              </select>
            </label>
          )}
          <label className="filter-field">
            <span>{t('အနည်းဆုံး စျေးနှုန်း/တန်ဖိုး')}</span>
            <input type="number" value={value.minPrice ?? ''} onChange={(e) => set({ minPrice: e.target.value })} placeholder="0" />
          </label>
          <label className="filter-field">
            <span>{t('အများဆုံး စျေးနှုန်း/တန်ဖိုး')}</span>
            <input type="number" value={value.maxPrice ?? ''} onChange={(e) => set({ maxPrice: e.target.value })} placeholder="100,000" />
          </label>
          {options.hasImage !== undefined && (
            <label className="filter-field">
              <span>{t('ဓာတ်ပုံ ပါ/မပါ')}</span>
              <select value={value.hasImage ?? 'all'} onChange={(e) => set({ hasImage: e.target.value })}>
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
}

function SortSheet({ sort, onClose, t }) {
  const { options, value, order, onChange, onOrder } = sort;
  return (
    <QuerySheet
      title={t('စီစဉ်ရန်')}
      tone="sort"
      icon="sort"
      onClose={onClose}
      onApply={onClose}
      dirty
    >
      {options.map((o) => (
        <SheetOption
          key={o.value}
          label={t(o.label)}
          selected={value === o.value}
          onClick={() => { onChange(o.value); onClose(); }}
        />
      ))}
      <div className="row gap mt-10">
        <Chip3D tone="sort" icon="sortAsc" label={t('အငယ်မှ အကြီး')} selected={order === 'asc'} onClick={() => onOrder('asc')} />
        <Chip3D tone="sort" icon="sortDesc" label={t('အကြီးမှ အငယ်')} selected={order === 'desc'} onClick={() => onOrder('desc')} />
      </div>
    </QuerySheet>
  );
}

/* ---------------- engine ---------------- */

function QBar({
  bp,
  search = null,
  range = null,
  rangeInline = false,
  groups = [],
  advanced = null,
  sort = null,
  view = null,
  summary = null,
  tools = [],
  exportImport = null,
  primary = null,
  moreRows = null,
}) {
  const { t } = useI18n();
  const [sheet, setSheet] = useState(null);
  const [importModal, setImportModal] = useState(false);
  const closeSheet = () => setSheet(null);

  const desktop = bp === 'desktop' || bp === 'wide';
  const phone = bp === 'phone';
  const roomy = bp === 'wide';
  const iconOnly = !desktop;
  /* Report screens lead with the date cluster, so it stays visible on phones.
     List screens keep [search][filter][view][+Add][More] and fold the range away. */
  const rangeInBar = !!range && (search ? !phone : true);

  const visibleGroups = phone ? [] : groups.slice(0, MAX_VISIBLE_GROUPS);
  const foldedGroups = phone ? groups : groups.slice(MAX_VISIBLE_GROUPS);

  /* ---- chips ---- */
  const searchNode = search && (
    <div key="search" className="toolbar-search-group qbar-search">
      <SearchBox
        value={search.value}
        onChange={search.onChange}
        onSubmit={search.onSubmit}
        placeholder={search.placeholder || t('အမြန် ရှာဖွေပါ...')}
      />
      {!phone && <span className="qbar-search-fill" aria-hidden="true" />}
    </div>
  );

  const rangeChip = range && (
    <Chip3D
      key="range"
      tone="filter"
      icon="calendar"
      label={rangeSummary(range)}
      iconOnly={bp === 'tablet'}
      selected={range.preset === 'custom'}
      onClick={() => setSheet('range')}
      title={t('ရက်လွှာ ရွေးချယ်ရန်')}
    />
  );

  const rangeInlineNodes = range && rangeInline && !phone && (
    <span key="presets" className="qbar-presets">
      {presetsOf(range).map((p) => (
        <Chip3D
          key={p.key}
          tone="filter"
          icon={p.key === 'custom' ? 'calendar' : null}
          label={t(p.label)}
          iconOnly={p.key === 'custom' && !desktop}
          selected={range.preset === p.key}
          onClick={() => (p.key === 'custom' ? setSheet('range') : range.onPreset(p.key))}
          title={t(p.label)}
        />
      ))}
    </span>
  );

  const groupChips = visibleGroups.map((g) => (
    <Chip3D
      key={g.key}
      tone={g.tone || 'filter'}
      icon={g.icon || 'tag'}
      label={groupLabel(g)}
      iconOnly={iconOnly}
      selected={isActiveValue(g.value)}
      onClick={() => setSheet(`group:${g.key}`)}
      title={g.sheetTitle || g.label || groupLabel(g)}
    />
  ));

  const advancedCount = advanced ? (advanced.activeCount || 0) : 0;
  const advancedChip = advanced && (
    <Chip3D
      key="advanced"
      tone="filter"
      icon="filter"
      label={t('အသေးစိတ်')}
      iconOnly={!roomy}
      badge={advancedCount}
      selected={advancedCount > 0}
      onClick={() => setSheet('advanced')}
      title={t('အသေးစိတ်ရှာဖွေမှု')}
    />
  );

  const sortOptions = sort?.options || [];
  const currentSort = sortOptions.find((o) => o.value === sort?.value);
  const sortChip = sortOptions.length > 0 && !phone && (
    <Chip3D
      key="sort"
      tone="sort"
      icon={sort.order === 'asc' ? 'sortAsc' : 'sortDesc'}
      label={currentSort ? t(currentSort.label) : t('စီစဉ်ရန်')}
      iconOnly={iconOnly}
      onClick={() => setSheet('sort')}
      title={t('စီစဉ်ရန်')}
    />
  );

  const viewChip = view && (
    <Chip3D
      key="view"
      tone="view"
      icon={view.mode === 'grid' ? 'list' : 'grid'}
      selected={view.mode !== 'grid'}
      iconOnly={iconOnly}
      label={view.mode === 'grid' ? t('ဇယား') : t('ကတ်ကွက်')}
      onClick={() => view.onChange(view.mode === 'grid' ? 'table' : 'grid')}
      title={view.mode === 'grid' ? t('ဇယားကွက် မြင်ကွင်း') : t('ကတ်ကွက် မြင်ကွင်း')}
    />
  );

  const summaryChip = summary && !phone && (
    <SummaryChip
      key="summary"
      open={summary.open}
      onToggle={summary.onToggle}
      title={summary.label || t('အနှစ်ချုပ်')}
    />
  );

  const toolNodes = tools.map((tool) => (
    <button
      key={tool.key}
      type="button"
      className={`btn ${tool.tone && tool.tone !== 'ghost' ? `btn-${tool.tone}` : 'ghost'}`}
      onClick={tool.onClick}
      data-action={tool.dataAction}
      title={tool.label}
      aria-label={tool.label}
    >
      {tool.icon && <Icon name={tool.icon} size={16} />}
      <span className="lbl">{tool.label}</span>
      {tool.badge !== undefined && tool.badge !== null && tool.badge !== '' && (
        <span className="badge">{tool.badge}</span>
      )}
    </button>
  ));

  const exportChip = exportImport?.onExport && (
    <Chip3D
      tone="excel"
      icon="download"
      iconOnly={iconOnly}
      label={exportImport.exportLabel || 'Excel'}
      onClick={exportImport.onExport}
      title={`${t('ထုတ်ယူမည်')} (${exportImport.exportLabel || 'Excel'})`}
    />
  );

  /* Import is the rarest action on the row, so it keeps its More-sheet entry and
     only earns a chip when the bar has room for words as well. */
  const importChip = exportImport?.onImport && roomy && (
    <Chip3D
      tone="excel"
      icon="upload"
      iconOnly={iconOnly}
      label={t('တင်သွင်း')}
      onClick={() => setImportModal(true)}
      title={t('Excel မှ တင်သွင်းမည်')}
    />
  );

  const moreChip = (
    <Chip3D
      tone="more"
      icon="grid"
      iconOnly={!phone}
      label={phone ? t('ပိုမို') : undefined}
      onClick={() => setSheet('more')}
      title={t('ပိုမို ရွေးချယ်ရန်')}
    />
  );

  /* ---- More sheet: every control the row cannot show ---- */
  const moreSheet = (
    <QuerySheet title={t('ပိုမို ရွေးချယ်ရန်')} tone="more" icon="grid" onClose={closeSheet}>
      {range && !rangeInBar && (
        <SheetOption
          label={rangeSummary(range) || t('ရက်လွှာ ရွေးချယ်ရန်')}
          tone="filter"
          icon="calendar"
          selected={false}
          onClick={() => setSheet('range')}
        />
      )}
      {foldedGroups.map((g) => (
        <SheetOption
          key={g.key}
          label={groupLabel(g) || g.label}
          tone="filter"
          icon={g.icon || 'tag'}
          selected={false}
          onClick={() => setSheet(`group:${g.key}`)}
        />
      ))}
      {advanced && phone && (
        <SheetOption
          label={t('အသေးစိတ် ရှာဖွေ/စစ်ထုတ်ခြင်း')}
          tone="filter"
          icon="filter"
          count={advancedCount}
          selected={false}
          onClick={() => setSheet('advanced')}
        />
      )}
      {summary && phone && (
        <SheetOption
          label={summary.label || t('အနှစ်ချုပ်')}
          tone="summary"
          icon="chart"
          selected={summary.open}
          onClick={() => { summary.onToggle(); closeSheet(); }}
        />
      )}
      {sortOptions.length > 0 && (
        <SheetOption
          label={currentSort ? t(currentSort.label) : t('စီစဉ်ရန်')}
          tone="sort"
          icon={sort.order === 'asc' ? 'sortAsc' : 'sortDesc'}
          selected={false}
          onClick={() => setSheet('sort')}
        />
      )}
      {exportChip && phone && (
        <SheetOption
          label={`${exportImport.exportLabel || 'Excel'} ${t('သို့ ထုတ်ယူမည်')}`}
          tone="excel"
          icon="download"
          selected={false}
          onClick={() => { closeSheet(); exportImport.onExport(); }}
        />
      )}
      {exportImport?.onImport && (
        <SheetOption
          label={t('Excel မှ တင်သွင်းမည်')}
          tone="excel"
          icon="upload"
          selected={false}
          onClick={() => { closeSheet(); setImportModal(true); }}
        />
      )}
      {tools.map((tool) => (
        <SheetOption
          key={tool.key}
          label={tool.label}
          tone={tool.tone === 'export' ? 'excel' : 'more'}
          icon={tool.icon}
          count={typeof tool.badge === 'number' ? tool.badge : undefined}
          selected={false}
          onClick={() => { closeSheet(); tool.onClick(); }}
        />
      ))}
      {moreRows}
    </QuerySheet>
  );

  const sheets = {
    ...(range ? { range: <RangeSheet range={range} onClose={closeSheet} t={t} /> } : null),
    ...Object.fromEntries(
      groups.map((g) => [`group:${g.key}`, <GroupSheet group={g} onClose={closeSheet} t={t} />]),
    ),
    ...(advanced ? { advanced: <AdvancedSheet advanced={advanced} onClose={closeSheet} /> } : null),
    ...(sortOptions.length > 0 ? { sort: <SortSheet sort={sort} onClose={closeSheet} t={t} /> } : null),
    more: moreSheet,
  };

  const leftCluster = rangeInline && !phone
    ? [rangeInlineNodes, searchNode]
    : [searchNode, rangeInBar ? rangeChip : null];

  /* Action-only bars carry nothing on the left, so the row has room for the
     primary CTA label even at phone widths — they opt out of the label fold. */
  const sparse = !search && !range && !groups.length && !advanced && !sort && !view;

  return (
    <div className="data-toolbar-wrapper">
      <div className={`data-toolbar qbar${sparse ? ' qbar-sparse' : ''}`}>
        {leftCluster}
        {phone ? (
          <>
            {advancedChip}
            {viewChip}
            <span className="qbar-spacer" />
            {primary && <span className="qbar-add">{primary}</span>}
            {moreChip}
          </>
        ) : (
          <>
            {groupChips}
            {advancedChip}
            {sortChip}
            {viewChip}
            {summaryChip}
            <span className="qbar-spacer" />
            {tools.length > 0 && <span className="qbar-tools">{toolNodes}</span>}
            {exportChip}
            {importChip}
            {primary && <span className="qbar-add">{primary}</span>}
            {moreChip}
          </>
        )}
      </div>

      {sheet && sheets[sheet]}

      {importModal && exportImport?.onImport && (
        <ExcelImportModal
          onClose={() => setImportModal(false)}
          onImport={async (items) => {
            await exportImport.onImport(items);
            setImportModal(false);
          }}
          sampleTemplate={exportImport.sampleTemplate}
        />
      )}
    </div>
  );
}

/* ---------------- public: list / CRUD screens ---------------- */

export function DataTableToolbar({
  search,
  setSearch,
  onSubmit,
  searchPlaceholder,
  range,
  filterGroups,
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
  exportLabel,
  primaryAction,
  activeFilterCount = 0,
  secondaryTools = [],
  summary = null,
  moreRows = null,
}) {
  const { t } = useI18n();
  const bp = useToolbarBreakpoint();

  /* Bulk mode replaces the whole bar (never stacks under it). */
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

  /* categoryFilter is the first group so MenuAdmin keeps its existing shape. */
  const groups = [...(filterGroups || [])];
  if (categoryFilter) {
    groups.unshift({
      key: 'category',
      icon: 'tag',
      label: t('အမျိုးအစား'),
      sheetTitle: t('အမျိုးအစား ရွေးချယ်ရန်'),
      allLabel: t('အမျိုးအစား အားလုံး'),
      allValue: 'all',
      value: categoryFilter.value,
      onChange: categoryFilter.onChange,
      counts: categoryFilter.counts,
      totalCount: categoryFilter.counts ? undefined : totalCount,
      options: (categoryFilter.options || []).map((c) => ({
        value: c.id,
        label: t(c.name ?? c.label),
        count: categoryFilter.counts ? categoryFilter.counts(c.id) : undefined,
      })),
    });
  }

  const hasAdvanced = Boolean(setAdvancedFilters);

  return (
    <QBar
      bp={bp}
      search={setSearch ? { value: search, onChange: setSearch, onSubmit, placeholder: searchPlaceholder } : null}
      range={range}
      groups={groups}
      advanced={hasAdvanced ? {
        value: advancedFilters,
        onChange: setAdvancedFilters,
        options: filterOptions,
        activeCount: activeFilterCount,
        onReset: () => { if (setSearch) setSearch(''); if (setAdvancedFilters) setAdvancedFilters({}); },
      } : null}
      sort={sortOptions.length > 0 ? {
        options: sortOptions, value: sortField, order: sortOrder, onChange: setSortField, onOrder: setSortOrder,
      } : null}
      view={viewMode && setViewMode ? { mode: viewMode, onChange: setViewMode } : null}
      summary={summary}
      tools={secondaryTools}
      exportImport={(onExportExcel || onImportExcel) ? {
        onExport: onExportExcel, onImport: onImportExcel, exportLabel, sampleTemplate,
      } : null}
      primary={primaryAction}
      moreRows={moreRows}
    />
  );
}

/* ---------------- public: report / analytics screens ---------------- */

export function ReportToolbar({
  range,
  rangeInline = true,
  search,
  setSearch,
  onSubmit,
  searchPlaceholder,
  filterGroups,
  sortOptions,
  sortField,
  setSortField,
  sortOrder,
  setSortOrder,
  tools = [],
  exportLabel,
  onExportExcel,
  primaryAction,
  summary = null,
  moreRows = null,
}) {
  const bp = useToolbarBreakpoint();
  return (
    <QBar
      bp={bp}
      range={range}
      rangeInline={rangeInline}
      search={setSearch ? { value: search, onChange: setSearch, onSubmit, placeholder: searchPlaceholder } : null}
      groups={filterGroups || []}
      sort={sortOptions?.length ? { options: sortOptions, value: sortField, order: sortOrder, onChange: setSortField, onOrder: setSortOrder } : null}
      tools={tools}
      summary={summary}
      exportImport={onExportExcel ? { onExport: onExportExcel, exportLabel } : null}
      primary={primaryAction}
      moreRows={moreRows}
    />
  );
}

/* ---------------- public: action-only screens (dashboard, kitchen, settings) ---------------- */

export function ActionBar({ tools = [], primaryAction, summary = null, moreRows = null }) {
  const bp = useToolbarBreakpoint();
  return (
    <QBar
      bp={bp}
      tools={tools}
      summary={summary}
      primary={primaryAction}
      moreRows={moreRows}
    />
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

/* Append-page footer for server-paged lists. Sits below the rows, never in the toolbar. */
export function LoadMoreBar({ shown, total, loading = false, onLoadMore, label }) {
  const { t } = useI18n();
  if (!(Number(total) > Number(shown))) return null;
  return (
    <div className="loadmore-bar">
      <span className="loadmore-info">
        {t('ပြသထားသည် {shown} / {total}', { shown, total })}
        {label ? <span className="pagination-label"> · {label}</span> : null}
      </span>
      <button type="button" className="btn sm outline loadmore-btn" onClick={onLoadMore} disabled={loading}
        data-action="load-more">
        {loading ? t('တင်နေသည်…') : t('နောက်ထပ် ကြည့်မည်')}
        <Icon name={loading ? 'chevronUp' : 'chevronDown'} size={14} />
      </button>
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
