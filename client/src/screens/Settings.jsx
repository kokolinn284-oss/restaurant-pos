import React, { useEffect, useRef, useState } from 'react';
import { api, getToken, today } from '../api.js';
import { bleSupported, blePair, bleConnected, savedBle, printViaBluetooth } from '../ble.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal, Field, Empty, ConfirmDialog } from '../components/ui.jsx';

const ROLES = { owner: 'ပိုင်ရှင်', cashier: 'ကောင်တာ', waiter: 'စားပွဲထိုး' };

const PAGES = {
  shop: { title: 'ဆိုင် အချက်အလက်', subtitle: 'ဆိုင် အချက်အလက် နှင့် ဘောက်ချာ ဆက်တင်', icon: 'gear' },
  tables: { title: 'စားပွဲများ', subtitle: 'စားပွဲ နှင့် ဇုန် စီမံခန့်ခွဲမှု', icon: 'table' },
  staff: { title: 'ဝန်ထမ်း', subtitle: 'ဝန်ထမ်း အကောင့် နှင့် ရာထူး စီမံခန့်ခွဲမှု', icon: 'users' },
  printer: { title: 'ပရင့်တာ', subtitle: 'ပရင့်တာ ချိတ်ဆက်မှု ဆက်တင်', icon: 'print' }
};

export default function Settings({ section = 'shop', data, reload, showToast, onLogout }) {
  const { t } = useI18n();
  const [form, setForm] = useState({ ...data.settings });
  const [tableEdit, setTableEdit] = useState(null);
  const [pendingTable, setPendingTable] = useState(null);
  const [staffEdit, setStaffEdit] = useState(null);
  const [testing, setTesting] = useState(false);
  const [ble, setBle] = useState(() => savedBle());
  const [bleConn, setBleConn] = useState(false);
  const [bleBusy, setBleBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const logoInput = useRef(null);
  const page = PAGES[section] || PAGES.shop;
  const isBluetooth = (form.printer_mode || 'browser') === 'bluetooth';

  /* live connection badge while the Bluetooth block is on screen */
  useEffect(() => {
    if (!isBluetooth) return;
    const tick = () => setBleConn(bleConnected());
    tick();
    const iv = setInterval(tick, 1500);
    return () => clearInterval(iv);
  }, [isBluetooth]);

  const saveSettings = async () => {
    try {
      await api('/settings', { method: 'PATCH', body: JSON.stringify(form) });
      await reload();
      showToast(t('သိမ်းပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
  };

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

  const downloadBackup = async () => {
    setBackupBusy(true);
    try {
      const res = await fetch('/api/backup', { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!res.ok) {
        const detail = await res.json().catch(() => null);
        throw new Error(detail?.error || t('Backup မရယူနိုင်ပါ'));
      }
      const blob = await res.blob();
      // a truncated body or a JSON error page is a few dozen bytes, never a ledger
      if (blob.size < 1024) throw new Error(t('Backup ဖိုင် မပြည့်စုံပါ'));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `pos-backup-${today()}.db`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      showToast(t('ဒေတာ Backup ရယူပြီးပါပြီ'));
    } catch (e) { showToast(String(e?.message || e)); }
    setBackupBusy(false);
  };

  const onPickLogo = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) return showToast(t('PNG, JPG, WebP ပုံများကိုသာ တင်နိုင်ပါသည်'));
    if (file.size > 5 * 1024 * 1024) return showToast(t('ပုံအရွယ်အစား ၅ MB ထက် မကျော်ရပါ'));
    setLogoBusy(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(new Error(t('ပုံ ဖတ်ရန် မရနိုင်ပါ')));
        fr.readAsDataURL(file);
      });
      const { url } = await api('/upload', { method: 'POST', body: JSON.stringify({ data: dataUrl }) });
      setForm(f => ({ ...f, logo_url: url }));
      showToast(t('လိုဂို တင်ပြီး — သိမ်းမည် ကို နှိပ်ပါ'));
    } catch (err) { showToast(String(err?.message || err)); }
    setLogoBusy(false);
  };

  const pairBle = async () => {
    setBleBusy(true);
    try {
      await blePair();
      setBle(savedBle());
      setBleConn(true);
      showToast(t('ချိတ်ဆက်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
    setBleBusy(false);
  };

  const testPrint = async () => {
    setTesting(true);
    try {
      if (isBluetooth) await printViaBluetooth('/print/test');
      else await api('/print/test', { method: 'POST' });
      showToast(t('ပရင့်တာ စမ်းသပ်ပြီးပါပြီ'));
    } catch (e) {
      showToast(`${t('ပရင့် မအောင်မြင်ပါ')} — ${e.message}`);
    }
    setTesting(false);
  };

  return (
    <div className="stack">
      <div className="page-head inline">
        <div>
          <h2>{t(page.title)}</h2>
        </div>
        <div className="row gap">
          {section === 'shop' && <button className="btn" onClick={saveSettings}>{t('သိမ်းမည်')}</button>}
          {section === 'tables' && (
            <button className="btn" onClick={() => setTableEdit({ name: '', zone: 'အပြင်', seats: 4 })}>
              <Icon name="plus" size={16} /> {t('စားပွဲ အသစ်')}
            </button>
          )}
          {section === 'staff' && (
            <button className="btn" onClick={() => setStaffEdit({ name: '', pin: '', role: 'cashier', active: 1 })}>
              <Icon name="plus" size={16} /> {t('ဝန်ထမ်း အသစ်')}
            </button>
          )}
          {section === 'printer' && (
            <>
              {(form.printer_mode || 'browser') !== 'browser' && (
                <button className="btn ghost" disabled={testing} onClick={testPrint}>{testing ? '…' : t('စမ်းသပ် ပရင့်')}</button>
              )}
              <button className="btn" onClick={saveSettings}>{t('သိမ်းမည်')}</button>
            </>
          )}
        </div>
      </div>

      {section === 'shop' && (<>
        <section className="panel shop-hero">
          <div className={`logo-preview${form.logo_url ? ' is-custom' : ''}`} role="button" tabIndex={0}
            aria-label={t('ဆိုင် လိုဂို')} onClick={() => logoInput.current?.click()}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); logoInput.current?.click(); } }}>
            <img src={form.logo_url || '/icon.svg'} alt="" />
          </div>
          <div className="logo-meta">
            <div className="logo-title"><Icon name="image" size={16} /> {t('ဆိုင် လိုဂို')}</div>
            <p className="hint">{t('PNG, JPG, WebP · အများဆုံး ၅ MB · စတုရန်းပုံ အကြံပြု')}</p>
            <div className="row gap">
              <button className="btn ghost" disabled={logoBusy} onClick={() => logoInput.current?.click()}>
                <Icon name="upload" size={16} /> {logoBusy ? '…' : t(form.logo_url ? 'လိုဂို ပြောင်းမည်' : 'လိုဂို တင်မည်')}
              </button>
              {form.logo_url && (
                <button className="link-btn" onClick={() => setForm(f => ({ ...f, logo_url: '' }))}>{t('ဖယ်ရှားမည်')}</button>
              )}
            </div>
          </div>
          <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onPickLogo} />
        </section>

        <section className="panel settings-group">
          <div className="group-head"><Icon name="home" size={15} /> {t('ဆိုင် အမည်နှင့် လိပ်စာ')}</div>
          <div className="form-grid">
            <Field label={t('ဆိုင်အမည် (မြန်မာ)')}><input value={form.shop_name || ''} onChange={e => setForm({ ...form, shop_name: e.target.value })} /></Field>
            <Field label={t('ဆိုင်အမည် (English)')}><input value={form.shop_name_en || ''} onChange={e => setForm({ ...form, shop_name_en: e.target.value })} /></Field>
            <Field label={t('လိပ်စာ')}><input value={form.address || ''} onChange={e => setForm({ ...form, address: e.target.value })} /></Field>
            <Field label={t('ဖုန်း')}><input value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} /></Field>
          </div>
        </section>

        <section className="panel settings-group">
          <div className="group-head"><Icon name="cash" size={15} /> {t('အခွန်နှင့် ဝန်ဆောင်ခ')}</div>
          <div className="form-grid">
            <Field label={t('အခွန် %')}><input type="number" value={form.tax_rate || 0} onChange={e => setForm({ ...form, tax_rate: e.target.value })} /></Field>
            <Field label={t('ဝန်ဆောင်ခ %')}><input type="number" value={form.service_rate || 0} onChange={e => setForm({ ...form, service_rate: e.target.value })} /></Field>
            <Field label={t('လျှော့ငွေ အများဆုံး %')} hint={t('ဒီရာခိုင်နှုန်းကျော် လျှော့ရင် ဆိုင်ရှင် PIN လိုမည် (ဆိုင်ရှင် ကိုယ်တိုင် လျှော့ရင် ကန့်သတ်မရှိ)')}>
              <input type="number" min="0" max="100" value={form.max_discount_pct ?? 10} onChange={e => setForm({ ...form, max_discount_pct: e.target.value })} />
            </Field>
          </div>
        </section>

        <section className="panel settings-group">
          <div className="group-head"><Icon name="spark" size={15} /> {t('အမှတ်စု အစီအစဉ်')}</div>
          <div className="form-grid">
            <Field label={t('အမှတ် — ၁,၀၀၀ ကျပ်လျှင်')}><input type="number" value={form.points_per_1000 || 1} onChange={e => setForm({ ...form, points_per_1000: e.target.value })} /></Field>
            <Field label={t('အမှတ် ၁ ခု လဲလှယ်နှုန်း (ကျပ်)')} hint={t('ငွေရှင်းချိန် အမှတ်သုံးလျှင် ၁ မှတ် = ဤကျပ်ငွေ')}>
              <input type="number" min="0" value={form.point_value ?? 1} onChange={e => setForm({ ...form, point_value: e.target.value })} />
            </Field>
          </div>
        </section>

        <section className="panel settings-group">
          <div className="group-head"><Icon name="receipt" size={15} /> {t('ဘောက်ချာ')}</div>
          <div className="form-grid">
            <Field label={t('ဘောက်ချာ အောက်ခြေ စာသား')}><input value={form.footer || ''} onChange={e => setForm({ ...form, footer: e.target.value })} /></Field>
          </div>
        </section>

        <section className="panel">
          <div className="panel-actions">
            <button className="btn danger" onClick={onLogout}><Icon name="logout" size={16} /> {t('အကောင့် ထွက်')}</button>
            <button className="btn ghost" disabled={backupBusy} onClick={downloadBackup}><Icon name="box" size={16} /> {backupBusy ? '…' : t('ဒေတာ Backup ရယူ')}</button>
          </div>
          <p className="hint mt-12">
            {t('Backup ဖိုင် (.db) ကို ဖုန်း/ကွန်ပြူတာထဲ သိမ်းထားပါ။ ဟင်းပုံများသည် uploads ဖိုဒါထဲမှာသာ ရှိတဲ့အတွက် .db နဲ့အတူ ကူးထားပါ။ နေ့စဉ် အလိုအလျောက် backup ကို backups ဖိုဒါထဲ သိမ်းပေးထားပါတယ်။')}
          </p>
        </section>
      </>)}

      {section === 'tables' && (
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
      )}

      {section === 'staff' && (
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
      )}

      {section === 'printer' && (
        <section className="panel">
          <div className="form-grid">
            <Field label={t('ပရင့်တာ ပုံစံ')} hint={t('မြန်မာစာ အတွက် Windows ပရင့်တာ ကို အကြံပြုသည်')}>
              <select value={form.printer_mode || 'browser'} onChange={e => setForm({ ...form, printer_mode: e.target.value })}>
                <option value="browser">{t('ဘရောက်ဇာ ပရင့်')}</option>
                <option value="network">{t('ကွန်ရက် (ESC/POS)')}</option>
                <option value="windows">{t('Windows ပရင့်တာ')}</option>
                <option value="bluetooth">{t('Bluetooth ပရင့်တာ')}</option>
              </select>
            </Field>
            {(form.printer_mode || 'browser') === 'network' && (<>
              <Field label={t('ပရင့်တာ IP')}><input value={form.printer_host || ''} onChange={e => setForm({ ...form, printer_host: e.target.value })} placeholder="192.168.1.50" /></Field>
              <Field label={t('ပို့တ်')}><input value={form.printer_port || '9100'} onChange={e => setForm({ ...form, printer_port: e.target.value })} placeholder="9100" /></Field>
            </>)}
            {(form.printer_mode || 'browser') === 'windows' && (
              <Field label={t('Windows ပရင့်တာ အမည်')}><input value={form.printer_name || ''} onChange={e => setForm({ ...form, printer_name: e.target.value })} placeholder="XP-80C" /></Field>
            )}
          </div>
          {isBluetooth && (
            <div className="mt-12">
              <div className="row gap" style={{ marginBottom: 8 }}>
                <button className="btn ghost" disabled={bleBusy || !bleSupported()} onClick={pairBle}>
                  <Icon name="print" size={16} /> {bleBusy ? '…' : t('Bluetooth ချိတ်ဆက်မည်')}
                </button>
                {ble && <span className={`badge ${bleConn ? 'ok' : 'bad'}`}>{bleConn ? t('ချိတ်ဆက်ပြီး') : t('မချိတ်ရသေးပါ')}</span>}
                {ble && <span className="muted">{ble.name}</span>}
              </div>
              <p className="hint">
                {bleSupported()
                  ? t('Bluetooth ပရင့်တာ ချိတ်ဆက်ရန် အောက်ကခလုတ်နှိပ်ပါ။ ပထမဆုံး ပရင့်ထုတ်ချိန်တွင်လည်း အလိုအလျောက် ချိတ်ဆက်ပေးပါမည်။ Classic Bluetooth (SPP) ပရင့်တာများ မရပါ။')
                  : t('ဒီဘရောက်ဇာတွင် Bluetooth မရှိပါ — Chrome/Edge ဖြင့်ဖွင့်ပါ')}
              </p>
            </div>
          )}
          <div className="printer-help">
            <div><strong>{t('ဘရောက်ဇာ ပရင့်')}</strong><span>{t('ချိတ်ဆက်ထားသော ပရင့်တာ မလိုပါ — dialog မှ ရွေးပါ')}</span></div>
            <div><strong>{t('ကွန်ရက် (ESC/POS)')}</strong><span>{t('တူညီသော Wi-Fi ပေါ်ရှိ ပရင့်တာ IP ထည့်ပါ')}</span></div>
            <div><strong>{t('Windows ပရင့်တာ')}</strong><span>{t('ဆာဗာ ကွန်ပျူတာတွင် ချိတ်ထားသော ပရင့်တာ အမည်')}</span></div>
            <div><strong>{t('Bluetooth ပရင့်တာ')}</strong><span>{t('Chrome/Edge မှ Bluetooth (BLE) ပရင့်တာ တိုက်ရိုက်ချိတ်ဆက်ပါ')}</span></div>
          </div>
        </section>
      )}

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
