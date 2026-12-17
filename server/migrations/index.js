import fs from 'node:fs';
import path from 'node:path';

const DIR = import.meta.dirname;
const FILE_RE = /^(\d{3})_.*\.sql$/;

/* Split on ';' — the DDL here is plain, no triggers or string literals with ';'. */
function splitStatements(sql) {
  return sql
    .split(/\r?\n/)
    .map(line => line.replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map(s => s.trim())
    .filter(Boolean);
}

/* Tolerate re-running an ALTER/INDEX on a database that was patched by hand. */
const IDEMPOTENT = /duplicate column name|already exists/i;

export function runMigrations(db) {
  const files = fs.readdirSync(DIR).filter(f => FILE_RE.test(f)).sort();
  const current = Number(db.prepare('PRAGMA user_version').get()?.user_version) || 0;
  const applied = [];
  for (const file of files) {
    const version = Number(file.slice(0, 3));
    if (version <= current) continue;
    const statements = splitStatements(fs.readFileSync(path.join(DIR, file), 'utf8'));
    db.exec('BEGIN');
    try {
      for (const stmt of statements) {
        try { db.exec(stmt); } catch (e) { if (!IDEMPOTENT.test(String(e.message))) throw e; }
      }
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${e.message}`);
    }
    applied.push(file);
  }
  return applied;
}

export function schemaVersion(db) {
  return Number(db.prepare('PRAGMA user_version').get()?.user_version) || 0;
}
