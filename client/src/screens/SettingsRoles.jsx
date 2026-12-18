import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Empty, ConfirmDialog } from '../components/ui.jsx';

const ACTION_KEYS = [
  { key: 'view', label: 'ကြည့်ရှု', tone: 'blue' },
  { key: 'add', label: 'အသစ်ထည့်', tone: 'emerald' },
  { key: 'edit', label: 'ပြင်ဆင်', tone: 'amber' },
  { key: 'delete', label: 'ဖျက်', tone: 'rose' }
];

const ROLE_TABS = [
  { key: 'cashier', label: 'ကောင်တာ', desc: 'နေ့စဉ် အရောင်း၊ အဆိုင်းနှင့် စတော့ ကိုင်တွယ်သူ' },
  { key: 'waiter', label: 'စားပွဲထိုး', desc: 'စားပွဲဖွင့်ခြင်းနှင့် မီးဖိုချောင် အော်ဒါပို့သူ' }
];

const GROUP_LABELS = {
  work: 'အလုပ်ခွင်',
  menu_cust: 'မီနူးနှင့် ဖောက်သည်',
  stock: 'စတော့နှင့် အဝယ်',
  books: 'အရောင်းနှင့် စာရင်း',
  system: 'ဆက်တင်'
};

export default function SettingsRoles({ data, reload, showToast }) {
  const { t } = useI18n();
  const [role, setRole] = useState('cashier');
  const [modules, setModules] = useState([]);
  const [perms, setPerms] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const isOwner = data?.me?.role === 'owner';

  const load = async () => {
    setLoading(true);
    try {
      const res = await api('/role-permissions');
      setModules(res.modules || []);
      setPerms(res.permissions || {});
      setDirty(false);
    } catch (e) {
      showToast?.(e.message || t('မဖတ်ရနိုင်ပါ'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOwner) load();
    else setLoading(false);
  }, [isOwner]);

  if (!isOwner) {
    return (
      <div className="stack">
        <Empty text={t('ဆိုင်ရှင်သာ ကြည့်ရှုနိုင်ပါသည်')} />
      </div>
    );
  }

  const currentMatrix = perms?.[role] || {};

  const toggle = (modKey, actKey) => {
    setPerms((prev) => {
      const nextRole = { ...(prev?.[role] || {}) };
      const cur = { ...(nextRole[modKey] || { view: false, add: false, edit: false, delete: false }) };
      const nextVal = !cur[actKey];
      cur[actKey] = nextVal;
      // Turning off View also turns off Add/Edit/Delete; turning on Add/Edit/Delete ensures View is on
      if (actKey === 'view' && !nextVal) {
        cur.add = false;
        cur.edit = false;
        cur.delete = false;
      } else if (actKey !== 'view' && nextVal) {
        cur.view = true;
      }
      nextRole[modKey] = cur;
      return { ...prev, [role]: nextRole };
    });
    setDirty(true);
  };

  const toggleRowAll = (modKey) => {
    const cur = currentMatrix[modKey] || {};
    const allOn = ACTION_KEYS.every((a) => Boolean(cur[a.key]));
    setPerms((prev) => ({
      ...prev,
      [role]: {
        ...(prev?.[role] || {}),
        [modKey]: { view: !allOn, add: !allOn, edit: !allOn, delete: !allOn }
      }
    }));
    setDirty(true);
  };

  const applyTrustedCashierPreset = () => {
    setRole('cashier');
    setPerms((prev) => ({
      ...prev,
      cashier: {
        ...(prev?.cashier || {}),
        reports: { view: true, add: false, edit: false, delete: false },
        analytics: { view: true, add: false, edit: false, delete: false },
        menu: { view: true, add: true, edit: true, delete: false }
      }
    }));
    setDirty(true);
    showToast?.(t('ယုံကြည်ရသော ကောင်တာ ပုံစံ ထည့်ပြီး — သိမ်းဆည်းရန် နှိပ်ပါ'));
  };

  const save = async () => {
    if (!perms || saving) return;
    setSaving(true);
    try {
      const res = await api('/role-permissions', {
        method: 'PUT',
        body: JSON.stringify({ permissions: perms })
      });
      setPerms(res.permissions || perms);
      setDirty(false);
      await reload?.();
      showToast?.(t('ခွင့်ပြုချက်များ သိမ်းပြီးပါပြီ'));
    } catch (e) {
      showToast?.(e.message || t('မသိမ်းနိုင်ပါ'));
    } finally {
      setSaving(false);
    }
  };

  const doReset = async () => {
    setConfirmReset(false);
    setSaving(true);
    try {
      const res = await api('/role-permissions/reset', { method: 'POST' });
      setPerms(res.permissions);
      setDirty(false);
      await reload?.();
      showToast?.(t('မူလ ဘေးကင်းသော ခွင့်ပြုချက်များသို့ ပြန်ထားပြီးပါပြီ'));
    } catch (e) {
      showToast?.(e.message || t('မသိမ်းနိုင်ပါ'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack roles-page">
      <div className="page-head">
        <div className="roles-head-copy">
          <h2>{t('ရာထူး ခွင့်ပြုချက်များ')}</h2>
          <p className="muted small">
            {t('ပုံမှန်အားဖြင့် အစီရင်ခံစာ၊ ခွဲခြမ်းစိတ်ဖြာမှု၊ မှတ်တမ်းနှင့် ဆက်တင်တို့ကို ဆိုင်ရှင်သာ ကြည့်နိုင်ပါသည်။ စိတ်ချရသော ဝန်ထမ်းအတွက် အောက်တွင် အဖွင့်အပိတ် သတ်မှတ်နိုင်ပါသည်။')}
          </p>
        </div>
        <div className="row gap roles-head-actions">
          <button type="button" className="btn btn-edit sm" onClick={applyTrustedCashierPreset} disabled={saving || loading}>
            <Icon name="spark" size={15} />
            <span>{t('စိတ်ချရသော ကောင်တာ')}</span>
          </button>
          <button type="button" className="btn ghost sm" onClick={() => setConfirmReset(true)} disabled={saving || loading}>
            <Icon name="undo" size={15} />
            <span>{t('မူလအတိုင်း')}</span>
          </button>
          <button type="button" className="btn btn-add sm" onClick={save} disabled={saving || loading || !dirty}>
            <Icon name="check" size={15} />
            <span>{saving ? t('သိမ်းနေသည်…') : t('သိမ်းမည်')}</span>
          </button>
        </div>
      </div>

      <div className="panel roles-hero">
        <div className="roles-tabs" role="tablist">
          {ROLE_TABS.map((rt) => (
            <button
              key={rt.key}
              type="button"
              role="tab"
              aria-selected={role === rt.key}
              className={`roles-tab ${role === rt.key ? 'on' : ''}`}
              onClick={() => setRole(rt.key)}
            >
              <strong>{t(rt.label)}</strong>
              <small>{t(rt.desc)}</small>
            </button>
          ))}
          <div className="roles-owner-note">
            <Icon name="shield" size={15} />
            <span>{t('ဆိုင်ရှင် (Owner) သည် အမြဲတမ်း အပြည့်အဝ ခွင့်ပြုချက် ရှိပါသည်')}</span>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="panel"><div className="empty">{t('ဖတ်နေသည်…')}</div></div>
      ) : (
        <div className="panel roles-matrix-panel">
          {/* Desktop / Tablet Matrix Table */}
          <div className="table-wrap roles-desktop">
            <table className="table roles-table">
              <thead>
                <tr>
                  <th>{t('စာမျက်နှာ / အပိုင်း')}</th>
                  <th>{t('အုပ်စု')}</th>
                  {ACTION_KEYS.map((a) => (
                    <th key={a.key} className="center">{t(a.label)}</th>
                  ))}
                  <th className="center">{t('အားလုံး')}</th>
                </tr>
              </thead>
              <tbody>
                {modules.map((mod) => {
                  const row = currentMatrix[mod.key] || {};
                  const allOn = ACTION_KEYS.every((a) => Boolean(row[a.key]));
                  return (
                    <tr key={mod.key}>
                      <td><strong>{t(mod.label)}</strong></td>
                      <td className="muted small">{t(GROUP_LABELS[mod.group] || mod.group)}</td>
                      {ACTION_KEYS.map((a) => {
                        const on = Boolean(row[a.key]);
                        return (
                          <td key={a.key} className="center">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={on}
                              aria-label={`${t(mod.label)} ${t(a.label)}`}
                              className={`perm-toggle tone-${a.tone} ${on ? 'on' : ''}`}
                              onClick={() => toggle(mod.key, a.key)}
                            >
                              <span className="perm-knob" />
                            </button>
                          </td>
                        );
                      })}
                      <td className="center">
                        <button
                          type="button"
                          className={`btn sm ${allOn ? 'btn-add' : 'ghost'}`}
                          onClick={() => toggleRowAll(mod.key)}
                        >
                          {allOn ? t('အားလုံး ပိတ်မည်') : t('အကုန်ဖွင့်')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile 2px Full-Bleed Cards */}
          <div className="roles-mobile">
            {modules.map((mod) => {
              const row = currentMatrix[mod.key] || {};
              const allOn = ACTION_KEYS.every((a) => Boolean(row[a.key]));
              return (
                <div className="role-mcard" key={mod.key}>
                  <div className="role-mcard-head">
                    <div>
                      <strong>{t(mod.label)}</strong>
                      <small className="muted">{t(GROUP_LABELS[mod.group] || mod.group)}</small>
                    </div>
                    <button
                      type="button"
                      className={`btn sm ${allOn ? 'btn-add' : 'ghost'}`}
                      onClick={() => toggleRowAll(mod.key)}
                    >
                      {allOn ? t('အားလုံး ပိတ်မည်') : t('အကုန်ဖွင့်')}
                    </button>
                  </div>
                  <div className="role-mcard-pills">
                    {ACTION_KEYS.map((a) => {
                      const on = Boolean(row[a.key]);
                      return (
                        <button
                          key={a.key}
                          type="button"
                          aria-pressed={on}
                          className={`perm-pill tone-${a.tone} ${on ? 'on' : ''}`}
                          onClick={() => toggle(mod.key, a.key)}
                        >
                          <Icon name={on ? 'check' : 'close'} size={13} />
                          <span>{t(a.label)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {dirty && (
        <div className="dsticky roles-sticky">
          <span className="muted small">{t('မသိမ်းရသေးသော ပြောင်းလဲမှုများ ရှိနေပါသည်')}</span>
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={load} disabled={saving}>{t('မလုပ်တော့')}</button>
          <button type="button" className="btn btn-add" onClick={save} disabled={saving}>
            <Icon name="check" size={16} /> {saving ? t('သိမ်းနေသည်…') : t('သိမ်းမည်')}
          </button>
        </div>
      )}

      {confirmReset && (
        <ConfirmDialog
          title={t('မူလ ခွင့်ပြုချက်များသို့ ပြန်ထားမည်')}
          message={t('ကောင်တာနှင့် စားပွဲထိုး ခွင့်ပြုချက်အားလုံးကို မူလ ဘေးကင်းသော ပုံစံသို့ ပြန်ထားမှာ သေချာပါသလား?')}
          confirmLabel={t('ပြန်ထားမည်')}
          tone="danger"
          onCancel={() => setConfirmReset(false)}
          onConfirm={doReset}
        />
      )}
    </div>
  );
}
