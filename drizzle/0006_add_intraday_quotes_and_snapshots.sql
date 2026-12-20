CREATE TABLE intraday_quotes (
  code TEXT PRIMARY KEY,
  date TEXT NOT NULL DEFAULT '',
  time TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  prev_close REAL NOT NULL DEFAULT 0,
  volume_lots INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE intraday_snapshots (
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  kind TEXT NOT NULL,
  sector_id TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  share REAL NOT NULL DEFAULT 0,
  wtd_change REAL NOT NULL DEFAULT 0,
  up INTEGER NOT NULL DEFAULT 0,
  down INTEGER NOT NULL DEFAULT 0,
  flat INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, time, kind, sector_id)
);
