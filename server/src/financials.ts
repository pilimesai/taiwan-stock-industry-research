// Company fundamentals （個股基本財報）: latest-period snapshot for every
// company from TWSE/TPEx OpenAPI bulk feeds, plus per-company history
// fetched on demand from MOPS （公開資訊觀測站） and cached in fin_history.
//
// Sources (all official, tested 2026-12-20):
//   Snapshot: t187ap05 (monthly revenue), t187ap06 (income statement,
//   6 industry types), t187ap07 (balance sheet, 6 types), BWIBBU_d /
//   tpex_mainboard_peratio_analysis (close, PE, PB, dividend yield).
//   History: MOPS ajax_t05st10_ifrs （月營收）, ajax_t164sb04 （綜合損益表）,
//   ajax_t164sb05 （現金流量表）, ajax_t164sb03 （資產負債表）,
//   ajax_t05st09_1 （股利分派）. One MOPS revenue request returns the month
//   and the same month last year, so 12 requests cover 24 months; one
//   income-statement request returns the single quarter, the same quarter
//   last year, and both YTD columns, so 5 requests cover 8 quarters.
// Amounts are NT$ thousands as reported unless noted.

import { z, type Ctx } from "@hatch/space-sdk";
import { desc, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

export type FinPart = "rev" | "val" | "is" | "bs";
export const FIN_PARTS: FinPart[] = ["rev", "val", "is", "bs"];
const SNAPSHOT_STALE_MS = 20 * 60 * 60 * 1000;
const BROWSER_UA = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
};

// ---------- small helpers ----------

function num(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const s = raw.replace(/,/g, "").replace(/%/g, "").trim();
  if (!s || s === "-" || s === "--") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function pick(row: Record<string, string>, keys: string[]): number | null {
  for (const k of keys) {
    const v = num(row[k]);
    if (v !== null) return v;
  }
  return null;
}

function taipeiNow(): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get("year"), m: get("month"), d: get("day") };
}

// "2026-11" arithmetic
function addMonths(ym: string, delta: number): string {
  const [y = 2026, m = 1] = ym.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

// "2026Q3" arithmetic
function addQuarters(period: string, delta: number): string {
  const y = Number(period.slice(0, 4));
  const q = Number(period.slice(5, 6));
  const total = y * 4 + (q - 1) + delta;
  return `${Math.floor(total / 4)}Q${(total % 4) + 1}`;
}

function estimateLatestRevYm(): string {
  const { y, m, d } = taipeiNow();
  // Monthly revenue is announced by the 10th of the following month.
  const base = `${y}-${String(m).padStart(2, "0")}`;
  return addMonths(base, d >= 11 ? -1 : -2);
}

function estimateLatestQuarter(): string {
  const { y, m, d } = taipeiNow();
  // Filing deadlines: Q1 May 15, Q2 Aug 14, Q3 Nov 14, Q4 Mar 31.
  const md = m * 100 + d;
  if (md >= 1115) return `${y}Q3`;
  if (md >= 815) return `${y}Q2`;
  if (md >= 516) return `${y}Q1`;
  if (md >= 401) return `${y - 1}Q4`;
  return `${y - 1}Q3`;
}

async function fetchJsonRows(
  url: string,
  signal: AbortSignal,
): Promise<Record<string, string>[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        headers: BROWSER_UA,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: unknown = await res.json();
      if (!Array.isArray(data)) throw new Error("unexpected payload");
      return data as Record<string, string>[];
    } catch (err) {
      if (attempt >= 1 || signal.aborted) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

// ---------- snapshot (bulk OpenAPI) ----------

type SnapshotRow = typeof schema.finSnapshot.$inferInsert;

const IS_TYPES = ["ci", "basi", "bd", "fh", "ins", "mim"] as const;

function snapshotUrls(part: FinPart): { url: string; kind: FinPart }[] {
  switch (part) {
    case "rev":
      return [
        { url: "https://openapi.twse.com.tw/v1/opendata/t187ap05_L", kind: part },
        { url: "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O", kind: part },
      ];
    case "val":
      return [
        { url: "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_d", kind: part },
        {
          url: "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis",
          kind: part,
        },
      ];
    case "is":
      return IS_TYPES.flatMap((t) => [
        { url: `https://openapi.twse.com.tw/v1/opendata/t187ap06_L_${t}`, kind: part },
        {
          url: `https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap06_O_${t}`,
          kind: part,
        },
      ]);
    case "bs":
      return IS_TYPES.flatMap((t) => [
        { url: `https://openapi.twse.com.tw/v1/opendata/t187ap07_L_${t}`, kind: part },
        {
          url: `https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap07_O_${t}`,
          kind: part,
        },
      ]);
  }
}

function rocToPeriod(yearRaw: string | undefined, seasonRaw: string | undefined): string {
  const y = num(yearRaw);
  const q = num(seasonRaw);
  if (y === null || q === null) return "";
  return `${y + 1911}Q${q}`;
}

function parseSnapshotRows(
  part: FinPart,
  rows: Record<string, string>[],
  into: Map<string, SnapshotRow>,
): void {
  for (const row of rows) {
    const code = row["公司代號"] ?? row["SecuritiesCompanyCode"] ?? row["Code"] ?? "";
    if (!code) continue;
    const entry: SnapshotRow = into.get(code) ?? { code };
    if (part === "rev") {
      const ymRaw = row["資料年月"] ?? "";
      const ymNum = num(ymRaw);
      if (ymNum !== null) {
        const rocY = Math.floor(ymNum / 100);
        const mm = ymNum % 100;
        entry.revYm = `${rocY + 1911}-${String(mm).padStart(2, "0")}`;
      }
      entry.revAmount = num(row["營業收入-當月營收"]);
      entry.revYoy = num(row["營業收入-去年同月增減(%)"]);
      entry.revCumYoy = num(row["累計營業收入-前期比較增減(%)"]);
    } else if (part === "val") {
      if (row["Code"]) {
        // TWSE BWIBBU_d
        entry.valDate = row["Date"] ?? "";
        entry.close = num(row["ClosePrice"]);
        entry.pe = num(row["PEratio"]);
        entry.pb = num(row["PBratio"]);
        entry.yieldPct = num(row["DividendYield"]);
      } else {
        // TPEx peratio (no close price; filled from flow data at read time)
        const d = num(row["Date"]);
        entry.valDate =
          d !== null
            ? `${Math.floor(d / 10000) + 1911}${String(Math.floor(d / 100) % 100).padStart(2, "0")}${String(d % 100).padStart(2, "0")}`
            : "";
        entry.pe = num(row["PriceEarningRatio"]);
        entry.pb = num(row["PriceBookRatio"]);
        entry.yieldPct = num(row["YieldRatio"]);
        entry.dps = num(row["DividendPerShare"]);
      }
    } else if (part === "is") {
      entry.isPeriod = rocToPeriod(row["年度"] ?? row["Year"], row["季別"] ?? row["Season"]);
      entry.epsYtd = pick(row, ["基本每股盈餘（元）", "基本每股盈餘"]);
      const interestNet = num(row["利息淨收益"]);
      const nonInterest = num(row["利息以外淨損益"]);
      entry.revenueYtd =
        pick(row, ["營業收入", "淨收益", "收益", "收入"]) ??
        (interestNet !== null && nonInterest !== null
          ? interestNet + nonInterest
          : null);
      entry.grossYtd = num(row["營業毛利（毛損）淨額"]);
      entry.opYtd = pick(row, ["營業利益（損失）", "營業利益"]);
      entry.netYtd = pick(row, ["本期淨利（淨損）", "本期稅後淨利（淨損）"]);
    } else {
      entry.bsPeriod = rocToPeriod(row["年度"] ?? row["Year"], row["季別"] ?? row["Season"]);
      entry.assets = pick(row, ["資產總計", "資產總額"]);
      entry.liabilities = pick(row, ["負債總計", "負債總額"]);
      entry.equity = pick(row, ["權益總計", "權益總額"]);
      entry.currentAssets = num(row["流動資產"]);
      entry.currentLiabilities = num(row["流動負債"]);
      entry.bvps = num(row["每股參考淨值"]);
    }
    into.set(code, entry);
  }
}

const PART_COLUMNS: Record<FinPart, (keyof SnapshotRow)[]> = {
  rev: ["revYm", "revAmount", "revYoy", "revCumYoy"],
  val: ["valDate", "close", "pe", "pb", "yieldPct", "dps"],
  is: ["isPeriod", "epsYtd", "revenueYtd", "grossYtd", "opYtd", "netYtd"],
  bs: [
    "bsPeriod",
    "assets",
    "liabilities",
    "equity",
    "currentAssets",
    "currentLiabilities",
    "bvps",
  ],
};

// Fetch one snapshot part from the official bulk feeds and merge it into
// fin_snapshot (only that part's columns are touched). Returns row count.
export async function refreshFinPart(
  ctx: Ctx,
  part: FinPart,
  signal: AbortSignal,
): Promise<number> {
  const urls = snapshotUrls(part);
  const merged = new Map<string, SnapshotRow>();
  // Batches of 4: the ci feeds are ~1.5 MB, the rest are small; a failed
  // sub-feed (e.g. an empty industry type) must not sink the whole part.
  for (let i = 0; i < urls.length; i += 4) {
    const batch = urls.slice(i, i + 4);
    const results = await Promise.allSettled(
      batch.map((u) => fetchJsonRows(u.url, signal)),
    );
    let ok = 0;
    for (const r of results) {
      if (r.status === "fulfilled") {
        ok += 1;
        parseSnapshotRows(part, r.value, merged);
      }
    }
    if (ok === 0) throw new Error("官方財報資料來源暫時無法連線");
  }
  if (merged.size === 0) throw new Error("官方財報資料來源回傳空資料");
  const db = ctx.db<typeof schema>();
  const cols = PART_COLUMNS[part];
  const statements: BatchItem<"sqlite">[] = [];
  for (const entry of merged.values()) {
    const set: Partial<SnapshotRow> = {};
    for (const c of cols) {
      if (entry[c] !== undefined) {
        (set as Record<string, unknown>)[c] = entry[c];
      }
    }
    statements.push(
      db
        .insert(schema.finSnapshot)
        .values(entry)
        .onConflictDoUpdate({ target: schema.finSnapshot.code, set }),
    );
  }
  for (let i = 0; i < statements.length; i += 200) {
    const chunk = statements.slice(i, i + 200);
    const [first, ...rest] = chunk;
    if (first) await db.batch([first, ...rest]);
  }
  await db
    .insert(schema.appMeta)
    .values({ key: `fin_part_${part}_at`, value: new Date().toISOString() })
    .onConflictDoUpdate({
      target: schema.appMeta.key,
      set: { value: new Date().toISOString() },
    });
  return merged.size;
}

export async function finSnapshotState(
  ctx: Ctx,
): Promise<{ staleParts: FinPart[]; updatedAt: string }> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.appMeta)
    .where(
      inArray(
        schema.appMeta.key,
        FIN_PARTS.map((p) => `fin_part_${p}_at`),
      ),
    );
  const at = new Map(rows.map((r) => [r.key, r.value]));
  const now = Date.now();
  const staleParts = FIN_PARTS.filter((p) => {
    const v = at.get(`fin_part_${p}_at`);
    return !v || now - Date.parse(v) > SNAPSHOT_STALE_MS;
  });
  const updatedAt = [...at.values()].sort().at(-1) ?? "";
  return { staleParts, updatedAt };
}

// ---------- MOPS per-company history ----------

type FinKind = "rev" | "is" | "cf" | "bs" | "div";
type Target = { kind: FinKind; period: string };

function parseTableRows(html: string): string[][] {
  const rows: string[][] = [];
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells: string[] = [];
    for (const td of (tr[1] ?? "").matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)) {
      cells.push(
        (td[1] ?? "")
          .replace(/<[^>]*>/g, "")
          .replace(/&nbsp;/g, " ")
          .replace(/&amp;/g, "&")
          .trim(),
      );
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

async function fetchMops(
  endpoint: string,
  params: Record<string, string>,
): Promise<string[][] | null> {
  const body = new URLSearchParams({
    encodeURIComponent: "1",
    step: "1",
    firstin: "1",
    off: "1",
    ...params,
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`https://mopsov.twse.com.tw/mops/web/${endpoint}`, {
        method: "POST",
        headers: {
          ...BROWSER_UA,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(45000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      // MOPS intermittently serves a security-block page (307 body) or a
      // subsidiary-picker page for financial holding companies; the latter
      // is a genuine "no consolidated table here", the former is transient.
      if (html.includes("FOR SECURITY REASONS")) throw new Error("mops-blocked");
      if (html.includes("查無公司資料") || html.includes("請輸入公司代號")) {
        return null;
      }
      const rows = parseTableRows(html);
      if (rows.length === 0) throw new Error("mops-empty");
      return rows;
    } catch (err) {
      if (attempt >= 2) throw err;
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    }
  }
  return null;
}

type IsColumn = {
  rev: number | null;
  gross: number | null;
  op: number | null;
  net: number | null;
  eps: number | null;
  interest: number | null;
};

const IS_ROW_KEYS: { field: keyof IsColumn; names: string[] }[] = [
  { field: "rev", names: ["營業收入合計", "淨收益合計", "收益合計", "收入合計"] },
  { field: "gross", names: ["營業毛利（毛損）淨額"] },
  { field: "op", names: ["營業利益（損失）", "營業利益"] },
  { field: "net", names: ["本期淨利（淨損）", "本期稅後淨利（淨損）"] },
  { field: "interest", names: ["財務成本淨額", "利息費用"] },
  { field: "eps", names: ["基本每股盈餘"] },
];

function emptyIsColumn(): IsColumn {
  return { rev: null, gross: null, op: null, net: null, eps: null, interest: null };
}

// Income statement table: amount columns alternate with % columns (EPS has
// no %). Column order varies by quarter (Q1 lists YTD before the single
// quarter, Q2/Q3 the reverse; Q4 is full-year only), so columns are
// classified by their header labels, never by position.
function parseIncomeStatement(rows: string[][]): Record<string, unknown> | null {
  const header = rows.find((r) => r[0] === "會計項目");
  if (!header) return null;
  const labels = header.slice(1);
  const years = labels
    .map((l) => Number(l.match(/(\d+)年/)?.[1] ?? 0))
    .filter((y) => y > 0);
  const currentYear = Math.max(...years);
  const kinds = labels.map((label) => {
    const year = Number(label.match(/(\d+)年/)?.[1] ?? 0);
    const prev = year < currentYear;
    if (/第\d季/.test(label)) return prev ? "singlePrev" : "single";
    if (/01月01日至/.test(label)) return prev ? "ytdPrev" : "ytd";
    if (/年度/.test(label)) return prev ? "fyPrev" : "fy";
    return "unknown";
  });
  const colCount = labels.length;
  const columns: IsColumn[] = Array.from({ length: colCount }, emptyIsColumn);
  for (const row of rows) {
    const name = row[0] ?? "";
    const spec = IS_ROW_KEYS.find((k) => k.names.includes(name));
    if (!spec) continue;
    const values = row.slice(1).map((c) => num(c));
    // Amount rows carry a % after each amount; EPS rows do not.
    const amounts =
      values.length === colCount * 2
        ? values.filter((_, i) => i % 2 === 0)
        : values;
    amounts.forEach((v, i) => {
      const col = columns[i];
      if (col && v !== null) col[spec.field] = v;
    });
  }
  if (columns.every((c) => c.net === null && c.eps === null && c.rev === null)) {
    return null;
  }
  const byKind: Record<string, IsColumn | null> = {};
  kinds.forEach((kind, i) => {
    if (kind !== "unknown") byKind[kind] = columns[i] ?? null;
  });
  return {
    single: byKind.single ?? null,
    singlePrev: byKind.singlePrev ?? null,
    ytd: byKind.ytd ?? byKind.single ?? null,
    ytdPrev: byKind.ytdPrev ?? byKind.singlePrev ?? null,
    fy: byKind.fy ?? null,
    fyPrev: byKind.fyPrev ?? null,
  };
}

function parseMonthlyRevenue(rows: string[][]): Record<string, unknown> | null {
  const get = (label: string, occurrence = 0): number | null => {
    let seen = 0;
    for (const row of rows) {
      if (row[0] === label) {
        if (seen === occurrence) return num(row[1]);
        seen += 1;
      }
    }
    return null;
  };
  const amount = get("本月");
  if (amount === null) return null;
  return {
    amount,
    prevYearAmount: get("去年同期"),
    yoy: get("增減百分比", 0),
    cum: get("本年累計"),
    cumPrev: get("去年累計"),
    cumYoy: get("增減百分比", 1),
  };
}

function parseCashFlow(rows: string[][]): Record<string, unknown> | null {
  const get = (names: string[]): (number | null)[] => {
    const row = rows.find((r) => names.includes(r[0] ?? ""));
    return row ? [num(row[1]), num(row[2])] : [null, null];
  };
  const [ocf, ocfPrev] = get(["營業活動之淨現金流入（流出）"]);
  if (ocf === null || ocf === undefined) return null;
  const [capex] = get(["取得不動產、廠房及設備"]);
  const [investing] = get(["投資活動之淨現金流入（流出）"]);
  const [financing] = get(["籌資活動之淨現金流入（流出）"]);
  return { ocf, ocfPrev: ocfPrev ?? null, capex: capex ?? null, investing, financing };
}

function parseBalanceSheet(rows: string[][]): Record<string, unknown> | null {
  const header = rows.find((r) => r[0] === "會計項目");
  if (!header) return null;
  // Columns: [current quarter-end, prior year-end, prior-year same quarter]
  const dates = header.slice(1).map((h) => {
    const m = h.match(/(\d+)年(\d+)月(\d+)日/);
    return m ? `${Number(m[1]) + 1911}-${m[2]}-${m[3]}` : h;
  });
  const get = (names: string[]): (number | null)[] => {
    const row = rows.find((r) => names.includes(r[0] ?? ""));
    if (!row) return [null, null, null];
    return [num(row[1]), num(row[3]), num(row[5])];
  };
  const assets = get(["資產總額", "資產總計"]);
  if (assets[0] === null) return null;
  const liabilities = get(["負債總額", "負債總計"]);
  const equity = get(["權益總額", "權益總計"]);
  const currentAssets = get(["流動資產合計"]);
  const currentLiabilities = get(["流動負債合計"]);
  return {
    columns: dates.map((date, i) => ({
      date,
      assets: assets[i] ?? null,
      liabilities: liabilities[i] ?? null,
      equity: equity[i] ?? null,
      currentAssets: currentAssets[i] ?? null,
      currentLiabilities: currentLiabilities[i] ?? null,
    })),
  };
}

function parseDividends(rows: string[][]): Record<string, unknown> | null {
  const headerOk = rows.some((r) =>
    r.some((c) => c.includes("盈餘分配之現金股利")),
  );
  if (!headerOk) return null;
  const resolutions: {
    year: string;
    boardDate: string;
    cash: number;
    stock: number;
  }[] = [];
  for (const row of rows) {
    if (!/^\d{3}$/.test(row[0] ?? "") || row.length < 13) continue;
    const cash = (num(row[8]) ?? 0) + (num(row[9]) ?? 0);
    const stock = (num(row[11]) ?? 0) + (num(row[12]) ?? 0);
    resolutions.push({
      year: row[0] ?? "",
      boardDate: row[2] ?? "",
      cash,
      stock,
    });
  }
  return { resolutions };
}

async function fetchHistoryItem(
  company: { code: string; market: string },
  target: Target,
): Promise<Record<string, unknown> | null> {
  const typek = company.market === "上櫃" ? "otc" : "sii";
  const base = { TYPEK: typek, co_id: company.code };
  switch (target.kind) {
    case "rev": {
      const [y = 2026, m = 1] = target.period.split("-").map(Number);
      const rows = await fetchMops("ajax_t05st10_ifrs", {
        ...base,
        year: String(y - 1911),
        month: String(m).padStart(2, "0"),
      });
      return rows ? parseMonthlyRevenue(rows) : null;
    }
    case "is": {
      const y = Number(target.period.slice(0, 4));
      const q = target.period.slice(5, 6);
      const rows = await fetchMops("ajax_t164sb04", {
        ...base,
        year: String(y - 1911),
        season: `0${q}`,
      });
      return rows ? parseIncomeStatement(rows) : null;
    }
    case "cf": {
      const y = Number(target.period.slice(0, 4));
      const q = target.period.slice(5, 6);
      const rows = await fetchMops("ajax_t164sb05", {
        ...base,
        year: String(y - 1911),
        season: `0${q}`,
      });
      return rows ? parseCashFlow(rows) : null;
    }
    case "bs": {
      const y = Number(target.period.slice(0, 4));
      const q = target.period.slice(5, 6);
      const rows = await fetchMops("ajax_t164sb03", {
        ...base,
        year: String(y - 1911),
        season: `0${q}`,
      });
      return rows ? parseBalanceSheet(rows) : null;
    }
    case "div": {
      const rows = await fetchMops("ajax_t05st09_1", {
        ...base,
        year: target.period,
      });
      return rows ? parseDividends(rows) : null;
    }
  }
}

export function finTargets(
  snapshot: { revYm: string; isPeriod: string } | null,
): Target[] {
  const latestRev = snapshot?.revYm || estimateLatestRevYm();
  const latestQ = snapshot?.isPeriod || estimateLatestQuarter();
  const rocYear = taipeiNow().y - 1911;
  const targets: Target[] = [];
  for (let i = 0; i < 12; i++) {
    targets.push({ kind: "rev", period: addMonths(latestRev, -i) });
  }
  for (let i = 0; i < 5; i++) {
    targets.push({ kind: "is", period: addQuarters(latestQ, -i) });
  }
  targets.push({ kind: "cf", period: latestQ });
  targets.push({ kind: "bs", period: latestQ });
  for (let i = 0; i < 5; i++) {
    targets.push({ kind: "div", period: String(rocYear - i) });
  }
  return targets;
}

function isStaleItem(
  target: Target,
  targets: Target[],
  fetchedAt: string,
  none: boolean,
): boolean {
  const age = Date.now() - Date.parse(fetchedAt);
  if (!Number.isFinite(age)) return true;
  if (none) {
    // A missing latest period may simply not be filed yet; older missing
    // periods (e.g. financial holding consolidated tables) rarely appear.
    const isNewest =
      targets.find((t) => t.kind === target.kind)?.period === target.period;
    return age > (isNewest ? 3 : 30) * 24 * 3600 * 1000;
  }
  // Closed periods are immutable; only the newest item of each kind is
  // refetched occasionally in case of restatement / late resolutions.
  const isNewest =
    targets.find((t) => t.kind === target.kind)?.period === target.period;
  if (!isNewest) return false;
  const limit = target.kind === "div" ? 7 : 14;
  return age > limit * 24 * 3600 * 1000;
}

// Fetch the next batch of missing history items (parallel, partial success
// kept) and store them. Returns progress over the full target set.
export async function loadCompanyFinBatch(
  ctx: Ctx,
  company: { code: string; market: string },
  snapshot: { revYm: string; isPeriod: string } | null,
): Promise<{ done: number; total: number; remaining: number; fetched: number }> {
  const db = ctx.db<typeof schema>();
  const targets = finTargets(snapshot);
  const stored = await db
    .select()
    .from(schema.finHistory)
    .where(eq(schema.finHistory.code, company.code));
  const storedMap = new Map(
    stored.map((r) => [`${r.kind}:${r.period}`, r]),
  );
  const missing = targets.filter((t) => {
    const row = storedMap.get(`${t.kind}:${t.period}`);
    if (!row) return true;
    let none = false;
    try {
      const parsed = JSON.parse(row.data) as { none?: boolean; v?: number };
      if (parsed.v !== 2) return true; // older parser version: refetch
      none = parsed.none === true;
    } catch {
      return true;
    }
    return isStaleItem(t, targets, row.fetchedAt, none);
  });
  const batch = missing.slice(0, 6);
  let fetched = 0;
  const now = new Date().toISOString();
  const results = await Promise.allSettled(
    batch.map(async (t) => ({ t, data: await fetchHistoryItem(company, t) })),
  );
  const statements: BatchItem<"sqlite">[] = [];
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    fetched += 1;
    const payload = { v: 2, ...(r.value.data ?? { none: true }) };
    statements.push(
      db
        .insert(schema.finHistory)
        .values({
          code: company.code,
          kind: r.value.t.kind,
          period: r.value.t.period,
          data: JSON.stringify(payload),
          fetchedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.finHistory.code,
            schema.finHistory.kind,
            schema.finHistory.period,
          ],
          set: { data: JSON.stringify(payload), fetchedAt: now },
        }),
    );
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  const remaining = missing.length - fetched;
  return {
    done: targets.length - remaining,
    total: targets.length,
    remaining,
    fetched,
  };
}

// ---------- assembly for the company page ----------

const nullableNum = z.number().nullable();

export const companyFinSchema = z.object({
  found: z.boolean(),
  company: z.object({
    code: z.string(),
    name: z.string(),
    fullName: z.string(),
    industryCode: z.string(),
    industryName: z.string(),
    cluster: z.string(),
    market: z.string(),
    capital: z.number(),
    listedDate: z.string(),
    website: z.string(),
    starred: z.boolean(),
  }),
  themes: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      category: z.string(),
      role: z.string(),
      stage: z.string(),
    }),
  ),
  snapshot: z
    .object({
      revYm: z.string(),
      revAmount: nullableNum,
      revYoy: nullableNum,
      revCumYoy: nullableNum,
      isPeriod: z.string(),
      epsYtd: nullableNum,
      revenueYtd: nullableNum,
      grossYtd: nullableNum,
      opYtd: nullableNum,
      netYtd: nullableNum,
      bsPeriod: z.string(),
      assets: nullableNum,
      liabilities: nullableNum,
      equity: nullableNum,
      currentAssets: nullableNum,
      currentLiabilities: nullableNum,
      bvps: nullableNum,
      valDate: z.string(),
      close: nullableNum,
      pe: nullableNum,
      pb: nullableNum,
      yieldPct: nullableNum,
      dps: nullableNum,
    })
    .nullable(),
  peer: z.object({
    count: z.number(),
    metrics: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        unit: z.string(),
        value: nullableNum,
        median: nullableNum,
        percentile: nullableNum,
        n: z.number(),
        lowerBetter: z.boolean(),
      }),
    ),
  }),
  revenue: z.array(
    z.object({ ym: z.string(), amount: nullableNum, yoy: nullableNum }),
  ),
  quarters: z.array(
    z.object({
      period: z.string(),
      rev: nullableNum,
      gross: nullableNum,
      op: nullableNum,
      net: nullableNum,
      eps: nullableNum,
      interest: nullableNum,
    }),
  ),
  cf: z
    .object({
      period: z.string(),
      ocf: nullableNum,
      ocfPrev: nullableNum,
      capex: nullableNum,
      investing: nullableNum,
      financing: nullableNum,
    })
    .nullable(),
  bsSeries: z.array(
    z.object({
      period: z.string(),
      assets: nullableNum,
      liabilities: nullableNum,
      equity: nullableNum,
      currentAssets: nullableNum,
      currentLiabilities: nullableNum,
    }),
  ),
  dividends: z.array(
    z.object({
      year: z.string(),
      cash: z.number(),
      stock: z.number(),
      count: z.number(),
    }),
  ),
  flow: z.object({
    dates: z.array(z.string()),
    dailyNet: z.array(z.number()),
    foreign5: z.number(),
    trust5: z.number(),
    dealer5: z.number(),
    close: nullableNum,
    changePct: nullableNum,
    streak: z.number(),
  }),
  progress: z.object({
    done: z.number(),
    total: z.number(),
    remaining: z.number(),
  }),
  staleParts: z.array(z.string()),
  snapshotAt: z.string(),
  latestRevYm: z.string(),
  latestQuarter: z.string(),
});

export type CompanyFin = z.infer<typeof companyFinSchema>;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? null)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

type SnapshotDbRow = typeof schema.finSnapshot.$inferSelect;

function peerMetricValues(row: SnapshotDbRow): Record<string, number | null> {
  const q = Number(row.isPeriod.slice(5, 6)) || 0;
  const roe =
    row.netYtd !== null && row.equity !== null && row.equity > 0 && q > 0
      ? ((row.netYtd * (4 / q)) / row.equity) * 100
      : null;
  const grossMargin =
    row.grossYtd !== null && row.revenueYtd !== null && row.revenueYtd > 0
      ? (row.grossYtd / row.revenueYtd) * 100
      : null;
  return {
    pe: row.pe !== null && row.pe > 0 ? row.pe : null,
    yieldPct: row.yieldPct,
    roe,
    grossMargin,
    revYoy: row.revYoy,
  };
}

const PEER_DEFS = [
  { key: "pe", label: "本益比", unit: "倍", lowerBetter: true },
  { key: "yieldPct", label: "現金殖利率", unit: "%", lowerBetter: false },
  { key: "roe", label: "ROE（年化）", unit: "%", lowerBetter: false },
  { key: "grossMargin", label: "毛利率（累計）", unit: "%", lowerBetter: false },
  { key: "revYoy", label: "月營收年增率", unit: "%", lowerBetter: false },
] as const;

export async function assembleCompanyFin(
  ctx: Ctx,
  code: string,
  industryMeta: (industryCode: string) => { name: string; cluster: string },
): Promise<CompanyFin> {
  const db = ctx.db<typeof schema>();
  const [companyRows, snapshotRows, historyRows, memberRows, themeRows, starRows] =
    await Promise.all([
      db.select().from(schema.companies).where(eq(schema.companies.code, code)),
      db.select().from(schema.finSnapshot).where(eq(schema.finSnapshot.code, code)),
      db.select().from(schema.finHistory).where(eq(schema.finHistory.code, code)),
      db.select().from(schema.themeMembers).where(eq(schema.themeMembers.code, code)),
      db.select().from(schema.themes),
      db.select().from(schema.companyStars).where(eq(schema.companyStars.code, code)),
    ]);
  const company = companyRows[0];
  const empty: CompanyFin = {
    found: false,
    company: {
      code,
      name: code,
      fullName: "",
      industryCode: "",
      industryName: "",
      cluster: "",
      market: "",
      capital: 0,
      listedDate: "",
      website: "",
      starred: false,
    },
    themes: [],
    snapshot: null,
    peer: { count: 0, metrics: [] },
    revenue: [],
    quarters: [],
    cf: null,
    bsSeries: [],
    dividends: [],
    flow: {
      dates: [],
      dailyNet: [],
      foreign5: 0,
      trust5: 0,
      dealer5: 0,
      close: null,
      changePct: null,
      streak: 0,
    },
    progress: { done: 0, total: 0, remaining: 0 },
    staleParts: [],
    snapshotAt: "",
    latestRevYm: estimateLatestRevYm(),
    latestQuarter: estimateLatestQuarter(),
  };
  if (!company) return empty;

  const snapshot = snapshotRows[0] ?? null;
  const targets = finTargets(snapshot);
  const storedKeys = new Set(
    historyRows
      .filter((r) => {
        try {
          return (JSON.parse(r.data) as { v?: number }).v === 2;
        } catch {
          return false;
        }
      })
      .map((r) => `${r.kind}:${r.period}`),
  );
  const remaining = targets.filter(
    (t) => !storedKeys.has(`${t.kind}:${t.period}`),
  ).length;

  const history = new Map<string, Record<string, unknown>>();
  for (const r of historyRows) {
    try {
      const parsed = JSON.parse(r.data) as Record<string, unknown>;
      if (parsed.none !== true && parsed.v === 2) {
        history.set(`${r.kind}:${r.period}`, parsed);
      }
    } catch {
      // ignore corrupt cache row; it will be refetched as stale
    }
  }

  // Monthly revenue series (24 months): each stored month also carries the
  // same month last year.
  const revMap = new Map<string, { amount: number | null; yoy: number | null }>();
  for (const t of targets.filter((x) => x.kind === "rev")) {
    const data = history.get(`rev:${t.period}`);
    if (!data) continue;
    revMap.set(t.period, {
      amount: (data.amount as number | null) ?? null,
      yoy: (data.yoy as number | null) ?? null,
    });
    const prevYm = addMonths(t.period, -12);
    if (!revMap.has(prevYm)) {
      revMap.set(prevYm, {
        amount: (data.prevYearAmount as number | null) ?? null,
        yoy: null,
      });
    }
  }
  // Fill YoY for the older 12 months from the map itself.
  const revenue = [...revMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ym, v]) => {
      let yoy = v.yoy;
      if (yoy === null && v.amount !== null) {
        const prev = revMap.get(addMonths(ym, -12))?.amount;
        if (prev !== null && prev !== undefined && prev > 0) {
          yoy = ((v.amount - prev) / prev) * 100;
        }
      }
      return { ym, amount: v.amount, yoy };
    });

  // Single-quarter income statement series (8 quarters) derived from the
  // stored MOPS tables: single + singlePrevYear per request, Q4 = FY − YTD Q3.
  const latestQ = snapshot?.isPeriod || estimateLatestQuarter();
  const quarterMap = new Map<string, IsColumn>();
  const ytdMap = new Map<string, IsColumn>();
  const fyMap = new Map<string, IsColumn>();
  for (const t of targets.filter((x) => x.kind === "is")) {
    const data = history.get(`is:${t.period}`);
    if (!data) continue;
    const single = data.single as IsColumn | null | undefined;
    const singlePrev = data.singlePrev as IsColumn | null | undefined;
    const ytd = data.ytd as IsColumn | null | undefined;
    const ytdPrev = data.ytdPrev as IsColumn | null | undefined;
    const fy = data.fy as IsColumn | null | undefined;
    const fyPrev = data.fyPrev as IsColumn | null | undefined;
    if (single) quarterMap.set(t.period, single);
    if (singlePrev) quarterMap.set(addQuarters(t.period, -4), singlePrev);
    if (ytd) ytdMap.set(t.period, ytd);
    if (ytdPrev) ytdMap.set(addQuarters(t.period, -4), ytdPrev);
    if (fy) fyMap.set(t.period, fy);
    if (fyPrev) fyMap.set(addQuarters(t.period, -4), fyPrev);
  }
  const sub = (a: number | null, b: number | null) =>
    a !== null && b !== null ? a - b : null;
  for (const [period, fy] of fyMap) {
    if (quarterMap.has(period)) continue;
    const ytdQ3 = ytdMap.get(addQuarters(period, -1));
    if (!ytdQ3) continue;
    quarterMap.set(period, {
      rev: sub(fy.rev, ytdQ3.rev),
      gross: sub(fy.gross, ytdQ3.gross),
      op: sub(fy.op, ytdQ3.op),
      net: sub(fy.net, ytdQ3.net),
      eps: sub(fy.eps, ytdQ3.eps),
      interest: sub(fy.interest, ytdQ3.interest),
    });
  }
  const quarters = Array.from({ length: 8 }, (_, i) =>
    addQuarters(latestQ, i - 7),
  )
    .filter((p) => quarterMap.has(p))
    .map((p) => {
      const c = quarterMap.get(p) as IsColumn;
      return {
        period: p,
        rev: c.rev,
        gross: c.gross,
        op: c.op,
        net: c.net,
        eps: c.eps,
        interest: c.interest,
      };
    });

  const cfData = history.get(`cf:${latestQ}`);
  const cf = cfData
    ? {
        period: latestQ,
        ocf: (cfData.ocf as number | null) ?? null,
        ocfPrev: (cfData.ocfPrev as number | null) ?? null,
        capex: (cfData.capex as number | null) ?? null,
        investing: (cfData.investing as number | null) ?? null,
        financing: (cfData.financing as number | null) ?? null,
      }
    : null;

  // Balance-sheet series from the MOPS table's three columns, falling back
  // to the snapshot row when history has not loaded yet.
  const bsData = history.get(`bs:${latestQ}`) as
    | {
        columns: {
          date: string;
          assets: number | null;
          liabilities: number | null;
          equity: number | null;
          currentAssets: number | null;
          currentLiabilities: number | null;
        }[];
      }
    | undefined;
  const bsSeries = bsData
    ? bsData.columns
        .map((c) => ({
          period: c.date,
          assets: c.assets,
          liabilities: c.liabilities,
          equity: c.equity,
          currentAssets: c.currentAssets,
          currentLiabilities: c.currentLiabilities,
        }))
        .sort((a, b) => a.period.localeCompare(b.period))
    : snapshot && snapshot.assets !== null
      ? [
          {
            period: snapshot.bsPeriod,
            assets: snapshot.assets,
            liabilities: snapshot.liabilities,
            equity: snapshot.equity,
            currentAssets: snapshot.currentAssets,
            currentLiabilities: snapshot.currentLiabilities,
          },
        ]
      : [];

  // Dividends aggregated by 股利年度 (ROC year), deduped across the
  // overlapping per-year MOPS responses.
  const divSeen = new Set<string>();
  const divByYear = new Map<string, { cash: number; stock: number; count: number }>();
  for (const t of targets.filter((x) => x.kind === "div")) {
    const data = history.get(`div:${t.period}`) as
      | { resolutions: { year: string; boardDate: string; cash: number; stock: number }[] }
      | undefined;
    if (!data) continue;
    for (const r of data.resolutions) {
      const key = `${r.year}|${r.boardDate}|${r.cash}|${r.stock}`;
      if (divSeen.has(key)) continue;
      divSeen.add(key);
      const entry = divByYear.get(r.year) ?? { cash: 0, stock: 0, count: 0 };
      entry.cash += r.cash;
      entry.stock += r.stock;
      entry.count += 1;
      divByYear.set(r.year, entry);
    }
  }
  // Overlapping per-year responses also carry a partial older year; only
  // the five target dividend years are complete enough to show.
  const minDivYear =
    targets
      .filter((t) => t.kind === "div")
      .map((t) => t.period)
      .sort()[0] ?? "";
  const dividends = [...divByYear.entries()]
    .filter(([year]) => year >= minDivYear)
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-6)
    .map(([year, v]) => ({ year, cash: v.cash, stock: v.stock, count: v.count }));

  // Peer comparison within the official industry category.
  const peerCompanies = await db
    .select({ code: schema.companies.code })
    .from(schema.companies)
    .where(eq(schema.companies.industryCode, company.industryCode));
  const peerCodes = peerCompanies.map((c) => c.code);
  const peerRows =
    peerCodes.length > 0
      ? await db
          .select()
          .from(schema.finSnapshot)
          .where(inArray(schema.finSnapshot.code, peerCodes))
      : [];
  const selfValues = snapshot ? peerMetricValues(snapshot) : {};
  const peerMetrics = PEER_DEFS.map((def) => {
    const values = peerRows
      .map((r) => peerMetricValues(r)[def.key])
      .filter((v): v is number => v !== null && v !== undefined);
    const value = selfValues[def.key] ?? null;
    let percentile: number | null = null;
    if (value !== null && values.length >= 3) {
      const below = values.filter((v) => v < value).length;
      percentile = Math.round((below / values.length) * 100);
    }
    return {
      key: def.key,
      label: def.label,
      unit: def.unit,
      value,
      median: median(values),
      percentile,
      n: values.length,
      lowerBetter: def.lowerBetter,
    };
  });

  // Institutional flow, latest 20 trading days (existing 資金流向 data).
  const flowRows = await db
    .select()
    .from(schema.companyFlow)
    .where(eq(schema.companyFlow.code, code))
    .orderBy(desc(schema.companyFlow.date))
    .limit(20);
  const flowAsc = [...flowRows].reverse();
  const last5 = flowAsc.slice(-5);
  let streak = 0;
  const lastNet = flowAsc.at(-1)?.netAmount ?? 0;
  if (lastNet !== 0) {
    const sign = Math.sign(lastNet);
    for (let i = flowAsc.length - 1; i >= 0; i--) {
      if (Math.sign(flowAsc[i]?.netAmount ?? 0) === sign) streak += sign;
      else break;
    }
  }
  const latestFlow = flowAsc.at(-1);
  const flowClose = latestFlow ? latestFlow.closeX100 / 100 : null;
  const flowChangePct = latestFlow
    ? (() => {
        const prev = (latestFlow.closeX100 - latestFlow.changeX100) / 100;
        return prev > 0 ? (latestFlow.changeX100 / 100 / prev) * 100 : null;
      })()
    : null;

  const { staleParts, updatedAt } = await finSnapshotState(ctx);
  const meta = industryMeta(company.industryCode);
  const themeById = new Map(themeRows.map((t) => [t.id, t]));

  return {
    found: true,
    company: {
      code: company.code,
      name: company.name,
      fullName: company.fullName,
      industryCode: company.industryCode,
      industryName: meta.name,
      cluster: meta.cluster,
      market: company.market,
      capital: company.capital,
      listedDate: company.listedDate,
      website: company.website,
      starred: starRows.length > 0,
    },
    themes: memberRows
      .map((mm) => {
        const t = themeById.get(mm.themeId);
        return t
          ? {
              id: t.id,
              name: t.name,
              category: t.category,
              role: mm.role,
              stage: mm.stage,
            }
          : null;
      })
      .filter((t): t is NonNullable<typeof t> => t !== null),
    snapshot: snapshot
      ? {
          revYm: snapshot.revYm,
          revAmount: snapshot.revAmount,
          revYoy: snapshot.revYoy,
          revCumYoy: snapshot.revCumYoy,
          isPeriod: snapshot.isPeriod,
          epsYtd: snapshot.epsYtd,
          revenueYtd: snapshot.revenueYtd,
          grossYtd: snapshot.grossYtd,
          opYtd: snapshot.opYtd,
          netYtd: snapshot.netYtd,
          bsPeriod: snapshot.bsPeriod,
          assets: snapshot.assets,
          liabilities: snapshot.liabilities,
          equity: snapshot.equity,
          currentAssets: snapshot.currentAssets,
          currentLiabilities: snapshot.currentLiabilities,
          bvps: snapshot.bvps,
          valDate: snapshot.valDate,
          close: snapshot.close ?? flowClose,
          pe: snapshot.pe !== null && snapshot.pe > 0 ? snapshot.pe : null,
          pb: snapshot.pb,
          yieldPct: snapshot.yieldPct,
          dps: snapshot.dps,
        }
      : null,
    peer: { count: peerCodes.length, metrics: peerMetrics },
    revenue,
    quarters,
    cf,
    bsSeries,
    dividends,
    flow: {
      dates: flowAsc.map((r) => r.date),
      dailyNet: flowAsc.map((r) => r.netAmount),
      foreign5: last5.reduce((s, r) => s + r.foreignAmount, 0),
      trust5: last5.reduce((s, r) => s + r.trustAmount, 0),
      dealer5: last5.reduce((s, r) => s + r.dealerAmount, 0),
      close: flowClose,
      changePct: flowChangePct,
      streak,
    },
    progress: {
      done: targets.length - remaining,
      total: targets.length,
      remaining,
    },
    staleParts,
    snapshotAt: updatedAt,
    latestRevYm: snapshot?.revYm || estimateLatestRevYm(),
    latestQuarter: latestQ,
  };
}

// Company lookup used by loadCompanyFin (needs market for MOPS TYPEK).
export async function loadCompanyBasics(
  ctx: Ctx,
  code: string,
): Promise<{
  company: { code: string; market: string } | null;
  snapshot: { revYm: string; isPeriod: string } | null;
}> {
  const db = ctx.db<typeof schema>();
  const [companyRows, snapshotRows] = await Promise.all([
    db
      .select({ code: schema.companies.code, market: schema.companies.market })
      .from(schema.companies)
      .where(eq(schema.companies.code, code)),
    db
      .select({
        revYm: schema.finSnapshot.revYm,
        isPeriod: schema.finSnapshot.isPeriod,
      })
      .from(schema.finSnapshot)
      .where(eq(schema.finSnapshot.code, code)),
  ]);
  return {
    company: companyRows[0] ?? null,
    snapshot: snapshotRows[0] ?? null,
  };
}

