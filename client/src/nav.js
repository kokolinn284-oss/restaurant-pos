// Single source of truth for the sidebar rail, mobile bottom bar and menu sheet.
// Labels are Burmese source strings; i18n.jsx translates them by key.

// Sidebar grouping only. server/services/permissions.js owns PERMISSION_MODULES[].group, which is a
// separate server-side taxonomy — do not couple the two.
export const NAV_GROUPS = [
  { key: 'work', title: 'နေ့စဉ် အလုပ်', items: ['tables', 'dashboard', 'kitchen', 'catalog'] },
  { key: 'menu_cust', title: 'မီနူး & ဖောက်သည်', items: ['menu', 'menu-categories', 'promotions', 'members', 'credits'] },
  { key: 'stock', title: 'စတော့ & ဂိုဒေါင်း', items: ['inventory', 'stock-moves', 'reorder', 'expiring'] },
  { key: 'purchasing', title: 'အဝယ် & ကုန်သည်', items: ['purchasing', 'purchase-history', 'suppliers'] },
  { key: 'sales_cash', title: 'အရောင်း & ငွေစာရင်း', items: ['sales', 'shifts', 'expenses'] },
  { key: 'reports', title: 'ဘဏ္ဍာရေး အစီရင်ခံစာ', items: ['reports', 'compare', 'costs', 'alcohol'] },
  { key: 'insights', title: 'စွမ်းဆောင်ရည် & မှတ်တမ်း', items: ['performance', 'analytics', 'audit'] },
  { key: 'system_shop', title: 'ဆိုင်ဆက်တင်', items: ['settings', 'settings-tables', 'settings-staff', 'settings-roles', 'settings-printer'], system: true },
  { key: 'system_master', title: 'အခြေခံ သတ်မှတ်ချက်', items: ['product-categories', 'product-units', 'expensecats', 'payments'], system: true }
];
export const GROUP_KEYS = new Set(NAV_GROUPS.map(g => g.key));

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
  { key: 'members', label: 'ဖောက်သည်များ', short: 'ဖောက်သည်', icon: 'users', tone: 'cyan' },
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
  { key: 'audit', label: 'လုပ်ဆောင်မှုမှတ်တမ်း', short: 'မှတ်တမ်း', icon: 'shield', tone: 'rose' }
];

export const SETTINGS_LINKS = [
  { key: 'settings', label: 'ဆိုင် အချက်အလက်', short: 'ဆိုင်', icon: 'gear', tone: 'slate' },
  { key: 'settings-tables', label: 'စားပွဲများ', short: 'စားပွဲ', icon: 'table', tone: 'sky' },
  { key: 'settings-staff', label: 'ဝန်ထမ်း', short: 'ဝန်ထမ်း', icon: 'users', tone: 'cyan' },
  { key: 'settings-roles', label: 'ရာထူး ခွင့်ပြုချက်များ', short: 'ခွင့်ပြုချက်', icon: 'shield', tone: 'violet' },
  { key: 'settings-printer', label: 'ပရင့်တာ', short: 'ပရင့်တာ', icon: 'print', tone: 'indigo' },
  { key: 'product-categories', label: 'ကုန်ပစ္စည်း အမျိုးအစားများ', short: 'ပစ္စည်းအမျိုးအစား', icon: 'tag', tone: 'amber' },
  { key: 'product-units', label: 'ကုန်ပစ္စည်း ယူနစ်များ', short: 'ပစ္စည်းယူနစ်', icon: 'list', tone: 'sky' },
  { key: 'expensecats', label: 'အသုံးစရိတ် အမျိုးအစား', short: 'အမျိုးအစား', icon: 'tag', tone: 'amber' },
  { key: 'payments', label: 'ငွေပေးချေမှု အမျိုးအစား', short: 'ငွေချေနည်း', icon: 'receipt2', tone: 'emerald' }
];

export const SETTINGS_KEYS = new Set(SETTINGS_LINKS.map(s => s.key));

// Maps each screen key to its permission module in server/services/permissions.js
export const NAV_TO_MODULE = {
  tables: 'tables',
  order: 'tables',
  dashboard: 'tables',
  catalog: 'tables',
  kitchen: 'kitchen',
  menu: 'menu',
  'menu-categories': 'menu',
  promotions: 'menu',
  members: 'members',
  credits: 'credits',
  inventory: 'inventory',
  'stock-moves': 'inventory',
  reorder: 'inventory',
  expiring: 'inventory',
  purchasing: 'purchasing',
  'purchase-history': 'purchasing',
  suppliers: 'suppliers',
  sales: 'sales',
  shifts: 'shifts',
  expenses: 'expenses',
  reports: 'reports',
  alcohol: 'reports',
  compare: 'analytics',
  costs: 'analytics',
  performance: 'analytics',
  analytics: 'analytics',
  audit: 'audit',
  settings: 'settings',
  'settings-tables': 'settings',
  'settings-staff': 'settings',
  'settings-roles': 'settings',
  'settings-printer': 'settings',
  'product-categories': 'settings',
  'product-units': 'settings',
  expensecats: 'settings',
  payments: 'settings'
};

// mobile bar = the few things a shop touches every day; everything else
// (reports, inventory, purchasing…) stays inside the menu sheet
export const MOBILE_NAV = {
  owner: ['tables', 'kitchen', 'sales', 'expenses'],
  cashier: ['tables', 'kitchen', 'sales', 'expenses'],
  waiter: ['tables', 'kitchen']
};
export const ROLE_KEY = { owner: 'ပိုင်ရှင်', cashier: 'ကောင်တာ', waiter: 'စားပွဲထိုး' };

// Safe defaults: reports, compare, costs, performance, alcohol, analytics, audit & settings are Owner-only
const OWNER_DEFAULT_ONLY = new Set(['reports', 'compare', 'costs', 'performance', 'alcohol', 'analytics', 'audit', 'settings']);

export const ROLE_NAV = {
  owner: [...new Set([...NAV.map(n => n.key), ...SETTINGS_LINKS.map(n => n.key)])],
  cashier: NAV.map(n => n.key).filter(k => !OWNER_DEFAULT_ONLY.has(k)),
  waiter: ['tables', 'kitchen']
};

export function dedupeFirst(items) {
  const seen = new Set();
  return items.filter(n => (seen.has(n.key) ? false : (seen.add(n.key), true)));
}

// every reachable screen, in sidebar group order: NAV plus the nine settings rows
export const ALL_NAV = dedupeFirst([...NAV, ...SETTINGS_LINKS]);

if (import.meta.env?.DEV) {
  const known = new Set(ALL_NAV.map(n => n.key));
  const placed = new Map();
  for (const g of NAV_GROUPS) {
    for (const k of g.items) {
      if (!known.has(k)) throw new Error(`nav.js: group "${g.key}" references unknown nav key "${k}"`);
      if (placed.has(k)) throw new Error(`nav.js: "${k}" is in both "${placed.get(k)}" and "${g.key}"`);
      placed.set(k, g.key);
    }
  }
  for (const k of known) {
    if (!placed.has(k)) throw new Error(`nav.js: "${k}" is not placed in any NAV_GROUPS entry`);
  }
  for (const g of NAV_GROUPS) {
    if (g.items.length < 3 || g.items.length > 5) throw new Error(`nav.js: group "${g.key}" has ${g.items.length} items (want 3-5)`);
  }
}

export function findNav(key) {
  return NAV.find(n => n.key === key) || SETTINGS_LINKS.find(n => n.key === key) || null;
}

export function isSettingsKey(key) {
  return SETTINGS_KEYS.has(key);
}

export function isActive(view, key) {
  if (key === 'tables') return view === 'tables' || view === 'order';
  return view === key;
}

// Screens backed by never-delegatable endpoints (server/services/permissions.js → STRICT_OWNER_ONLY)
export const OWNER_ONLY_KEYS = new Set(['settings-roles', 'settings-staff']);

// A screen key is reachable when the role owns it statically or the module view is granted.
export function keyAllowed(role, rolePermissions, key) {
  if (role === 'owner') return true;
  if (OWNER_ONLY_KEYS.has(key)) return false;
  const matrix = rolePermissions?.[role];
  if (!matrix) return (ROLE_NAV[role] || ROLE_NAV.cashier).includes(key);
  const mod = NAV_TO_MODULE[key];
  if (!mod) return false;
  // Waiter shouldn't get dashboard/catalog clutter unless sales or reports is also granted
  if (role === 'waiter' && (key === 'dashboard' || key === 'catalog')) {
    return Boolean(matrix.sales?.view || matrix.reports?.view);
  }
  return Boolean(matrix[mod]?.view);
}

export function navFor(role, rolePermissions = null) {
  if (role === 'owner') return ALL_NAV;
  return ALL_NAV.filter(n => keyAllowed(role, rolePermissions, n.key));
}

/* Action-level grants for screens that expose owner-gated mutations (e.g. a paid bill's
   edit/void in the sales screen). The server re-checks with an owner-PIN fallback. */
export function actionAllowed(role, rolePermissions, module, action) {
  if (role === 'owner') return true;
  return Boolean(rolePermissions?.[role]?.[module]?.[action]);
}

export function groupItems(items) {
  const byKey = new Map(items.map(n => [n.key, n]));
  return NAV_GROUPS
    .map(g => ({
      key: g.key,
      title: g.title,
      system: Boolean(g.system),
      items: g.items.map(k => byKey.get(k)).filter(Boolean)
    }))
    .filter(g => g.items.length);
}

export function groupsFor(role, rolePermissions = null) {
  return groupItems(navFor(role, rolePermissions));
}
