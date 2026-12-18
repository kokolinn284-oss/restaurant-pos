import React, { useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { ActionBar } from '../components/DataTableToolbar.jsx';
import { Icon, Modal, Field, Empty } from '../components/ui.jsx';

/* ဝန်ထမ်း — staff accounts, roles, PINs and active status. */

const ROLES = { owner: 'ပိုင်ရှင်', cashier: 'ကောင်တာ', waiter: 'စားပွဲထိုး' };

export default function SettingsStaff({ data, reload, showToast }) {
  const { t } = useI18n();
  const [staffEdit, setStaffEdit] = useState(null);

  const saveStaff = async () => {
    try {
      if (!staffEdit.name) return showToast(t('အမည် ထည့်ပါ'));
      if (!staffEdit.id && !staffEdit.pin) return showToast(t('PIN ထည့်ပါ'));
      if (staffEdit.pin && !/^\d{4}$/.test(String(staffEdit.pin))) return showToast(t('PIN သည် ဂဏန်း ၄ လုံး ဖြစ်ရပါမည်'));
      const payload = { name: staffEdit.name, role: staffEdit.role, active: staffEdit.active ? 1 : 0 };
      if (staffEdit.pin) payload.pin = String(staffEdit.pin);
      if (staffEdit.id) await api(`/staff/${staffEdit.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      else await api('/staff', { method: 'POST', body: JSON.stringify(payload) });
      setStaffEdit(null);
      await reload();
    } catch (e) { showToast(e.message); }
  };

  return (
    <div className="stack">
      <div className="page-head inline">
        <div>
          <h2>{t('ဝန်ထမ်း')}</h2>
        </div>
      </div>

      <ActionBar primaryAction={<button type="button" className="btn btn-add" data-action="add-staff" onClick={() => setStaffEdit({ name: '', pin: '', role: 'cashier', active: 1 })}><Icon name="plus" size={15} /> <span className="lbl">{t('ဝန်ထမ်း အသစ်')}</span></button>} />

      <section className="panel">
        <div className="panel-head"><h3><Icon name="users" size={16} /> {t('ဝန်ထမ်း စီမံ')}</h3></div>
        <div className="list">
          {data.staff.length === 0 ? <Empty text={t('ဒေတာ မရှိပါ')} /> : data.staff.map(s => (
            <div className="list-row static" key={s.id}>
              <div className="grow">
                <strong>{s.name}</strong>
                <small className="muted">{t(ROLES[s.role] || s.role)} · PIN ••••</small>
              </div>
              <span className={`badge ${s.active ? 'ok' : 'bad'}`}>{s.active ? t('အလုပ်လုပ်') : t('ပိတ်ထားသည်')}</span>
              <button className="icon-btn act-edit" onClick={() => setStaffEdit({ ...s })} aria-label={t('ပြင်')} title={t('ပြင်')}>
                <Icon name="edit" size={15} />
              </button>
            </div>
          ))}
        </div>
      </section>

      {staffEdit && (
        <Modal title={staffEdit.id ? t('ဝန်ထမ်း ပြင်') : t('ဝန်ထမ်း အသစ်')} onClose={() => setStaffEdit(null)} footer={<>
          <button className="btn ghost" onClick={() => setStaffEdit(null)}>{t('မလုပ်တော့')}</button>
          <button className="btn" onClick={saveStaff}>{t('သိမ်းမည်')}</button>
        </>}>
          <Field label={t('အမည်')}><input value={staffEdit.name} onChange={e => setStaffEdit({ ...staffEdit, name: e.target.value })} /></Field>
          <Field label={t('PIN (၄ လုံး)')} hint={staffEdit.id ? t('မပြောင်းလိုလျှင် ဗလာထားပါ') : ''}>
            <input type="password" inputMode="numeric" autoComplete="off" value={staffEdit.pin ?? ''} maxLength={4}
              onChange={e => setStaffEdit({ ...staffEdit, pin: e.target.value.replace(/\D/g, '').slice(0, 4) })} />
          </Field>
          <Field label={t('ရာထူး')}>
            <select value={staffEdit.role} onChange={e => setStaffEdit({ ...staffEdit, role: e.target.value })}>
              <option value="owner">{t('ပိုင်ရှင်')}</option>
              <option value="cashier">{t('ကောင်တာ')}</option>
              <option value="waiter">{t('စားပွဲထိုး')}</option>
            </select>
          </Field>
          {staffEdit.id && (
            <Field label={t('အခြေအနေ')}>
              <select value={staffEdit.active ? 1 : 0} onChange={e => setStaffEdit({ ...staffEdit, active: Number(e.target.value) })}>
                <option value={1}>{t('အလုပ်လုပ်')}</option>
                <option value={0}>{t('ပိတ်ထားသည်')}</option>
              </select>
            </Field>
          )}
        </Modal>
      )}
    </div>
  );
}
