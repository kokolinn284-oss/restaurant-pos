import React from 'react';
import { Field, Icon, Seg, Switch } from '../components/ui.jsx';
import { bleSupported } from '../ble.js';
import { readReceiptOptions, ALCOHOL_NOTE } from '../receipt.js';

/* Setting-row metadata + the per-row modal bodies for the Printer studio.
   Every value written stays a flat string (the settings table is TEXT), and
   every read goes through readReceiptOptions so the modal, the row summary and
   the live receipt preview always agree. */

export const ROWS = [
  { key: 'conn', icon: 'wifi', tint: '', title: 'ပရင့်တာ ချိတ်ဆက်ရန်' },
  { key: 'paper', icon: 'file', tint: 'amber', title: 'စာရွာအရွယ်နှင့် ပရင့်ပုံစံ' },
  { key: 'tpl', icon: 'receipt2', tint: 'indigo', title: 'ဘောက်ချာ ပုံစံ' },
  { key: 'head', icon: 'image', tint: 'ok', title: 'ခေါင်းစီးနှင့် ဆိုင်လိုဂို' },
  { key: 'foot', icon: 'edit', tint: 'rose', title: 'ဘောက်ချာ အောက်ခြေ စာသား' },
  { key: 'type', icon: 'list', tint: '', title: 'စာလုံးပုံစံ၊ အကွာအဝေးနှင့် အမှောင်' },
];

const MODES = [
  { value: 'browser', label: 'ဘရောက်ဇာ ပရင့်' },
  { value: 'network', label: 'ကွန်ရက် (ESC/POS)' },
  { value: 'windows', label: 'Windows ပရင့်တာ' },
  { value: 'bluetooth', label: 'Bluetooth ပရင့်တာ' },
];
const PAPERS = ['58', '80', 'A5', 'A4'];
const FONT_OPTS = [
  { value: 'small', label: 'သေးစား' },
  { value: 'normal', label: 'ပုံမှန်' },
  { value: 'large', label: 'ကြီးမား' },
];
const GAP_OPTS = [
  { value: 'tight', label: 'တင်း' },
  { value: 'normal', label: 'ပုံမှန်' },
  { value: 'relaxed', label: 'ကွေး' },
];
const INK_OPTS = [
  { value: 'light', label: 'ဖျော့' },
  { value: 'normal', label: 'ပုံမှန်' },
  { value: 'dark', label: 'ထူ' },
];
const TPL_OPTS = [
  { value: 'detailed', label: 'အသေးစိတ် ပုံစံ' },
  { value: 'compact', label: 'ကျစ်လျစ်' },
];
const TPL_TOGGLES = [
  ['receipt_show_table', 'showTable', 'စားပွဲ နံပါတ် ပြပါ'],
  ['receipt_show_staff', 'showStaff', 'ဝန်ထမ်း အမည် ပြပါ'],
  ['receipt_show_customer', 'showCustomer', 'ဖောက်သည် အချက်အလက် ပြပါ'],
  ['receipt_show_tax', 'showTax', 'အခွန်/ဝန်ဆောင်ခ ပြပါ'],
  ['receipt_show_payments', 'showPayments', 'ငွေပေးချေမှု အသေးစိတ် ပြပါ'],
  /* 4th element = only meaningful in the detailed template (compact drops the
     phone line regardless of this flag), so the row dims and stays inert. */
  ['receipt_show_phone', 'showPhone', 'ဆိုင် ဖုန်းနံပါတ် ပြပါ', true],
];

const oneLine = (v, max = 42) => {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  return s ? (s.length > max ? `${s.slice(0, max)}…` : s) : '—';
};

export function rowSummary(key, draft, t, ble) {
  const o = readReceiptOptions(draft);
  const mode = draft.printer_mode || 'browser';
  switch (key) {
    case 'conn': {
      const name = t((MODES.find((m) => m.value === mode) || MODES[0]).label);
      if (mode === 'network') return `${name} · ${draft.printer_host || '—'}:${draft.printer_port || '9100'}`;
      if (mode === 'windows') return `${name} · ${draft.printer_name || '—'}`;
      if (mode === 'bluetooth') return `${name} · ${ble?.name || t('မချိတ်ရသေးပါ')}`;
      return name;
    }
    case 'paper': {
      const size = o.paper === 'A5' || o.paper === 'A4' ? o.paper : `${o.paper}mm`;
      return o.autoPrint && mode !== 'browser' ? `${size} · ${t('အလိုအလျောက် ပရင့်ထုတ်မည်')}` : size;
    }
    case 'tpl': {
      const shown = TPL_TOGGLES.filter(([, flag, , detailOnly]) => o[flag] && !(detailOnly && o.compact)).length;
      return `${t(o.compact ? 'ကျစ်လျစ်' : 'အသေးစိတ် ပုံစံ')} · ${shown}/${TPL_TOGGLES.length}`;
    }
    case 'head': {
      const bits = [o.headerTitle || '—'];
      if (o.showLogo && draft.logo_url) bits.push(t('လိုဂို ပါ'));
      return bits.join(' · ');
    }
    case 'foot':
      return oneLine(draft.footer);
    case 'type': {
      const font = t(FONT_OPTS.find((f) => f.value === o.fontKey).label);
      const gap = t(GAP_OPTS.find((g) => g.value === o.gapKey).label);
      const ink = t(INK_OPTS.find((k) => k.value === o.darknessKey).label);
      return `${font} · ${gap} · ${ink} · ${t('အောက်ချန်လိုင်း')} ${o.feed}`;
    }
    default:
      return '';
  }
}

export function ConnectionPane({ draft, set, t, ble, bleConn, bleState, bleBusy, onPair, onForget }) {
  const mode = draft.printer_mode || 'browser';
  return (
    <div className="pref-pane">
      <div className="field">
        <span>{t('ပရင့်တာ ပုံစံ')}</span>
        <Seg value={mode} onChange={(v) => set('printer_mode', v)}
          options={MODES.map((m) => ({ value: m.value, label: t(m.label) }))} />
        <small className="hint">{t('မြန်မာစာ ကို ကွန်ရက်နှင့် Bluetooth တွင် ပုံ raster အဖြစ် ထုတ်သည်')}</small>
      </div>
      {mode === 'network' && (<>
        <Field label={t('ပရင့်တာ IP')}>
          <input value={draft.printer_host || ''} onChange={(e) => set('printer_host', e.target.value)}
            placeholder="192.168.1.50" inputMode="decimal" />
        </Field>
        <Field label={t('ပို့တ်')}>
          <input value={draft.printer_port || '9100'} onChange={(e) => set('printer_port', e.target.value)}
            placeholder="9100" inputMode="numeric" />
        </Field>
      </>)}
      {mode === 'windows' && (
        <Field label={t('Windows ပရင့်တာ အမည်')}>
          <input value={draft.printer_name || ''} onChange={(e) => set('printer_name', e.target.value)} placeholder="XP-80C" />
        </Field>
      )}
      {mode === 'bluetooth' && (<>
        <div className="row gap wrap">
          <button type="button" className="btn ghost" disabled={bleBusy || !bleSupported()} onClick={onPair}>
            <Icon name="print" size={16} /> {bleBusy ? '…' : t('Bluetooth ချိတ်ဆက်မည်')}
          </button>
          {ble && (
            <span className={`badge ${bleConn ? 'ok' : bleState === 'retrying' ? 'amber' : 'bad'}`}>
              {bleConn ? t('ချိတ်ဆက်ပြီး') : bleState === 'retrying' ? t('ပြန်ချိတ်နေသည်…') : t('မချိတ်ရသေးပါ')}
            </span>
          )}
          {ble && <span className="muted">{ble.name}</span>}
          {ble && (
            <button type="button" className="btn ghost sm" data-action="ble-forget" disabled={bleBusy} onClick={onForget}>
              <Icon name="trash" size={15} /> {t('ဖြုတ်မည်')}
            </button>
          )}
        </div>
        <p className="hint">
          {bleSupported()
            ? t('Bluetooth ပရင့်တာ ချိတ်ဆက်ရန် အောက်ကခလုတ်နှိပ်ပါ။ ပထမဆုံး ပရင့်ထုတ်ချိန်တွင်လည်း အလိုအလျောက် ချိတ်ဆက်ပေးပါမည်။ Classic Bluetooth (SPP) ပရင့်တာများ မရပါ။')
            : t('ဒီဘရောက်ဇာတွင် Bluetooth မရှိပါ — Chrome/Edge ဖြင့်ဖွင့်ပါ')}
        </p>
      </>)}
    </div>
  );
}

export function ChoicesPane({ kind, draft, set, t }) {
  const o = readReceiptOptions(draft);
  const mode = draft.printer_mode || 'browser';

  if (kind === 'paper') {
    return (
      <div className="pref-pane">
        <div className="field">
          <span>{t('စာရွာအရွယ်')}</span>
          <Seg value={o.paper} onChange={(v) => set('receipt_printer_width', v)}
            options={PAPERS.map((p) => ({ value: p, label: p === 'A5' || p === 'A4' ? p : `${p}mm` }))} />
          {(o.paper === 'A5' || o.paper === 'A4') && (
            <small className="hint">{t('A5/A4 သည် ဘရောက်ဇာ ပရင့်အတွက်သာ — ESC/POS ပရင့်တာသည် 58/80mm သာ ထောက်ပံ့သည်')}</small>
          )}
        </div>
        <div className={`pref-toggle-row${mode === 'browser' ? ' off' : ''}`}>
          <span className="grow">
            <strong>{t('အလိုအလျောက် ပရင့်ထုတ်မည်')}</strong>
            <small>{mode === 'browser'
              ? t('ဘရောက်ဇာ ပုံစံတွင် မရပါ — dialog ကို အလိုအလျောက် မဖွင့်ပါ')
              : t('ငွေရှင်းပြီးသည်နှင့် ဘောက်ချာကို ပရင့်တာသို့ တိုက်ရိုက် ပို့မည်')}</small>
          </span>
          <Switch on={mode !== 'browser' && o.autoPrint} label={t('အလိုအလျောက် ပရင့်ထုတ်မည်')}
            onClick={() => { if (mode !== 'browser') set('receipt_auto_print', o.autoPrint ? 'false' : 'true'); }} />
        </div>
      </div>
    );
  }

  if (kind === 'tpl') {
    return (
      <div className="pref-pane">
        <div className="field">
          <span>{t('ဘောက်ချာ ပုံစံ')}</span>
          <Seg value={o.compact ? 'compact' : 'detailed'} onChange={(v) => set('receipt_template', v)}
            options={TPL_OPTS.map((x) => ({ value: x.value, label: t(x.label) }))} />
          {o.compact && <small className="hint">{t('ကျစ်လျစ်တွင် လိပ်စာ၊ ဖုန်း၊ ဟင်းမှတ်ချက်နှင့် ဖြည့်စွက်ချက်များ ချန်ထားမည်')}</small>}
        </div>
        {TPL_TOGGLES.map(([key, flag, label, detailOnly]) => {
          const inert = !!detailOnly && o.compact;
          return (
            <div className={`pref-toggle-row${inert ? ' off' : ''}`} key={key}>
              <span className="grow"><strong>{t(label)}</strong></span>
              <Switch on={!inert && !!o[flag]} label={t(label)}
                onClick={() => { if (!inert) set(key, o[flag] ? 'false' : 'true'); }} />
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="pref-pane">
      <div className="field">
        <span>{t('စာလုံးအရွယ်')}</span>
        <Seg value={o.fontKey} onChange={(v) => set('receipt_font_size', v)}
          options={FONT_OPTS.map((x) => ({ value: x.value, label: t(x.label) }))} />
      </div>
      <div className="field">
        <span>{t('လိုင်းအကွာအဝေး')}</span>
        <Seg value={o.gapKey} onChange={(v) => set('receipt_line_spacing', v)}
          options={GAP_OPTS.map((x) => ({ value: x.value, label: t(x.label) }))} />
      </div>
      <div className="field">
        <span>{t('စာလုံး အမှောင်')}</span>
        <Seg value={o.darknessKey} onChange={(v) => set('receipt_text_darkness', v)}
          options={INK_OPTS.map((x) => ({ value: x.value, label: t(x.label) }))} />
        <small className="hint">{t('အမှောင်သည် မျက်နှာပြင်နှင့် ဘရောက်ဇာ ပရင့်အတွက်သာ — ESC/POS ပရင့်တာကို မသက်ရောက်ပါ')}</small>
      </div>
      <div className="field">
        <span>{t('အောက်သို့ ထုတ်မည့် လိုင်း')}</span>
        <div className="pref-range-row">
          <input type="range" min="0" max="15" step="1" value={o.feed}
            aria-label={t('အောက်သို့ ထုတ်မည့် လိုင်း')}
            onChange={(e) => set('receipt_feed_lines', e.target.value)} />
          <output>{o.feed}</output>
        </div>
        <small className="hint">{t('ဘောက်ချာဖြတ်မီ ကွက်လပ်ချန်ရန် လိုင်းအရေအတွက် (0–15)')}</small>
      </div>
    </div>
  );
}

export function TextPane({ kind, draft, set, t, onOpenShop }) {
  const o = readReceiptOptions(draft);
  if (kind === 'foot') {
    return (
      <div className="pref-pane">
        <div className="field">
          <span>{t('ဘောက်ချာ အောက်ခြေ စာသား')}</span>
          <textarea rows={5} value={draft.footer || ''} onChange={(e) => set('footer', e.target.value)} />
          <small className="hint">{t('လိုင်းများစွာ ရေးနိုင်သည် — ဘောက်ချာအောက်ခြေတွင် ပြမည်')}</small>
        </div>
        <div className="field">
          <span>{t('အရက် သတိပေး စာသား')}</span>
          <textarea rows={2} value={draft.receipt_alcohol_note ?? ALCOHOL_NOTE}
            onChange={(e) => set('receipt_alcohol_note', e.target.value)} />
          <small className="hint">{t('ဘောက်ချာတွင် အရက်ပါလျှင်သာ ပြမည် · လွတ်ထားလျှင် မပရင့်ပါ')}</small>
        </div>
      </div>
    );
  }
  return (
    <div className="pref-pane">
      <Field label={t('ခေါင်းစီး စာသား')} hint={t('မထည့်ပါက ဆိုင်အမည် ကို သုံးမည်')}>
        <input value={draft.receipt_header_title || ''} onChange={(e) => set('receipt_header_title', e.target.value)}
          placeholder={draft.shop_name || ''} />
      </Field>
      <Field label={t('ဆိုင်ဆောင်ပုဒ်')} hint={t('ဥပမာ — မြန်မာရိုးရာ အစားအစာ')}>
        <input value={draft.receipt_tagline || ''} onChange={(e) => set('receipt_tagline', e.target.value)} />
      </Field>
      <Field label={t('လိပ်စာ')}>
        <input value={draft.address || ''} onChange={(e) => set('address', e.target.value)} />
      </Field>
      <Field label={t('ဖုန်း')}>
        <input value={draft.phone || ''} onChange={(e) => set('phone', e.target.value)} inputMode="tel" />
      </Field>
      <div className="pref-toggle-row">
        <span className="grow"><strong>{t('ဘောက်ချာပေါ် လိုဂို ပြပါ')}</strong></span>
        <Switch on={o.showLogo} label={t('ဘောက်ချာပေါ် လိုဂို ပြပါ')}
          onClick={() => set('receipt_show_logo', o.showLogo ? 'false' : 'true')} />
      </div>
      <div className="pref-logo-prev">
        {draft.logo_url
          ? <img src={draft.logo_url} alt="" />
          : <span className="pref-ico"><Icon name="image" size={18} /></span>}
        <span className="grow">{draft.logo_url
          ? t('ဆိုင် လိုဂို ကို ဘောက်ချာထိပ်တွင် ပြမည်')
          : t('လိုဂို မရှိသေးပါ — ဆိုင် ဆက်တင်တွင် တင်ပါ')}</span>
        <button type="button" className="btn ghost sm" onClick={onOpenShop}>{t('ဆိုင် အချက်အလက်')}</button>
      </div>
    </div>
  );
}
