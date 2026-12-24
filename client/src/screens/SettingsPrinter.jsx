import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { bleSupported, blePair, bleForget, bleConnected, bleStatus, onBleChange, savedBle, printReceiptViaBluetooth } from '../ble.js';
import { printReceiptViaNetwork } from '../receiptImage.js';
import { useI18n } from '../i18n.jsx';
import { ActionBar } from '../components/DataTableToolbar.jsx';
import { Icon, Modal } from '../components/ui.jsx';
import Receipt from '../components/Receipt.jsx';
import { sampleOrder, downloadSampleReceipt, SAMPLE_TABLE } from '../receipt.js';
import { ROWS, rowSummary, ConnectionPane, ChoicesPane, TextPane } from './SettingsPrinterPanes.jsx';

/* ပရင့်တာ — 2-column studio: setting rows on the left open one modal at a
   time, the right column is the real Receipt component rendered from draft
   settings. Only changed keys are PATCHed, test-printed and sent over BLE. */

export default function SettingsPrinter({ data, reload, showToast, go }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() => ({ ...data.settings }));
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [ble, setBle] = useState(() => savedBle());
  const [bleConn, setBleConn] = useState(false);
  const [bleState, setBleState] = useState('idle');
  const [bleBusy, setBleBusy] = useState(false);
  const mode = draft.printer_mode || 'browser';

  /* live connection badge whenever Bluetooth mode is selected — ble.js emits on
     every connect/disconnect/retry transition, so the badge needs no polling */
  useEffect(() => {
    if (mode !== 'bluetooth') return undefined;
    const sync = () => {
      setBleConn(bleConnected());
      setBleState(bleStatus());
      setBle(savedBle());
    };
    sync();
    return onBleChange(sync);
  }, [mode]);

  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));

  const changed = useMemo(() => {
    const out = {};
    for (const [k, v] of Object.entries(draft)) {
      if (k === 'role_permissions') continue;
      const cur = v == null ? '' : String(v);
      if (cur !== String(data.settings[k] ?? '')) out[k] = cur;
    }
    return out;
  }, [draft, data.settings]);
  const dirtyCount = Object.keys(changed).length;

  const sample = useMemo(() => sampleOrder(draft), [draft.tax_rate, draft.service_rate]);

  const closePane = () => setEditing(null);

  const saveSettings = async () => {
    if (!dirtyCount || saving) return;
    setSaving(true);
    try {
      await api('/settings', { method: 'PATCH', body: JSON.stringify(changed) });
      await reload();
      showToast(t('သိမ်းပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
    setSaving(false);
  };

  const pairBle = async () => {
    setBleBusy(true);
    try {
      await blePair();
      setBle(savedBle());
      showToast(t('ချိတ်ဆက်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
    setBleBusy(false);
  };

  const forgetBle = async () => {
    if (bleBusy) return;
    setBleBusy(true);
    try {
      await bleForget();
      setBle(null);
      showToast(t('ဖြုတ်ပြီးပါပြီ'));
    } catch (e) { showToast(e.message); }
    setBleBusy(false);
  };

  const testPrint = async () => {
    if (testing) return;
    setTesting(true);
    try {
      if (mode === 'bluetooth') {
        await printReceiptViaBluetooth(sample, draft, t);
        setBle(savedBle());
      } else if (mode === 'network') {
        await printReceiptViaNetwork({ url: '/print/test', body: { options: changed }, order: sample, settings: draft, t });
      } else {
        await api('/print/test', { method: 'POST', body: JSON.stringify({ options: changed }) });
      }
      showToast(t('ပရင့်တာ စမ်းသပ်ပြီးပါပြီ'));
    } catch (e) {
      showToast(`${t('ပရင့် မအောင်မြင်ပါ')} — ${e.message}`);
    }
    setTesting(false);
  };

  const downloadSample = () => downloadSampleReceipt(draft);

  const current = editing ? ROWS.find((r) => r.key === editing) : null;

  return (
    <div className="stack">
      <div className="page-head inline">
        <div>
          <h2>{t('ပရင့်တာ')}</h2>
        </div>
      </div>

      <ActionBar
        tools={[
          ...(mode !== 'browser'
            ? [{ key: 'test', icon: 'print', label: testing ? '…' : t('စမ်းသပ် ပရင့်'), dataAction: 'test-print', onClick: testPrint }]
            : []),
          { key: 'sample', icon: 'download', label: t('နမူနာ ဘောက်ချာ ဒေါင်းလုဒ်'), dataAction: 'download-sample', onClick: downloadSample },
        ]}
        primaryAction={(
          <button type="button" className="btn btn-add" onClick={saveSettings} disabled={!dirtyCount || saving}>
            <Icon name="check" size={15} /> <span className="lbl">{t('သိမ်းမည်')}</span>
            {dirtyCount > 0 && <span className="badge">{dirtyCount}</span>}
          </button>
        )}
      />

      <div className="two-col printer-studio">
        <div className="stack">
          <div className="list">
            {ROWS.map((r) => (
              <button key={r.key} type="button" className="list-row pref-row" data-pref={r.key} onClick={() => setEditing(r.key)}>
                <span className={`pref-ico ${r.tint}`.trim()}><Icon name={r.icon} size={19} /></span>
                <span className="grow">
                  <strong>{t(r.title)}</strong>
                  <small className="muted">{rowSummary(r.key, draft, t, ble)}</small>
                </span>
                <span className="pref-chev"><Icon name="chevronRight" size={18} /></span>
              </button>
            ))}
          </div>

          <div className="printer-help">
            <div><strong>{t('ဘရောက်ဇာ ပရင့်')}</strong><span>{t('ချိတ်ဆက်ထားသော ပရင့်တာ မလိုပါ — dialog မှ ရွေးပါ')}</span></div>
            <div><strong>{t('ကွန်ရက် (ESC/POS)')}</strong><span>{t('တူညီသော Wi-Fi ပေါ်ရှိ ပရင့်တာ IP ထည့်ပါ')}</span></div>
            <div><strong>{t('Windows ပရင့်တာ')}</strong><span>{t('ဆာဗာ ကွန်ပျူတာတွင် ချိတ်ထားသော ပရင့်တာ အမည်')}</span></div>
            <div><strong>{t('Bluetooth ပရင့်တာ')}</strong><span>{t('Chrome/Edge မှ Bluetooth (BLE) ပရင့်တာ တိုက်ရိုက်ချိတ်ဆက်ပါ')}</span></div>
          </div>
        </div>

        <section className="panel pos-preview">
          <div className="panel-head">
            <h3>{t('နမူနာ ဘောက်ချာ')}</h3>
            {dirtyCount > 0 && <span className="badge amber">{t('မသိမ်းရသေး')} · {dirtyCount}</span>}
          </div>
          <div className="pos-preview-scroll">
            <Receipt order={sample} settings={draft} tableName={SAMPLE_TABLE} />
          </div>
          <p className="hint pos-preview-hint">{t('ဒေါင်းလုဒ် text ဖိုင်သည် ဘောက်ချာ စာသားအတိုင်း — ကွန်ရက်/Bluetooth တွင် raster ပုံအဖြစ် ပို့သည်။ ဖောင့်အရွယ်၊ အမှောင်၊ လိုဂိုကို text ဖိုင်တွင် မမြင်ရပါ')}</p>
        </section>
      </div>

      {current && (
        <Modal
          title={t(current.title)}
          onClose={closePane}
          footer={<>
            {editing === 'conn' && mode !== 'browser' && (
              <button type="button" className="btn ghost" disabled={testing} onClick={testPrint}>
                <Icon name="print" size={16} /> {testing ? '…' : t('စမ်းသပ် ပရင့်')}
              </button>
            )}
            <button type="button" className="btn ghost" onClick={closePane}>{t('ပိတ်')}</button>
          </>}
        >
          {editing === 'conn' && (
            <ConnectionPane draft={draft} set={set} t={t} ble={ble} bleConn={bleConn} bleState={bleState} bleBusy={bleBusy} onPair={pairBle} onForget={forgetBle} />
          )}
          {(editing === 'paper' || editing === 'tpl' || editing === 'type') && (
            <ChoicesPane kind={editing} draft={draft} set={set} t={t} />
          )}
          {(editing === 'head' || editing === 'foot') && (
            <TextPane kind={editing} draft={draft} set={set} t={t}
              onOpenShop={() => { closePane(); go?.('settings'); }} />
          )}
        </Modal>
      )}
    </div>
  );
}
