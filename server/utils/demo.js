/* Demo mode — a public showcase instance where strangers may drive the till.

   POS_DEMO=1 freezes the screens a visitor could leave broken for the next one (master data
   deletion, bulk writes, shop settings, staff PINs, role grants, DB download) while every
   transactional flow keeps working: open a bill, send to kitchen, split, pay, void, take
   payment, count stock. The rule is "you may add and use, you may not destroy or
   reconfigure" — a prospect still sees the app run, and the shop it demonstrates cannot be
   vandalised into an empty menu.

   Nothing here replaces the nightly reset (scripts/reset-demo.mjs): bills, expenses and audit
   rows still pile up, and that is the point of a demo. This only stops the unrecoverable kind
   of damage — the one where the fixtures are gone and the next visitor sees a blank screen.

   On the shop instance POS_DEMO must be unset, so every check below is inert: the guard is
   mounted for all deployments but returns immediately when the flag is off.
*/

export const DEMO_ENV = 'POS_DEMO';
export const isDemo = () => process.env[DEMO_ENV] === '1';

/* The reason a request was refused, in the language the rest of the API answers in. */
export const DEMO_BLOCKED = 'ဒီနေရာသည် နမူနာကြည့်ရှုရန်သာ — ဖျက်ရန်/ပြင်ဆင်ရန် ခွင့် မပြုပါ';

/* Free text the host writes themselves (e.g. "Owner 1234 · Cashier 1111 · Waiter 2222") and the
   login card shows so a visitor knows what to type. Never generated from the seeded PINs: a demo
   host changes them, and a hint that outlives the change is worse than no hint. */
export const demoHint = () => (isDemo() ? String(process.env.POS_DEMO_HINT || '').trim() : '');

/* Path patterns are matched against req.path with the /api prefix already stripped, which is
   how the routers are mounted in server/index.js and how middleware/auth.js builds its deny
   lists. `del`/`writ` are the HTTP methods each rule answers to. */
const FROZEN = [
  {
    why: 'master data deletion — an emptied menu or floor makes the demo useless for the next visitor',
    del: /^(items|categories|promotions|tables|suppliers|inventory|product-categories|product-units|expense-categories|payment-methods|customers|stations|menu-units)(\/|$)/,
  },
  {
    why: 'bulk writes — one request can rewrite or delete the whole catalogue',
    del: /^(items|inventory)\/bulk-delete$/,
    writ: /^(items|inventory)\/bulk-(delete|import)$/,
  },
  {
    why: 'shop configuration: name, tax and service rates, footer, printer target',
    writ: /^settings(\/|$)/,
  },
  {
    why: 'staff accounts and PINs — a stranger could lock the demo owner out of their own screen',
    writ: /^staff(\/|$)/,
  },
  {
    why: 'role grants — stripping Cashier would hide half the app from the next visitor',
    writ: /^role-permissions(\/|$)/,
  },
  {
    why: 'the whole database is downloadable behind this endpoint',
    read: /^backup$/,
  },
  {
    why: 'wipes all transactional demo data — a visitor would leave the showcase empty',
    read: /^reset-test-data(\/|$)/,
    writ: /^reset-test-data(\/|$)/,
  },
];

const allowed = (methods, path) => methods.test(path);

/* Returns the rule that blocks this request, or null when the request is free to proceed. */
export function demoRuleFor(method, apiPath) {
  const path = String(apiPath || '').replace(/^\//, '');
  const m = String(method || 'GET').toUpperCase();
  for (const rule of FROZEN) {
    if (rule.read && m === 'GET' && rule.read.test(path)) return rule;
    if (rule.del && m === 'DELETE' && rule.del.test(path)) return rule;
    if (rule.writ && /^(POST|PATCH|PUT)$/.test(m) && allowed(rule.writ, path)) return rule;
  }
  return null;
}

export function demoGuard(req, res, next) {
  if (!isDemo()) return next();
  const rule = demoRuleFor(req.method, req.path);
  if (!rule) return next();
  /* Logged so a demo host shows *what* visitors keep trying, without leaking the row. */
  console.log(`[demo] ${req.method} /api${req.path} refused — ${rule.why}`);
  return res.status(403).json({ error: DEMO_BLOCKED, demo: true });
}
