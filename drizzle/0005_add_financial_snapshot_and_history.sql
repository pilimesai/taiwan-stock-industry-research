CREATE TABLE fin_snapshot (
  code TEXT PRIMARY KEY,
  rev_ym TEXT NOT NULL DEFAULT '',
  rev_amount REAL,
  rev_yoy REAL,
  rev_cum_yoy REAL,
  is_period TEXT NOT NULL DEFAULT '',
  eps_ytd REAL,
  revenue_ytd REAL,
  gross_ytd REAL,
  op_ytd REAL,
  net_ytd REAL,
  bs_period TEXT NOT NULL DEFAULT '',
  assets REAL,
  liabilities REAL,
  equity REAL,
  current_assets REAL,
  current_liabilities REAL,
  bvps REAL,
  val_date TEXT NOT NULL DEFAULT '',
  close REAL,
  pe REAL,
  pb REAL,
  yield_pct REAL,
  dps REAL
);
--> statement-breakpoint
CREATE TABLE fin_history (
  code TEXT NOT NULL,
  kind TEXT NOT NULL,
  period TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  fetched_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (code, kind, period)
);
