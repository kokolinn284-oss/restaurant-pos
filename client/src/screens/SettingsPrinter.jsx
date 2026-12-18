import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { bleSupported, blePair, bleConnected, savedBle, printViaBluetooth } from '../ble.js';
import { useI18n } from '../i18n.jsx';
import { ActionBar } from '../components/DataTableToolbar.jsx';
import { Icon, Field } from '../components/ui.jsx';

/* ပရင့်တာ — printer mode (browser / network ESC-POS / Windows / Bluetooth)
   and test print. */

export default function SettingsPrinter({ data, reload, showToast }) {
  const { t } = useI18n();
  const [form, setForm] = useState({ ...data.settings });
  const [testing, setTesting] = useState(false);
  const [ble, setBle] = useState(() => savedBle());
  const [bleConn, setBleConn] = useState(false);
  const [bleBusy, setBleBusy] = useState(false);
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
          <h2>{t('ပရင့်တာ')}</h2>
        </div>
      </div>

      <ActionBar
        tools={(form.printer_mode || 'browser') !== 'browser'
          ? [{ key: 'test', icon: 'print', label: testing ? '…' : t('စမ်းသပ် ပရင့်'), onClick: testPrint }]
          : []}
        primaryAction={<button type="button" className="btn btn-add" onClick={saveSettings}><Icon name="check" size={15} /> <span className="lbl">{t('သိမ်းမည်')}</span></button>}
      />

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
    </div>
  );
}
