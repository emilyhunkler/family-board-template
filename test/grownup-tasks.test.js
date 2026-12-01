// Tasks for the grown-ups: anyone can ask Mom or Dad to do something by a day and time, and tick it off.
// Each family's own grown-ups, never another family's, and removing one is for grown-ups.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as A from '../src/lib/auth.js';
import * as GT from '../src/lib/grownups.js';
import { addDaysYmd } from '../src/lib/ical.js';

const parents = [{ id: 'mama', name: 'Mama' }, { id: 'papa', name: 'Papa' }];

test('a task needs one of this family\'s grown-ups and something to do; a time only goes with a day', () => {
  assert.equal(GT.cleanTask({ who: 'parent1', title: 'x' }, parents).error, 'Pick which grown-up it’s for');
  assert.equal(GT.cleanTask({ who: 'mama', title: '   ' }, parents).error, 'What should they do?');
  assert.deepEqual(GT.cleanTask({ who: 'mama', title: ' Review  the deck ', date: '2026-12-03', time: '15:30' }, parents).task, { who: 'mama', title: 'Review the deck', due_date: '2026-12-03', due_time: '15:30' });
  assert.deepEqual(GT.cleanTask({ who: 'papa', title: 'Call', time: '15:30' }, parents).task, { who: 'papa', title: 'Call', due_date: null, due_time: null });
  assert.equal(GT.cleanTask({ who: 'papa', title: 'Call', date: 'soon', time: '25:00' }, parents).task.due_date, null);
});

test('soonest first, any-day tasks after, done ones at the end for two days', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  const rows = [{ id: 1, due_date: null }, { id: 2, due_date: '2026-12-03', due_time: '09:00' }, { id: 3, due_date: '2026-12-02' }, { id: 4, due_date: '2026-12-01', done_at: '2026-12-02T10:00:00Z' }, { id: 5, done_at: '2026-11-28T10:00:00Z' }];
  assert.deepEqual(GT.sortForBoard(rows, now).map((r) => r.id), [3, 2, 1, 4]);
  assert.equal(GT.whenText({ due_date: '2026-12-02', due_time: '15:30' }, '2026-12-02', addDaysYmd), 'today at 3:30 PM');
  assert.equal(GT.whenText({ due_date: '2026-12-03' }, '2026-12-02', addDaysYmd), 'tomorrow');
  assert.equal(GT.whenText({ due_date: '2026-12-04', due_time: '09:05' }, '2026-12-02', addDaysYmd), 'by Friday at 9:05 AM');
});

function fakeD1(db) {
  return { prepare(sql) { const st = db.prepare(sql); let args = []; const o = {
    bind(...a) { args = a; return o; },
    async first(col) { const r = st.get(...args); return r ? (col ? r[col] : { ...r }) : null; },
    async all() { return { results: st.all(...args).map((r) => ({ ...r })) }; },
    async run() { const r = st.run(...args); return { meta: { last_row_id: Number(r.lastInsertRowid), changes: r.changes } }; } }; return o; } };
}

test('on the board: add for a grown-up, tick it off, only grown-ups remove, other families never see it', async (t) => {
  const db = new DatabaseSync(':memory:'); const dir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(f, dir), 'utf8'));
  const ics = readFileSync(new URL('../public/sample.ics', import.meta.url), 'utf8');
  const env = { DB: fakeD1(db), ASSETS: { fetch: async () => new Response(ics) } };
  const realFetch = globalThis.fetch; globalThis.fetch = async () => { throw new Error('no network in tests'); }; t.after(() => { globalThis.fetch = realFetch; });
  const { default: worker } = await import('../src/worker.js');
  const now = new Date().toISOString();
  db.prepare("INSERT OR IGNORE INTO households(id,name,created_at) VALUES(2,'Second',?)").run(now);
  db.prepare("INSERT INTO users(email,name,person_id,household_id,pw_hash,created_at) VALUES('dad@example.com','Dad','parent2',1,'google',?)").run(now);
  db.prepare("INSERT INTO users(email,name,household_id,pw_hash,created_at) VALUES('two@example.com','Two',2,'google',?)").run(now);
  const dad = await A.createSession(env, { userId: 1, householdId: 1, kind: 'parent', label: 'phone' });
  const kitchen = await A.createSession(env, { userId: 1, householdId: 1, kind: 'display', label: 'Kitchen display' });
  const other = await A.createSession(env, { userId: 2, householdId: 2, kind: 'parent', label: 'phone' });
  const call = async (tok, path, method = 'GET', body) => { const r = await worker.fetch(new Request('https://board.test' + path, { method, headers: { cookie: 'fbs=' + tok, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} }); return { status: r.status, ...JSON.parse(await r.text()) }; };

  const b0 = await call(dad, '/api/board'); assert.deepEqual(b0.grownupTasks, []);
  const add = await call(dad, '/api/grownup-task', 'POST', { who: 'parent1', title: 'Review the field trip form', date: b0.today, time: '17:00', from: 'Someone else' });
  assert.equal(add.ok, true);
  assert.equal((await call(kitchen, '/api/grownup-task', 'POST', { who: 'parent2', title: 'Sign my reading log', from: 'Alex' })).ok, true);
  assert.equal((await call(dad, '/api/grownup-task', 'POST', { who: 'grandma', title: 'x' })).status, 400, 'only this family\'s grown-ups');

  let b = await call(dad, '/api/board');
  assert.deepEqual(b.grownupTasks.map((x) => [x.who, x.title, x.from_who, x.due_time]), [['parent1', 'Review the field trip form', 'Dad', '17:00'], ['parent2', 'Sign my reading log', 'Alex', null]], 'a signed-in grown-up is always named as who asked');
  assert.deepEqual((await call(other, '/api/board')).grownupTasks, [], 'another family sees nothing');
  assert.equal((await call(other, '/api/grownup-task/' + add.id, 'POST', { done: true })).status, 404);

  assert.equal((await call(kitchen, '/api/grownup-task/' + add.id, 'POST', { done: true })).done, true);
  b = await call(dad, '/api/board'); assert.ok(b.grownupTasks.at(-1).done_at, 'done ones stay, at the end');
  assert.equal((await call(kitchen, '/api/grownup-task/' + add.id, 'POST', { done: false })).done, false);

  assert.equal((await call(kitchen, '/api/grownup-task/' + add.id, 'DELETE')).status, 403, 'the kitchen screen needs the PIN to remove one');
  assert.equal((await call(dad, '/api/grownup-task/' + add.id, 'DELETE')).ok, true);
  assert.equal((await call(dad, '/api/board')).grownupTasks.length, 1);
});
