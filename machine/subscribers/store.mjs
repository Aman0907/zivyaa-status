/**
 * The subscriber list and what has been mailed, in one SQLite file on the status machine (/var/lib/zivyaa-status). Node's
 * own SQLite (node:sqlite), so nothing outside Node is needed to read or write it. Kept: the address, the systems chosen,
 * when it was confirmed — nothing about the person beyond that. An address never confirmed is erased after 7 days.
 */
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS subscribers (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, systems TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL, confirmed_at TEXT, asked_at TEXT);
    CREATE TABLE IF NOT EXISTS mailed (key TEXT PRIMARY KEY, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cursor (name TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  const row = (r) => (r ? { id: r.id, email: r.email, systems: JSON.parse(r.systems), confirmed: !!r.confirmed_at, askedAt: r.asked_at } : null);
  const now = () => new Date().toISOString();
  return {
    db,
    byEmail: (email) => row(db.prepare('SELECT * FROM subscribers WHERE email = ?').get(email)),
    byId: (id) => row(db.prepare('SELECT * FROM subscribers WHERE id = ?').get(id)),
    /** A new address (unconfirmed) or the one already there, with its systems set to the new choice if not yet confirmed. */
    subscribe(email, systems) {
      const had = row(db.prepare('SELECT * FROM subscribers WHERE email = ?').get(email));
      if (had) {
        if (!had.confirmed) db.prepare('UPDATE subscribers SET systems = ? WHERE id = ?').run(JSON.stringify(systems), had.id);
        return { ...had, systems: had.confirmed ? had.systems : systems };
      }
      const id = randomBytes(16).toString('hex');
      db.prepare('INSERT INTO subscribers (id, email, systems, created_at) VALUES (?, ?, ?, ?)').run(id, email, JSON.stringify(systems), now());
      return { id, email, systems, confirmed: false, askedAt: null };
    },
    markAsked: (id) => db.prepare('UPDATE subscribers SET asked_at = ? WHERE id = ?').run(now(), id),
    confirm: (id) => db.prepare('UPDATE subscribers SET confirmed_at = COALESCE(confirmed_at, ?) WHERE id = ?').run(now(), id),
    setSystems: (id, systems) => db.prepare('UPDATE subscribers SET systems = ? WHERE id = ?').run(JSON.stringify(systems), id),
    erase: (id) => db.prepare('DELETE FROM subscribers WHERE id = ?').run(id).changes > 0,
    eraseUnconfirmed: (days = 7) => db.prepare("DELETE FROM subscribers WHERE confirmed_at IS NULL AND created_at < ?").run(new Date(Date.now() - days * 86400e3).toISOString()).changes,
    confirmed: () => db.prepare('SELECT * FROM subscribers WHERE confirmed_at IS NOT NULL').all().map(row),
    /** True the first time a key is seen — so each event is mailed once, however often the watcher runs. */
    firstTime: (key) => db.prepare('INSERT OR IGNORE INTO mailed (key, at) VALUES (?, ?)').run(key, now()).changes > 0,
    getCursor: (name) => db.prepare('SELECT value FROM cursor WHERE name = ?').get(name)?.value ?? null,
    setCursor: (name, value) => db.prepare('INSERT INTO cursor (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value').run(name, value),
  };
}
