import React, { useEffect, useRef, useState } from 'react';
import { api, getToken, today } from '../api.js';
import { makePwaIcons } from '../imageCompress.js';
import { useI18n } from '../i18n.jsx';
import { ActionBar } from '../components/DataTableToolbar.jsx';
import { Icon, Field } from '../components/ui.jsx';

/* ဆိုင် အချက်အလက် — shop profile, tax/service, loyalty points, receipt footer,
   logo upload, backup download and logout. */

export default function SettingsShop({ data, reload, showToast, onLogout }) {
  const { t } = useI18n();
  const [form, setForm] = useState({ ...data.settings });
  const [backupBusy, setBackupBusy] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const logoInput = useRef(null);
  const healed = useRef(false);

  const saveSettings = async () => {
    try {
      await api('/settings', { method: 'PATCH', body: JSON.stringify(form) });
      await reload();
      showToast(t('သိမ်းပြီးပါပြီ'));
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
      let version = '';
      try {
        const icons = await makePwaIcons(file);
        const r = await api('/settings/pwa-icons', { method: 'POST', body: JSON.stringify(icons) });
        version = r.version || '';
      } catch { /* icon raster is best-effort — the logo itself still saves */ }
      setForm(f => ({ ...f, logo_url: url, ...(version ? { pwa_icon_version: version } : {}) }));
      showToast(t('လိုဂို တင်ပြီး — သိမ်းမည် ကို နှိပ်ပါ'));
    } catch (err) { showToast(String(err?.message || err)); }
    setLogoBusy(false);
  };

  /* A logo uploaded before this feature shipped has no square install PNG on the
     server, so the manifest keeps falling back to the generic app icon. Rebuild it
     from the saved logo_url: the image is same-origin, so a canvas can rasterize it
     without a new file pick. Shared by the manual button and the one-time auto-heal. */
  const buildIconsFromLogo = async (logoUrl) => {
    const res = await fetch(logoUrl);
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !/^image\//.test(ct)) throw new Error(t('လိုဂိုပုံကို မဖတ်နိုင်ပါ'));
    const icons = await makePwaIcons(await res.blob());
    const r = await api('/settings/pwa-icons', { method: 'POST', body: JSON.stringify(icons) });
    return r.version || '';
  };

  const regenIcons = async () => {
    if (!form.logo_url) return showToast(t('အရင်ဆုံး ဆိုင် လိုဂို တင်ပါ'));
    setLogoBusy(true);
    try {
      const version = await buildIconsFromLogo(form.logo_url);
      setForm(f => ({ ...f, pwa_icon_version: version }));
      await reload();
      showToast(version
        ? t('Install icon ပြန်ဖန်တီးပြီး — ဖုန်းမှာ app ကို ဖျက်ပြန်တင်ရင် လိုဂိုပေါ်မယ်')
        : t('Install icon ဖန်တီး၍ မရပါ'));
    } catch (e) { showToast(String(e?.message || e)); }
    setLogoBusy(false);
  };

  /* Self-heal the install icon the first time Shop settings opens with a saved logo
     but no generated PNGs (the pre-feature case). Runs once per mount; the manual
     button remains for re-picking the same logo file. */
  useEffect(() => {
    if (healed.current) return;
    const s = data.settings || {};
    if (s.logo_url && !s.pwa_icon_version) {
      healed.current = true;
      buildIconsFromLogo(s.logo_url).then((v) => { if (v) reload(); }).catch(() => {});
    }
  }, [data]);

  return (
    <div className="stack">
      <div className="page-head inline">
        <div>
          <h2>{t('ဆိုင် အချက်အလက်')}</h2>
        </div>
      </div>

      <ActionBar primaryAction={<button type="button" className="btn btn-add" onClick={saveSettings}><Icon name="check" size={15} /> <span className="lbl">{t('သိမ်းမည်')}</span></button>} />

      <section className="panel shop-hero">
        <div className={`logo-preview${form.logo_url ? ' is-custom' : ''}`} role="button" tabIndex={0}
          aria-label={t('ဆိုင် လိုဂို')} onClick={() => logoInput.current?.click()}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); logoInput.current?.click(); } }}>
          <img src={form.logo_url || '/icon.svg'} alt="" />
        </div>
        <div className="logo-meta">
          <div className="logo-title"><Icon name="image" size={16} /> {t('ဆိုင် လိုဂို')}</div>
          <p className="hint">{t('PNG, JPG, WebP · အများဆုံး ၅ MB · စတုရန်းပုံ အကြံပြု')}</p>
          <p className="hint">{t('App အဖြစ် တင်ထားပြီးသား ဖုန်းများတွင် ပုံအသစ် မြင်ရန် Home screen app ကို ဖျက်ပြန်တင်ရန် (သို့) ဘရောက်ဇာက icon ကို အလိုအလျောက် ပြောင်းလည်လာသည်အထိ စောင့်ရနိုင်ပါသည်')}</p>
          <div className="row gap">
            <button className="btn ghost" disabled={logoBusy} onClick={() => logoInput.current?.click()}>
              <Icon name="upload" size={16} /> {logoBusy ? '…' : t(form.logo_url ? 'လိုဂို ပြောင်းမည်' : 'လိုဂို တင်မည်')}
            </button>
            {form.logo_url && (
              <button className="btn ghost" disabled={logoBusy} onClick={regenIcons}>
                <Icon name="refresh" size={16} /> {logoBusy ? '…' : t('Install icon ပြန်ဖန်တီးမည်')}
              </button>
            )}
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
    </div>
  );
}
