// Tasks for the grown-ups: anyone in the family can ask Mom or Dad to do something, with a day and maybe a time.
// Works with each family's own grown-ups (their ids from settings), never fixed names.

const DAY = /^\d{4}-\d{2}-\d{2}$/; const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const KEEP_DONE_MS = 2 * 86400000; // a done task stays on the board two days, so everyone sees it was done

// A new task from the board: who it's for, what, and when. Returns { task } or { error } in kid-friendly words.
export function cleanTask(body, parents) {
  const p = (parents || []).find((x) => x.id === body?.who); if (!p) return { error: 'Pick which grown-up it’s for' };
  const title = String(body?.title || '').replace(/\s+/g, ' ').trim().slice(0, 120); if (!title) return { error: 'What should they do?' };
  const date = DAY.test(String(body?.date || '')) ? body.date : null;
  const time = date && TIME.test(String(body?.time || '')) ? body.time : null; // a time only means something with a day
  return { task: { who: p.id, title, due_date: date, due_time: time }, parent: p };
}

// Open tasks first (soonest due first, no day last), then the ones done in the last two days.
export function sortForBoard(rows, now = Date.now()) {
  const due = (t) => (t.due_date || '9999-99-99') + ' ' + (t.due_time || '99:99');
  const open = rows.filter((t) => !t.done_at).sort((a, b) => due(a).localeCompare(due(b)) || a.id - b.id);
  const done = rows.filter((t) => t.done_at && now - Date.parse(t.done_at) < KEEP_DONE_MS).sort((a, b) => b.done_at.localeCompare(a.done_at));
  return [...open, ...done];
}
export const doneSince = (now = Date.now()) => new Date(now - KEEP_DONE_MS).toISOString();

// 12-hour time for a notification ("3:30 PM").
export function clock12(hhmm) { if (!hhmm) return ''; const [h, m] = hhmm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
// "today at 3:30 PM", "by Friday", "" — for notifications and the morning message.
export function whenText(t, today, addDays) {
  if (!t.due_date) return '';
  const at = t.due_time ? ` at ${clock12(t.due_time)}` : '';
  if (t.due_date === today) return `today${at}`;
  if (t.due_date === addDays(today, 1)) return `tomorrow${at}`;
  const wd = new Date(t.due_date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  return t.due_date < today ? `from ${wd}` : t.due_date <= addDays(today, 6) ? `by ${wd}${at}` : `by ${new Date(t.due_date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}${at}`;
}
