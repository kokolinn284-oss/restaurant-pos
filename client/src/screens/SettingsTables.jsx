import React, { useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { ActionBar } from '../components/DataTableToolbar.jsx';
import { Icon, Modal, Field, Empty, ConfirmDialog } from '../components/ui.jsx';

/* စားပွဲများ — dining table and zone management. */

export default function SettingsTables({ data, reload, showToast }) {
  const { t } = useI18n();
  const [tableEdit, setTableEdit] = useState(null);
  const [pendingTable, setPendingTable] = useState(null);

  const saveTable = async () => {
    try {
      const payload = { name: tableEdit.name, zone: tableEdit.zone, seats: Number(tableEdit.seats) || 4 };
      if (tableEdit.id) await api(`/tables/${tableEdit.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      else await api('/tables', { method: 'POST', body: JSON.stringify(payload) });
      setTableEdit(null);
      await reload();
    } catch (e) { showToast(e.message); }
  };

  const delTable = async (tb) => {
    setPendingTable(null);
    try {
      await api(`/tables/${tb.id}`, { method: 'DELETE' });
      await reload();
    } catch (e) { showToast(e.message); }
  };

  return (
    <div className="stack">
      <div className="page-head inline">
        <div>
          <h2>{t('စားပွဲများ')}</h2>
        </div>
      </div>

      <ActionBar primaryAction={<button type="button" className="btn btn-add" data-action="add-table" onClick={() => setTableEdit({ name: '', zone: 'အပြင်', seats: 4 })}><Icon name="plus" size={15} /> <span className="lbl">{t('စားပွဲ အသစ်')}</span></button>} />

      <section className="panel">
        <div className="panel-head"><h3><Icon name="table" size={16} /> {t('စားပွဲ စီမံ')}</h3></div>
        <div className="list">
          {data.tables.length === 0 ? <Empty text={t('ဒေတာ မရှိပါ')} /> : data.tables.map(tb => (
            <div className="list-row static" key={tb.id}>
              <div className="grow">
                <strong>{tb.name}</strong>
                <small className="muted">{t(tb.zone)} · {tb.seats} {t('ထိုင်ခုံ')}</small>
              </div>
              <button className="icon-btn act-edit" onClick={() => setTableEdit({ ...tb })} aria-label={t('ပြင်')} title={t('ပြင်')}>
                <Icon name="edit" size={15} />
              </button>
              <button className="icon-btn act-delete" onClick={() => setPendingTable(tb)} aria-label={t('ဖျက်')} title={t('ဖျက်')}>
                <Icon name="trash" size={15} />
              </button>
            </div>
          ))}
        </div>
      </section>

      {pendingTable && (
        <ConfirmDialog
          title={t('စားပွဲ ဖျက်မည်')}
          message={t('ဖျက်မှာ သေချာပါသလား?')}
          detail={<strong>{pendingTable.name}</strong>}
          confirmLabel={t('ဖျက်')}
          onConfirm={() => delTable(pendingTable)}
          onCancel={() => setPendingTable(null)}
        />
      )}

      {tableEdit && (
        <Modal title={tableEdit.id ? t('စားပွဲ ပြင်') : t('စားပွဲ အသစ်')} onClose={() => setTableEdit(null)} footer={<>
          <button className="btn ghost" onClick={() => setTableEdit(null)}>{t('မလုပ်တော့')}</button>
          <button className="btn" onClick={saveTable}>{t('သိမ်းမည်')}</button>
        </>}>
          <Field label={t('အမည်')}><input value={tableEdit.name} onChange={e => setTableEdit({ ...tableEdit, name: e.target.value })} /></Field>
          <Field label={t('ဇုန်')}><input value={tableEdit.zone} onChange={e => setTableEdit({ ...tableEdit, zone: e.target.value })} /></Field>
          <Field label={t('ထိုင်ခုံ')}><input type="number" value={tableEdit.seats} onChange={e => setTableEdit({ ...tableEdit, seats: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  );
}
