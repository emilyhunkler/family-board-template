-- Tasks for the grown-ups: anyone in the family can ask Mom or Dad to do something, with a day (and a time if
-- it matters). "who" is the grown-up's id from the family's settings. Done tasks stay a couple of days, then drop off the board.
CREATE TABLE IF NOT EXISTS grownup_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id INTEGER NOT NULL DEFAULT 1,
  who TEXT NOT NULL,
  title TEXT NOT NULL,
  due_date TEXT,
  due_time TEXT,
  from_who TEXT,
  created_at TEXT NOT NULL,
  done_at TEXT,
  done_by TEXT
);
CREATE INDEX IF NOT EXISTS grownup_tasks_hh ON grownup_tasks(household_id, done_at);
