// In-memory stand-ins for the D1 and R2 bindings, for tests and the local server only.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function createLocalD1() {
  const database = new DatabaseSync(':memory:');
  const directory = resolve('migrations');
  for (const file of readdirSync(directory).filter((name) => name.endsWith('.sql')).sort()) database.exec(readFileSync(join(directory, file), 'utf8'));
  const statement = (sql, values = []) => ({
    sql, values,
    bind: (...next) => statement(sql, next),
    run: async () => { database.prepare(sql).run(...values); return { success: true }; },
    all: async () => ({ results: database.prepare(sql).all(...values).map((row) => ({ ...row })) }),
    first: async () => { const row = database.prepare(sql).get(...values); return row ? { ...row } : null; },
  });
  return {
    prepare: (sql) => statement(sql),
    async batch(statements) {
      database.exec('BEGIN');
      try { for (const item of statements) database.prepare(item.sql).run(...item.values); database.exec('COMMIT'); }
      catch (error) { database.exec('ROLLBACK'); throw error; }
      return statements.map(() => ({ success: true }));
    },
  };
}

export function createLocalR2() {
  const objects = new Map();
  return {
    objects,
    async put(key, value) { objects.set(key, new Uint8Array(value).slice()); },
    async get(key) {
      const bytes = objects.get(key);
      return bytes ? { body: new Blob([bytes]).stream(), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } : null;
    },
    async delete(key) { objects.delete(key); },
  };
}
