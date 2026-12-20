import { integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Company roster fetched from TWSE (上市) + TPEx (上櫃) open data.
// Replaced wholesale by refreshCompanies; user stars/notes live apart.
export const companies = sqliteTable("companies", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  fullName: text("full_name").notNull(),
  industryCode: text("industry_code").notNull(),
  market: text("market", { enum: ["上市", "上櫃"] }).notNull(),
  capital: integer("capital").notNull().default(0),
  listedDate: text("listed_date").notNull().default(""),
  website: text("website").notNull().default(""),
  dataDate: text("data_date").notNull().default(""),
});

export const industryMarks = sqliteTable("industry_marks", {
  code: text("code").primaryKey(),
  starred: integer("starred").notNull().default(0),
  note: text("note").notNull().default(""),
});

export const companyStars = sqliteTable("company_stars", {
  code: text("code").primaryKey(),
});

// Editorial themes （光通訊、衛星、機器人、量子、資安…): seeded once from
// server code, then fully user-editable. News discovery adds origin='news'
// themes and attaches source articles; user-created themes are origin='user'.
export const themes = sqliteTable("themes", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull().default(""),
  tagline: text("tagline").notNull().default(""),
  description: text("description").notNull().default(""),
  origin: text("origin", { enum: ["builtin", "news", "user"] })
    .notNull()
    .default("user"),
  sort: integer("sort").notNull().default(0),
  createdAt: text("created_at").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
});

export const themeMembers = sqliteTable("theme_members", {
  themeId: text("theme_id").notNull(),
  code: text("code").notNull(),
  role: text("role").notNull().default(""),
  stage: text("stage").notNull().default(""),
});

export const themeNews = sqliteTable("theme_news", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  themeId: text("theme_id").notNull(),
  title: text("title").notNull(),
  url: text("url").notNull(),
  sourceName: text("source_name").notNull().default(""),
  publishedAt: text("published_at").notNull().default(""),
  foundAt: text("found_at").notNull().default(""),
});

export const themeMarks = sqliteTable("theme_marks", {
  themeId: text("theme_id").primaryKey(),
  starred: integer("starred").notNull().default(0),
  note: text("note").notNull().default(""),
});

// Daily institutional （三大法人） net flow per company, estimated as
// net shares × close from TWSE/TPEx post-market reports. Amounts in NT$;
// close/change stored ×100. Pruned to the latest ~30 trading days.
export const companyFlow = sqliteTable("company_flow", {
  date: text("date").notNull(),
  code: text("code").notNull(),
  netAmount: integer("net_amount").notNull().default(0),
  foreignAmount: integer("foreign_amount").notNull().default(0),
  trustAmount: integer("trust_amount").notNull().default(0),
  dealerAmount: integer("dealer_amount").notNull().default(0),
  tradeValue: integer("trade_value").notNull().default(0),
  closeX100: integer("close_x100").notNull().default(0),
  changeX100: integer("change_x100").notNull().default(0),
});

// Latest intraday quotes from TWSE MIS (getStockInfo, ~5s delayed),
// replaced wholesale on each refreshIntraday. `amount` is estimated as
// latest price × cumulative volume (lots × 1000 shares); MIS does not
// publish per-stock trade value. This is a trading-activity proxy, NOT
// institutional flow (三大法人 is post-market only).
export const intradayQuotes = sqliteTable("intraday_quotes", {
  code: text("code").primaryKey(),
  date: text("date").notNull().default(""),
  time: text("time").notNull().default(""),
  price: real("price").notNull().default(0),
  prevClose: real("prev_close").notNull().default(0),
  volumeLots: integer("volume_lots").notNull().default(0),
  amount: integer("amount").notNull().default(0),
});

// Per-sector （官方產業別 / 題材） intraday snapshots, one row per sector per
// captured minute, for the 當日成交比重走勢 chart. Pruned to the latest
// few trading dates.
export const intradaySnapshots = sqliteTable(
  "intraday_snapshots",
  {
    date: text("date").notNull(),
    time: text("time").notNull(),
    kind: text("kind", { enum: ["industry", "theme"] }).notNull(),
    sectorId: text("sector_id").notNull(),
    amount: integer("amount").notNull().default(0),
    share: real("share").notNull().default(0),
    wtdChange: real("wtd_change").notNull().default(0),
    up: integer("up").notNull().default(0),
    down: integer("down").notNull().default(0),
    flat: integer("flat").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.date, t.time, t.kind, t.sectorId] })],
);

export const appMeta = sqliteTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
});

// Latest-period financial snapshot for every company, merged from TWSE/TPEx
// OpenAPI bulk feeds (monthly revenue, income statement, balance sheet,
// PE/PB/yield). Amounts are NT$ thousands as reported; null = not reported
// or not applicable for that industry type. Powers key metrics and the
// same-industry peer comparison on the company page.
export const finSnapshot = sqliteTable("fin_snapshot", {
  code: text("code").primaryKey(),
  revYm: text("rev_ym").notNull().default(""),
  revAmount: real("rev_amount"),
  revYoy: real("rev_yoy"),
  revCumYoy: real("rev_cum_yoy"),
  isPeriod: text("is_period").notNull().default(""),
  epsYtd: real("eps_ytd"),
  revenueYtd: real("revenue_ytd"),
  grossYtd: real("gross_ytd"),
  opYtd: real("op_ytd"),
  netYtd: real("net_ytd"),
  bsPeriod: text("bs_period").notNull().default(""),
  assets: real("assets"),
  liabilities: real("liabilities"),
  equity: real("equity"),
  currentAssets: real("current_assets"),
  currentLiabilities: real("current_liabilities"),
  bvps: real("bvps"),
  valDate: text("val_date").notNull().default(""),
  close: real("close"),
  pe: real("pe"),
  pb: real("pb"),
  yieldPct: real("yield_pct"),
  dps: real("dps"),
});

// Per-company financial history fetched on demand from MOPS （公開資訊觀測站）
// and cached: kind = rev (monthly revenue) / is (income statement) /
// cf (cash flow) / bs (balance sheet) / div (dividend resolutions);
// period = YYYY-MM, YYYYQn, or ROC dividend year. `data` is the parsed
// JSON payload; {none:true} marks a period MOPS has no data for.
export const finHistory = sqliteTable(
  "fin_history",
  {
    code: text("code").notNull(),
    kind: text("kind").notNull(),
    period: text("period").notNull(),
    data: text("data").notNull().default("{}"),
    fetchedAt: text("fetched_at").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.code, t.kind, t.period] })],
);
