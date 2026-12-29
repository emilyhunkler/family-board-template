// Screens ask for the board every minute. Working it out each time went over Cloudflare's free CPU limit
// (Dec 28), so the board is saved and handed back as is until something on it could have changed.
// These tests check that a saved board is never out of date in a way a family would see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as A from '../src/lib/auth.js';

function fakeD1(db, seen) {
  return { prepare(sql) { seen?.push(sql); const st = db.prepare(sql); let args = []; const o = {
    bind(...a) { args = a; return o; },
    async first(col) { const r = st.get(...args); return r ? (col ? r[col] : { ...r }) : null; },
    async all() { return { results: st.all(...args).map((r) => ({ ...r })) }; },
    async run() { const r = st.run(...args); return { meta: { last_row_id: Number(r.lastInsertRowid), changes: r.changes } }; } }; return o; } };
}

test('the board is saved between looks, and anything sent to it shows on the next look', async (t) => {
  const db = new DatabaseSync(':memory:'); const dir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(f, dir), 'utf8'));
  const ics = readFileSync(new URL('../public/sample.ics', import.meta.url), 'utf8');
  const seen = []; const env = { DB: fakeD1(db, seen), ASSETS: { fetch: async () => new Response(ics) } };
  const realFetch = globalThis.fetch; globalThis.fetch = async () => { throw new Error('no network in tests'); }; t.after(() => { globalThis.fetch = realFetch; });
  const { default: worker } = await import('../src/worker.js');
  const now = new Date().toISOString();
  db.prepare("INSERT OR IGNORE INTO households(id,name,created_at) VALUES(2,'Second',?)").run(now);
  db.prepare("INSERT INTO users(email,name,household_id,pw_hash,created_at) VALUES('mom@example.com','Mom',1,'google',?)").run(now);
  db.prepare("INSERT INTO users(email,name,household_id,pw_hash,created_at) VALUES('two@example.com','Two',2,'google',?)").run(now);
  const mom = await A.createSession(env, { userId: 1, householdId: 1, kind: 'parent', label: 'phone' });
  const kitchen = await A.createSession(env, { userId: 1, householdId: 1, kind: 'display', label: 'Kitchen display' });
  const other = await A.createSession(env, { userId: 2, householdId: 2, kind: 'parent', label: 'phone' });
  const call = async (tok, path, method = 'GET', body) => { const r = await worker.fetch(new Request('https://board.test' + path, { method, headers: { cookie: 'fbs=' + tok, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} }); return { status: r.status, ...JSON.parse(await r.text()) }; };
  const workedOut = () => seen.some((s) => s.includes('FROM day_plans'));

  await call(kitchen, '/api/board'); // the first look also fetches the calendar and weather, which counts as a refresh
  const a = await call(kitchen, '/api/board');
  seen.length = 0; const b = await call(kitchen, '/api/board');
  assert.equal(workedOut(), false, 'the second look uses the saved board');
  const { now: n1, ...restA } = a; const { now: n2, ...restB } = b;
  assert.deepEqual(restB, restA, 'and it is the same board'); assert.ok(n2 >= n1, 'with the time of this look');
  assert.equal(b.me.kind, 'display'); assert.equal((await call(mom, '/api/board')).me.kind, 'parent', 'who is looking is never saved with the board');

  assert.equal((await call(kitchen, '/api/grocery', 'POST', { text: 'milk' })).ok, true);
  seen.length = 0; const c = await call(kitchen, '/api/board');
  assert.equal(workedOut(), true); assert.ok(c.groceries.some((g) => g.text === 'milk'), 'a new grocery shows at once');

  assert.equal((await call(mom, '/api/units', 'POST', { units: 'celsius' })).ok, true);
  assert.equal((await call(kitchen, '/api/board')).config.weather.units, 'celsius', 'a settings change shows at once');

  assert.deepEqual((await call(other, '/api/board')).groceries, [], 'another family has its own board');
  assert.ok((await call(kitchen, '/api/board')).groceries.some((g) => g.text === 'milk'));

  // The 15-minute job refreshing the calendar or weather means a new board too.
  seen.length = 0; await call(kitchen, '/api/board'); assert.equal(workedOut(), false);
  db.prepare("UPDATE cache SET fetched_at=? WHERE key<>'board' AND household_id=1").run(new Date(Date.now() + 1000).toISOString());
  seen.length = 0; await call(kitchen, '/api/board'); assert.equal(workedOut(), true);

  // A look at another day is always worked out.
  seen.length = 0; const d = await call(kitchen, '/api/board?date=2026-01-05'); assert.equal(workedOut(), true); assert.equal(d.today, '2026-01-05');
});
