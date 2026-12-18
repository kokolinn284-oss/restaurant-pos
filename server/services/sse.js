import { getStaffByToken, bearer } from '../middleware/auth.js';

export const clients = new Set();
export const publicClients = new Set();
const PUBLIC_EVENT_TYPES = new Set(['orders', 'tables', 'menu', 'settings']);

export function broadcast(type, payload = {}) {
  const msg = `data: ${JSON.stringify({ type, ...payload })}\n\n`;
  for (const res of clients) {
    try { res.write(msg); } catch { clients.delete(res); }
  }
  if (PUBLIC_EVENT_TYPES.has(type) && publicClients.size > 0) {
    const pubMsg = `data: ${JSON.stringify({ type: 'catalog_update' })}\n\n`;
    for (const res of publicClients) {
      try { res.write(pubMsg); } catch { publicClients.delete(res); }
    }
  }
}

function attachStream(req, res, pool) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    // nginx/Varnish style edges (Hostinger's hcdn included) hold the response until the buffer
    // fills, so the stream never opens; this asks that hop to pass bytes through as written.
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  pool.add(res);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
  req.on('close', () => { clearInterval(ping); pool.delete(res); });
}

export function handleEvents(req, res) {
  const token = bearer(req) || String(req.query.token || '');
  const staff = getStaffByToken(token);
  if (!staff) return res.status(401).json({ error: 'ပြန်လည် ဝင်ရောက်ပါ' });
  attachStream(req, res, clients);
}

export function handleCatalogEvents(req, res) {
  attachStream(req, res, publicClients);
}
