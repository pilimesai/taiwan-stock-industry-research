DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE companies (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  full_name TEXT NOT NULL,
  industry_code TEXT NOT NULL,
  market TEXT NOT NULL,
  capital INTEGER NOT NULL DEFAULT 0,
  listed_date TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  data_date TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE industry_marks (
  code TEXT PRIMARY KEY,
  starred INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE company_stars (
  code TEXT PRIMARY KEY
);
