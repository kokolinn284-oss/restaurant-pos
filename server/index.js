import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DATA_DIR, db } from './db.js';
import { timezoneReport, YANGON_OFFSET_MINUTES } from './utils/helpers.js';
import { isDemo, demoGuard } from './utils/demo.js';

// Middleware & Services
import { authMiddleware } from './middleware/auth.js';
import { clients, publicClients, handleEvents, handleCatalogEvents } from './services/sse.js';
import { startHousekeeping } from './services/cleanup.js';

// Modular Routes
import { authRouter } from './routes/auth.js';
import { catalogRouter } from './routes/catalog.js';
import { tablesRouter } from './routes/tables.js';
import { menuRouter } from './routes/menu.js';
import { ordersRouter } from './routes/orders.js';
import { kitchenRouter } from './routes/kitchen.js';
import { reportsRouter } from './routes/reports.js';
import { inventoryRouter } from './routes/inventory.js';
import { productSettingsRouter } from './routes/productsettings.js';
import { financeRouter } from './routes/finance.js';
import { settingsRouter } from './routes/settings.js';
import { manifestRouter } from './routes/manifest.js';
import { purchasingRouter } from './routes/purchasing.js';
import { analyticsRouter } from './routes/analytics.js';
import { auditRouter } from './routes/audit.js';

const app = express();
const PORT = process.env.PORT || 3000;

if (process.env.POS_TRUST_PROXY === '1') app.set('trust proxy', 1);

app.use(express.json({ limit: '10mb' }));

const DOC_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  // only matters if a hoster ever serves the PWA from another origin than the API
  res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count, X-Total-Outstanding');
  // /uploads carries its own stricter CSP from the mount below.
  if (!req.path.startsWith('/uploads')) res.setHeader('Content-Security-Policy', DOC_CSP);
  // Only meaningful once the hoster terminates TLS; needs POS_TRUST_PROXY=1.
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
app.use('/uploads', (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'");
  next();
}, express.static(UPLOADS_DIR), (req, res) => {
  // express.static calls next() on a miss, which used to fall through to the SPA
  // fallback and hand back index.html with a 200 for a nonexistent image.
  res.status(404).json({ error: 'ဖိုင် မတွေ့ရပါ' });
});

// Realtime SSE endpoints (staff authenticated + sanitized public catalog stream)
app.get('/api/events', handleEvents);
app.get('/api/catalog/events', handleCatalogEvents);

// Public / Unauthenticated routes & customer catalog
app.use(authRouter);
app.use(catalogRouter);

// Authentication & Role-based Authorization Middleware for protected API
app.use('/api', authMiddleware);

// Demo instances freeze master data and configuration (POS_DEMO=1, inert otherwise).
app.use('/api', demoGuard);

// Mount modular feature routers
app.use(tablesRouter);
app.use(menuRouter);
app.use(ordersRouter);
app.use(kitchenRouter);
app.use(reportsRouter);
app.use(inventoryRouter);
app.use(productSettingsRouter);
app.use(financeRouter);
app.use(settingsRouter);
app.use(purchasingRouter);
app.use(analyticsRouter);
app.use(auditRouter);

/* Empty bills left behind (table tapped, nothing ordered) go back to the floor. */
startHousekeeping();

// Dynamic PWA manifests must be served before the static SPA so live shop branding
// (name / theme colour / logo icons) wins over the copies baked into dist/.
app.use(manifestRouter);

// Static frontend SPA serving
const dist = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(dist, 'index.html'));
  });
}

// Global JSON error handler (prevents HTML stack traces on malformed JSON or uncaught errors)
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ error: 'JSON ဒေတာ ပုံစံ မမှန်ပါ' });
  }
  const status = Number(err?.status) || 500;
  console.error('[server error]', err?.stack || err);
  res.status(status).json({
    error: status >= 500 ? 'ဆာဗာ အမှား ဖြစ်ပွားပါသည်' : (err?.message || 'တောင်းဆိုမှု မအောင်မြင်ပါ')
  });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(nets)) {
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
  }
  console.log(`POS server: http://localhost:${PORT}`);
  if (isDemo()) console.log('[demo] POS_DEMO=1 — showcase mode: master data deletion, settings, staff, role grants and backup download are frozen');
  for (const ip of ips) console.log(`  Network:  http://${ip}:${PORT}`);
  const tz = timezoneReport();
  if (tz.offsetMinutes !== YANGON_OFFSET_MINUTES) {
    const abs = Math.abs(tz.offsetMinutes) / 60;
    const label = `${tz.offsetMinutes >= 0 ? '+' : '-'}${abs}`;
    console.warn(`[tz] process timezone is ${tz.timeZone} (UTC${label}) — daily cutoffs will not match Myanmar midnight. Start with TZ=Asia/Yangon`);
  } else if (!tz.consistent) {
    console.warn(`[tz] Node sees UTC+6.5 but SQLite reports ${tz.sqliteOffsetMinutes ?? 'unknown'} — rows are written in the SQLite zone, so daily cutoffs stay wrong. Install tzdata or set TZ to a fixed offset (TZ='<-0630>+6:30')`);
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received — closing server…`);
  for (const res of clients) { try { res.end(); } catch {} }
  clients.clear();
  for (const res of publicClients) { try { res.end(); } catch {} }
  publicClients.clear();
  server.close(() => {
    try { db.close(); } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 8000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

export default app;
