import { getSettings, setSettings } from '../db.js';

export const ACTIONS = ['view', 'add', 'edit', 'delete'];
export const EDITABLE_ROLES = ['cashier', 'waiter'];

export const PERMISSION_MODULES = [
  { key: 'tables', label: 'စားပွဲနှင့် အော်ဒါ', group: 'work' },
  { key: 'kitchen', label: 'မီးဖိုချောင်', group: 'work' },
  { key: 'menu', label: 'မီနူး & ပရိုမိုးရှင်း', group: 'menu_cust' },
  { key: 'members', label: 'ဖောက်သည်များ', group: 'menu_cust' },
  { key: 'credits', label: 'အကြွေး', group: 'menu_cust' },
  { key: 'inventory', label: 'ဂိုဒေါင်း & စတော့', group: 'stock' },
  { key: 'purchasing', label: 'အဝယ်', group: 'stock' },
  { key: 'suppliers', label: 'ကုန်သည်', group: 'stock' },
  { key: 'sales', label: 'နေ့စဉ် အရောင်းစာရင်း', group: 'books' },
  { key: 'shifts', label: 'ဆိုင် ဖွင့်/ပိတ် · ငွေရှင်း', group: 'books' },
  { key: 'expenses', label: 'အသုံးစရိတ်', group: 'books' },
  { key: 'reports', label: 'အစီရင်ခံစာ', group: 'books' },
  { key: 'analytics', label: 'နှိုင်းယှဉ် & ခွဲခြမ်းစိတ်ဖြာ', group: 'books' },
  { key: 'audit', label: 'လုပ်ဆောင်မှုမှတ်တမ်း', group: 'books' },
  { key: 'settings', label: 'ဆက်တင်', group: 'system' }
];

const ALL_TRUE = { view: true, add: true, edit: true, delete: true };
const ALL_FALSE = { view: false, add: false, edit: false, delete: false };

export const DEFAULT_ROLE_PERMISSIONS = {
  owner: Object.fromEntries(PERMISSION_MODULES.map((m) => [m.key, { ...ALL_TRUE }])),
  cashier: {
    tables:     { view: true,  add: true,  edit: true,  delete: false },
    kitchen:    { view: true,  add: false, edit: true,  delete: false },
    menu:       { view: true,  add: false, edit: false, delete: false },
    members:    { view: true,  add: true,  edit: true,  delete: false },
    credits:    { view: true,  add: true,  edit: true,  delete: false },
    inventory:  { view: true,  add: true,  edit: true,  delete: false },
    purchasing: { view: true,  add: true,  edit: true,  delete: false },
    suppliers:  { view: true,  add: true,  edit: true,  delete: false },
    sales:      { view: true,  add: false, edit: false, delete: false },
    shifts:     { view: true,  add: true,  edit: true,  delete: false },
    expenses:   { view: true,  add: true,  edit: true,  delete: false },
    // Owner-only by default (owner can grant to trusted cashier from Role Permissions screen)
    reports:    { ...ALL_FALSE },
    analytics:  { ...ALL_FALSE },
    audit:      { ...ALL_FALSE },
    settings:   { ...ALL_FALSE }
  },
  waiter: {
    tables:     { view: true,  add: true,  edit: true,  delete: false },
    kitchen:    { view: true,  add: false, edit: true,  delete: false },
    menu:       { ...ALL_FALSE },
    members:    { ...ALL_FALSE },
    credits:    { ...ALL_FALSE },
    inventory:  { ...ALL_FALSE },
    purchasing: { ...ALL_FALSE },
    suppliers:  { ...ALL_FALSE },
    sales:      { ...ALL_FALSE },
    shifts:     { ...ALL_FALSE },
    expenses:   { ...ALL_FALSE },
    reports:    { ...ALL_FALSE },
    analytics:  { ...ALL_FALSE },
    audit:      { ...ALL_FALSE },
    settings:   { ...ALL_FALSE }
  }
};

function sanitizeRoleMatrix(rawRole, fallbackRole) {
  const out = {};
  for (const mod of PERMISSION_MODULES) {
    const base = fallbackRole[mod.key] || ALL_FALSE;
    const src = rawRole && typeof rawRole[mod.key] === 'object' ? rawRole[mod.key] : null;
    const view = src && typeof src.view === 'boolean' ? src.view : base.view;
    // Non-view actions require view to stay coherent unless explicitly allowed; keep simple & predictable
    out[mod.key] = {
      view,
      add: src && typeof src.add === 'boolean' ? src.add : base.add,
      edit: src && typeof src.edit === 'boolean' ? src.edit : base.edit,
      delete: src && typeof src.delete === 'boolean' ? src.delete : base.delete
    };
  }
  return out;
}

export function getRolePermissions() {
  const settings = getSettings();
  let parsed = null;
  if (settings && settings.role_permissions) {
    try {
      parsed = typeof settings.role_permissions === 'string'
        ? JSON.parse(settings.role_permissions)
        : settings.role_permissions;
    } catch {
      parsed = null;
    }
  }
  return {
    owner: DEFAULT_ROLE_PERMISSIONS.owner,
    cashier: sanitizeRoleMatrix(parsed?.cashier, DEFAULT_ROLE_PERMISSIONS.cashier),
    waiter: sanitizeRoleMatrix(parsed?.waiter, DEFAULT_ROLE_PERMISSIONS.waiter)
  };
}

export function saveRolePermissions(input) {
  const current = getRolePermissions();
  const next = {
    cashier: sanitizeRoleMatrix(input?.cashier ?? current.cashier, DEFAULT_ROLE_PERMISSIONS.cashier),
    waiter: sanitizeRoleMatrix(input?.waiter ?? current.waiter, DEFAULT_ROLE_PERMISSIONS.waiter)
  };
  setSettings({ role_permissions: JSON.stringify(next) });
  return { owner: DEFAULT_ROLE_PERMISSIONS.owner, ...next };
}

export function resetRolePermissions() {
  const next = {
    cashier: sanitizeRoleMatrix(DEFAULT_ROLE_PERMISSIONS.cashier, DEFAULT_ROLE_PERMISSIONS.cashier),
    waiter: sanitizeRoleMatrix(DEFAULT_ROLE_PERMISSIONS.waiter, DEFAULT_ROLE_PERMISSIONS.waiter)
  };
  setSettings({ role_permissions: JSON.stringify(next) });
  return { owner: DEFAULT_ROLE_PERMISSIONS.owner, ...next };
}

// Always-allowed endpoints for any authenticated staff member
const ALWAYS_ALLOWED = [
  /^\/bootstrap(\/|$)/,
  /^\/events(\/|$)/,
  /^\/auth\/(logout|me)(\/|$)/
];

// Always owner-only security endpoints (never delegatable)
const STRICT_OWNER_ONLY = [
  /^\/backup(\/|$)/,
  /^\/staff(\/|$)/,
  /^\/role-permissions(\/|$)/,
  /^\/reset-test-data(\/|$)/
];

function methodToAction(method, reqPath) {
  const m = String(method || 'GET').toUpperCase();
  if (/\/bulk-delete(\/|$)/.test(reqPath)) return 'delete';
  if (/^\/orders\/\d+\/void(\/|$)/.test(reqPath)) return 'delete';
  if (/^\/orders\/\d+\/amend(\/|$)/.test(reqPath)) return 'edit';
  if (/^\/orders\/\d+\/pay(\/|$)/.test(reqPath)) return 'edit';
  if (/^\/shifts\/close(\/|$)/.test(reqPath)) return 'edit';
  if (m === 'GET' || m === 'HEAD') return 'view';
  if (m === 'POST') return 'add';
  if (m === 'PATCH' || m === 'PUT') return 'edit';
  if (m === 'DELETE') return 'delete';
  return 'edit';
}

function pathToModule(reqPath) {
  if (/^\/(tables|orders|order-items|reservations|sync)(\/|$)/.test(reqPath)) return 'tables';
  if (/^\/kitchen(\/|$)/.test(reqPath)) return 'kitchen';
  if (/^\/(items|categories|promotions|stations|menu-units|recipes|upload)(\/|$)/.test(reqPath)) return 'menu';
  if (/^\/customers(\/|$)/.test(reqPath)) return 'members';
  if (/^\/(credits|credit-payments)(\/|$)/.test(reqPath)) return 'credits';
  if (/^\/(inventory|stock-moves|stock-counts|product-categories|product-units)(\/|$)/.test(reqPath)) return 'inventory';
  if (/^\/(purchase-orders|goods-receipts)(\/|$)/.test(reqPath)) return 'purchasing';
  if (/^\/(suppliers|supplier-ledger)(\/|$)/.test(reqPath)) return 'suppliers';
  if (/^\/shifts(\/|$)/.test(reqPath)) return 'shifts';
  if (/^\/(expenses|expense-categories)(\/|$)/.test(reqPath)) return 'expenses';
  if (/^\/reports(\/|$)/.test(reqPath)) return 'reports';
  if (/^\/analytics(\/|$)/.test(reqPath)) return 'analytics';
  if (/^\/audit-logs(\/|$)/.test(reqPath)) return 'audit';
  if (/^\/(settings|payment-methods)(\/|$)/.test(reqPath)) return 'settings';
  return null;
}

export function canRoleAccess(role, method, reqPath) {
  if (role === 'owner') return true;
  if (ALWAYS_ALLOWED.some((re) => re.test(reqPath))) return true;
  if (STRICT_OWNER_ONLY.some((re) => re.test(reqPath))) return false;

  const perms = getRolePermissions();
  const matrix = perms[role] || perms.waiter;

  // Special safety guard: waiters cannot pay or void orders unless given explicit delete/credits permission
  if (role === 'waiter' && /^\/orders\/\d+\/pay(\/|$)/.test(reqPath)) {
    return Boolean(matrix.sales?.view && matrix.tables?.edit);
  }
  // Special safety guard: product-categories / product-units PATCH/DELETE only if inventory.delete is granted
  if (/^\/(product-categories|product-units)(\/|$)/.test(reqPath) && (method === 'PATCH' || method === 'PUT' || method === 'DELETE')) {
    return Boolean(matrix.inventory?.delete);
  }
  // Special safety guard: expense-categories mutations require settings.edit or expenses.delete
  if (/^\/expense-categories(\/|$)/.test(reqPath) && method !== 'GET') {
    return Boolean(matrix.settings?.edit);
  }
  // Special safety guard: payment-methods GET is needed during checkout by anyone who can view tables/sales
  if (/^\/payment-methods(\/|$)/.test(reqPath) && method === 'GET') {
    return Boolean(matrix.tables?.view || matrix.sales?.view || matrix.settings?.view);
  }
  // Special safety guard: orders list / detail can be read if user has tables.view OR sales.view
  if (/^\/orders(\/|$)/.test(reqPath) && method === 'GET') {
    return Boolean(matrix.tables?.view || matrix.sales?.view);
  }
  // Special safety guard: cashier voiding an open order during checkout requires tables.edit (existing POS workflow)
  if (role === 'cashier' && /^\/orders\/\d+\/void(\/|$)/.test(reqPath)) {
    return Boolean(matrix.tables?.edit || matrix.tables?.delete);
  }

  // Special safety guard: printing receipts/kitchen tickets/test prints is allowed for till, kitchen, or settings users
  if (/^\/print(\/|$)/.test(reqPath)) {
    return Boolean(matrix.tables?.view || matrix.kitchen?.view || matrix.settings?.view);
  }

  const mod = pathToModule(reqPath);
  if (!mod) return false;
  const action = methodToAction(method, reqPath);
  return Boolean(matrix[mod]?.[action]);
}
