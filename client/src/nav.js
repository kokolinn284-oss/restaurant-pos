// Single source of truth for the sidebar rail, mobile bottom bar and menu sheet.
// Labels are Burmese source strings; i18n.jsx translates them by key.

export const NAV_GROUPS = [
  { key: 'work', title: 'အလုပ်ခွင်', items: ['tables', 'dashboard', 'kitchen', 'catalog'] },
  { key: 'menu_cust', title: 'မီနူးနှင့် ဖောက်သည်', items: ['menu', 'menu-categories', 'promotions', 'members', 'credits'] },
  { key: 'stock', title: 'စတော့နှင့် အဝယ်', items: ['inventory', 'stock-moves', 'reorder', 'expiring', 'purchasing', 'purchase-history', 'suppliers'] },
  { key: 'books', title: 'အရောင်းနှင့် စာရင်း', items: ['sales', 'shifts', 'expenses', 'reports', 'compare', 'costs', 'performance', 'alcohol', 'analytics', 'audit'] },
  { key: 'system', title: 'ဆက်တင်', items: ['settings'] }
];

export const NAV = [
  // work
  { key: 'tables', label: 'စားပွဲ & အရောင်း', short: 'စားပွဲ', icon: 'table', tone: 'sky' },
  { key: 'dashboard', label: 'ဒက်ရှ်ဘုတ်', short: 'ဒက်ရှ်', icon: 'home', tone: 'indigo' },
  { key: 'kitchen', label: 'မီးဖိုချောင်', short: 'မီးဖို', icon: 'fire', tone: 'orange' },
  { key: 'catalog', label: 'အွန်လိုင်း ကတ်တလောက်', short: 'ကတ်တလောက်', icon: 'menu', tone: 'emerald' },
  // menu & customers
  { key: 'menu', label: 'မီနူးစာရင်း', short: 'စာရင်း', icon: 'tag', tone: 'emerald' },
  { key: 'menu-categories', label: 'ဟင်းပွဲ အမျိုးအစားများ', short: 'အမျိုးအစား', icon: 'tag', tone: 'violet' },
  { key: 'promotions', label: 'ပရိုမိုးရှင်း', short: 'ပရိုမိုးရှင်း', icon: 'spark', tone: 'emerald' },
  { key: 'members', label: 'အဖွဲ့ဝင်', short: 'အဖွဲ့ဝင်', icon: 'users', tone: 'cyan' },
  { key: 'credits', label: 'အကြွေး', short: 'အကြွေး', icon: 'wallet', tone: 'rose' },
  // stock & purchasing
  { key: 'inventory', label: 'ဂိုဒေါင်း', short: 'ဂိုဒေါင်း', icon: 'box', tone: 'amber' },
  { key: 'stock-moves', label: 'စတော့ လှုပ်ရှားမှုများ', short: 'လှုပ်ရှား', icon: 'arrow', tone: 'sky' },
  { key: 'reorder', label: 'မှာယူရန် အကြံပြုချက်', short: 'အမှာ', icon: 'cart', tone: 'amber' },
  { key: 'expiring', label: 'သက်တမ်း နီးကပ်နေသော ပစ္စည်းများ', short: 'သက်တမ်း', icon: 'calendar', tone: 'rose' },
  { key: 'purchasing', label: 'အဝယ်', short: 'အဝယ်', icon: 'cart', tone: 'emerald' },
  { key: 'purchase-history', label: 'အဝယ်မှတ်တမ်း', short: 'အဝယ်မှတ်', icon: 'receipt', tone: 'emerald' },
  { key: 'suppliers', label: 'ကုန်သည်', short: 'ကုန်သည်', icon: 'users', tone: 'cyan' },
  // sales & accounting
  { key: 'sales', label: 'နေ့စဉ် အရောင်းစာရင်း', short: 'အရောင်း', icon: 'receipt', tone: 'cyan' },
  { key: 'shifts', label: 'ဆိုင် ဖွင့်/ပိတ် · ငွေရှင်း', short: 'ဆိုင်ဖွင့်', icon: 'clock', tone: 'violet' },
  { key: 'expenses', label: 'အသုံးစရိတ်', short: 'အသုံးစရိတ်', icon: 'cash', tone: 'rose' },
  { key: 'reports', label: 'အစီရင်ခံစာ', short: 'စာရင်း', icon: 'chart', tone: 'violet' },
  { key: 'compare', label: 'နှိုင်းယှဉ်စာရင်း', short: 'နှိုင်းယှဉ်', icon: 'chart', tone: 'sky' },
  { key: 'costs', label: 'ကုန်ကျစရိတ် & စတော့', short: 'ကုန်ကျ', icon: 'cash', tone: 'amber' },
  { key: 'performance', label: 'စွမ်းဆောင်ရည်', short: 'စွမ်း', icon: 'users', tone: 'cyan' },
  { key: 'alcohol', label: 'အရက်/ဘီယာ အစီရင်ခံစာ', short: 'အရက်/ဘီယာ', icon: 'beer', tone: 'amber' },
  { key: 'analytics', label: 'ခွဲခြမ်းစိတ်ဖြာ', short: 'ခွဲခြမ်း', icon: 'chart', tone: 'violet' },
  { key: 'audit', label: 'မှတ်တမ်း (Audit Log)', short: 'မှတ်တမ်း (Audit Log)', icon: 'shield', tone: 'rose' },
  // settings (flyout parent; SETTINGS_LINKS[0] is shop info)
  { key: 'settings', label: 'ဆက်တင်', short: 'ဆက်တင်', icon: 'gear', tone: 'slate' }
];

export const SETTINGS_LINKS = [
  { key: 'settings', label: 'ဆိုင် အချက်အလက်', short: 'ဆိုင်', icon: 'gear', tone: 'slate' },
  { key: 'settings-tables', label: 'စားပွဲများ', short: 'စားပွဲ', icon: 'table', tone: 'sky' },
  { key: 'settings-staff', label: 'ဝန်ထမ်း', short: 'ဝန်ထမ်း', icon: 'users', tone: 'cyan' },
  { key: 'settings-printer', label: 'ပရင့်တာ', short: 'ပရင့်တာ', icon: 'print', tone: 'indigo' },
  { key: 'product-categories', label: 'ကုန်ပစ္စည်း အမျိုးအစားများ', short: 'ပစ္စည်းအမျိုးအစား', icon: 'tag', tone: 'amber' },
  { key: 'product-units', label: 'ကုန်ပစ္စည်း ယူနစ်များ', short: 'ပစ္စည်းယူနစ်', icon: 'list', tone: 'sky' },
  { key: 'expensecats', label: 'အသုံးစရိတ် အမျိုးအစား', short: 'အမျိုးအစား', icon: 'tag', tone: 'amber' },
  { key: 'payments', label: 'ငွေပေးချေမှု အမျိုးအစား', short: 'ငွေချေနည်း', icon: 'receipt2', tone: 'emerald' }
];

export const SETTINGS_KEYS = new Set(SETTINGS_LINKS.map(s => s.key));

// mobile bar = the few things a shop touches every day; everything else
// (reports, inventory, purchasing…) stays inside the menu sheet
export const MOBILE_NAV = {
  owner: ['tables', 'kitchen', 'sales', 'expenses'],
  cashier: ['tables', 'kitchen', 'sales', 'menu'],
  waiter: ['tables', 'kitchen']
};
export const ROLE_KEY = { owner: 'ပိုင်ရှင်', cashier: 'ကောင်တာ', waiter: 'စားပွဲထိုး' };

export const ROLE_NAV = {
  owner: [...new Set([...NAV.map(n => n.key), ...SETTINGS_LINKS.map(n => n.key)])],
  cashier: NAV.map(n => n.key).filter(k => k !== 'settings' && k !== 'audit'),
  waiter: ['tables', 'kitchen']
};

if (import.meta.env?.DEV) {
  const known = new Set(NAV.map(n => n.key));
  for (const g of NAV_GROUPS) {
    for (const k of g.items) {
      if (!known.has(k)) throw new Error(`nav.js: group "${g.key}" references unknown nav key "${k}"`);
    }
  }
}

export function dedupeFirst(items) {
  const seen = new Set();
  return items.filter(n => (seen.has(n.key) ? false : (seen.add(n.key), true)));
}

export function findNav(key) {
  return NAV.find(n => n.key === key) || SETTINGS_LINKS.find(n => n.key === key) || null;
}

export function isSettingsKey(key) {
  return SETTINGS_KEYS.has(key);
}

export function isActive(view, key, inSettings = false) {
  if (key === 'tables') return view === 'tables' || view === 'order';
  if (key === 'settings') return view === 'settings' || inSettings;
  return view === key;
}

export function navFor(role) {
  const allowed = ROLE_NAV[role] || ROLE_NAV.cashier;
  return NAV.filter(n => allowed.includes(n.key));
}

export function groupItems(items, { expandSystem = false } = {}) {
  const byKey = new Map(items.map(n => [n.key, n]));
  return NAV_GROUPS
    .map(g => {
      const list = g.key === 'system' && expandSystem
        ? dedupeFirst([...g.items.map(k => byKey.get(k)), ...SETTINGS_LINKS.map(s => byKey.get(s.key))].filter(Boolean))
        : g.items.map(k => byKey.get(k)).filter(Boolean);
      return { key: g.key, title: g.title, items: list };
    })
    .filter(g => g.items.length);
}

export function groupsFor(role) {
  return groupItems(navFor(role));
}
