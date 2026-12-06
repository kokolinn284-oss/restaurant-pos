import { Router } from 'express';
import { db } from '../db.js';
import { broadcast } from '../services/sse.js';

/* ============================================================
   Products setting — the master data every product row depends on:
   its category (အမျိုးအစား) and its unit (ယူနစ်). Both are real
   lookup tables, so a rename cascades to the rows that use it and a
   delete is refused while something still points at the row.
   ============================================================ */

export const productSettingsRouter = Router();

const fail = (res, e) => res.status(e.status || 500).json({ error: e.message });
const clean = (v, max = 60) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

function runTx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const notFound = (what) => { const e = new Error(`${what} မတွေ့ပါ`); e.status = 404; return e; };
const badInput = (msg) => { const e = new Error(msg); e.status = 400; return e; };
const inUse = (msg) => { const e = new Error(msg); e.status = 409; return e; };

/* ---------------- categories ---------------- */

export function listCategories() {
  return db.prepare(`
    SELECT c.id, c.name, c.sort,
      (SELECT COUNT(*) FROM inventory_items i
        WHERE i.deleted_at IS NULL AND i.category = c.name COLLATE NOCASE) AS count
    FROM inventory_categories c
    ORDER BY c.sort, c.name COLLATE NOCASE
  `).all();
}

function nextSort(table) {
  return (db.prepare(`SELECT COALESCE(MAX(sort), 0) AS s FROM ${table}`).get()?.s || 0) + 10;
}

function reorder(table, ids) {
  const upd = db.prepare(`UPDATE ${table} SET sort = ? WHERE id = ?`);
  runTx(() => ids.forEach((id, i) => upd.run((i + 1) * 10, Number(id))));
}

productSettingsRouter.get('/api/product-categories', (req, res) => res.json(listCategories()));

productSettingsRouter.post('/api/product-categories', (req, res) => {
  try {
    const name = clean(req.body?.name);
    if (!name) throw badInput('အမျိုးအစား အမည် ထည့်ပါ');
    if (db.prepare('SELECT id FROM inventory_categories WHERE name = ? COLLATE NOCASE').get(name)) {
      throw inUse('ဤအမျိုးအစား အမည် ရှိပြီးသားပါ');
    }
    const r = db.prepare('INSERT INTO inventory_categories (name, sort) VALUES (?, ?)').run(name, nextSort('inventory_categories'));
    broadcast('inventory');
    res.json({ ok: true, id: Number(r.lastInsertRowid), name });
  } catch (e) { fail(res, e); }
});

productSettingsRouter.post('/api/product-categories/reorder', (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    reorder('inventory_categories', ids);
    broadcast('inventory');
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

/* A rename moves every item that carried the old name, in one transaction. */
productSettingsRouter.patch('/api/product-categories/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM inventory_categories WHERE id = ?').get(id);
    if (!cur) throw notFound('အမျိုးအစား');
    const name = clean(req.body?.name);
    if (!name) throw badInput('အမျိုးအစား အမည် ထည့်ပါ');
    if (db.prepare('SELECT id FROM inventory_categories WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, id)) {
      throw inUse('ဤအမျိုးအစား အမည် ရှိပြီးသားပါ');
    }
    const moved = runTx(() => {
      db.prepare('UPDATE inventory_categories SET name = ? WHERE id = ?').run(name, id);
      return db.prepare('UPDATE inventory_items SET category = ? WHERE category = ? COLLATE NOCASE').run(name, cur.name).changes;
    });
    broadcast('inventory');
    res.json({ ok: true, name, moved });
  } catch (e) { fail(res, e); }
});

/* In use? The product rows must be re-filed first, never silently orphaned. */
productSettingsRouter.delete('/api/product-categories/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM inventory_categories WHERE id = ?').get(id);
    if (!cur) throw notFound('အမျိုးအစား');
    const used = db.prepare(`SELECT COUNT(*) AS c FROM inventory_items
      WHERE deleted_at IS NULL AND category = ? COLLATE NOCASE`).get(cur.name).c;
    if (used) throw inUse(`ပစ္စည္း ${used} ခု ဤအမျိုးအစားထဲ ရှိနေပါသည် — အရင်း ရွှေ့ပြီးမှ ဖျက်ပါ`);
    db.prepare('DELETE FROM inventory_categories WHERE id = ?').run(id);
    broadcast('inventory');
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

/* ---------------- units ---------------- */

export function listUnits() {
  return db.prepare(`
    SELECT u.id, u.name, u.short, u.sort,
      (SELECT COUNT(*) FROM inventory_items i
        WHERE i.deleted_at IS NULL AND (
          i.unit = u.name COLLATE NOCASE OR
          i.purchase_unit = u.name COLLATE NOCASE OR
          i.usage_unit = u.name COLLATE NOCASE)) AS count
    FROM inventory_units u
    ORDER BY u.sort, u.name COLLATE NOCASE
  `).all();
}

productSettingsRouter.get('/api/product-units', (req, res) => res.json(listUnits()));

productSettingsRouter.post('/api/product-units', (req, res) => {
  try {
    const name = clean(req.body?.name, 24);
    const short = clean(req.body?.short, 12);
    if (!name) throw badInput('ယူနစ် အမည် ထည့်ပါ');
    if (db.prepare('SELECT id FROM inventory_units WHERE name = ? COLLATE NOCASE').get(name)) {
      throw inUse('ဤယူနစ် ရှိပြီးသားပါ');
    }
    const r = db.prepare('INSERT INTO inventory_units (name, short, sort) VALUES (?, ?, ?)')
      .run(name, short, nextSort('inventory_units'));
    broadcast('inventory');
    res.json({ ok: true, id: Number(r.lastInsertRowid), name, short });
  } catch (e) { fail(res, e); }
});

productSettingsRouter.post('/api/product-units/reorder', (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    reorder('inventory_units', ids);
    broadcast('inventory');
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

/* Renaming a unit rewrites every item that referenced it. */
productSettingsRouter.patch('/api/product-units/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM inventory_units WHERE id = ?').get(id);
    if (!cur) throw notFound('ယူနစ်');
    const name = req.body?.name === undefined ? cur.name : clean(req.body.name, 24);
    const short = req.body?.short === undefined ? cur.short : clean(req.body.short, 12);
    if (!name) throw badInput('ယူနစ် အမည် ထည့်ပါ');
    if (db.prepare('SELECT id FROM inventory_units WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, id)) {
      throw inUse('ဤယူနစ် ရှိပြီးသားပါ');
    }
    const moved = runTx(() => {
      db.prepare('UPDATE inventory_units SET name = ?, short = ? WHERE id = ?').run(name, short, id);
      if (name === cur.name) return 0;
      return db.prepare(`UPDATE inventory_items SET
          unit = CASE WHEN unit = ? COLLATE NOCASE THEN ? ELSE unit END,
          purchase_unit = CASE WHEN purchase_unit = ? COLLATE NOCASE THEN ? ELSE purchase_unit END,
          usage_unit = CASE WHEN usage_unit = ? COLLATE NOCASE THEN ? ELSE usage_unit END
        WHERE unit = ? COLLATE NOCASE OR purchase_unit = ? COLLATE NOCASE OR usage_unit = ? COLLATE NOCASE`)
        .run(cur.name, name, cur.name, name, cur.name, name, cur.name, cur.name, cur.name).changes;
    });
    broadcast('inventory');
    res.json({ ok: true, name, short, moved });
  } catch (e) { fail(res, e); }
});

productSettingsRouter.delete('/api/product-units/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const cur = db.prepare('SELECT * FROM inventory_units WHERE id = ?').get(id);
    if (!cur) throw notFound('ယူနစ်');
    const used = db.prepare(`SELECT COUNT(*) AS c FROM inventory_items
      WHERE deleted_at IS NULL AND (unit = ? COLLATE NOCASE OR purchase_unit = ? COLLATE NOCASE OR usage_unit = ? COLLATE NOCASE)`)
      .get(cur.name, cur.name, cur.name).c;
    if (used) throw inUse(`ပစ္စည္း ${used} ခု ဤယူနစ် သုံးနေပါသည် — အရင်း ပြောင်းပြီးမှ ဖျက်ပါ`);
    db.prepare('DELETE FROM inventory_units WHERE id = ?').run(id);
    broadcast('inventory');
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

