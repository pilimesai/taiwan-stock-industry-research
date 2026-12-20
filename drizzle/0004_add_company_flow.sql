CREATE TABLE company_flow (
  date TEXT NOT NULL,
  code TEXT NOT NULL,
  net_amount INTEGER NOT NULL DEFAULT 0,
  foreign_amount INTEGER NOT NULL DEFAULT 0,
  trust_amount INTEGER NOT NULL DEFAULT 0,
  dealer_amount INTEGER NOT NULL DEFAULT 0,
  trade_value INTEGER NOT NULL DEFAULT 0,
  close_x100 INTEGER NOT NULL DEFAULT 0,
  change_x100 INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, code)
);
--> statement-breakpoint
CREATE INDEX company_flow_code ON company_flow (code);
