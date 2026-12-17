import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('data/pos.db', { readOnly: true });
console.log('menu_items cols:', db.prepare("PRAGMA table_info(menu_items)").all().map(c => c.name).join(','));
console.table(db.prepare('SELECT * FROM menu_items LIMIT 4').all());
console.log('count:', db.prepare('SELECT COUNT(*) c FROM menu_items').get().c);
