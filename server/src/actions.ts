import {
defineAction,
refreshData,
refreshStatus,
refreshStatusSchema,
z,
type ActionsModule,
type Ctx,
} from "@hatch/space-sdk";
import { and, asc, desc, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import { BUILTIN_THEMES } from "./themes";
import {
  assembleCompanyFin,
  companyFinSchema,
  loadCompanyBasics,
  loadCompanyFinBatch,
  refreshFinPart,
  type FinPart,
} from "./financials";

const REFRESH_KEY = "companies";
const DISCOVER_KEY = "theme-news";
const TWSE_URL = "https://openapi.twse.com.tw/v1/opendata/t187ap03_L";
const TPEX_URL = "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O";

// Official TWSE/TPEx industry codes. `cluster` is this space's editorial
// grouping of the official categories; `desc` is a plain-language gloss.
export const INDUSTRIES: Record<
  string,
  { name: string; cluster: string; desc: string }
> = {
  "01": { name: "水泥工業", cluster: "傳產製造", desc: "水泥與預拌混凝土，營建景氣的原料端" },
  "02": { name: "食品工業", cluster: "生活服務", desc: "食品飲料製造，從統一、味全到鮮活果汁" },
  "03": { name: "塑膠工業", cluster: "傳產製造", desc: "塑化原料與塑膠製品，台塑四寶是主體" },
  "04": { name: "紡織纖維", cluster: "傳產製造", desc: "紗線、布料到成衣代工的紡織供應鏈" },
  "05": { name: "電機機械", cluster: "傳產製造", desc: "重電、工具機、自動化設備與機械零組件" },
  "06": { name: "電器電纜", cluster: "傳產製造", desc: "電線電纜與家電，華新、大亞、聲寶在此" },
  "08": { name: "玻璃陶瓷", cluster: "傳產製造", desc: "玻璃、磁磚與衛浴陶瓷，家數最少的類別之一" },
  "09": { name: "造紙工業", cluster: "傳產製造", desc: "紙漿、工業用紙與家用紙品" },
  "10": { name: "鋼鐵工業", cluster: "傳產製造", desc: "鋼鐵冶煉與加工，中鋼為龍頭" },
  "11": { name: "橡膠工業", cluster: "傳產製造", desc: "輪胎與橡膠製品，正新、建大在此" },
  "12": { name: "汽車工業", cluster: "傳產製造", desc: "整車與汽車零組件，東陽、堤維西等 AM 廠" },
  "14": { name: "建材營造", cluster: "金融·地產·運輸", desc: "建設公司與營造廠，房市景氣的直接反映" },
  "15": { name: "航運業", cluster: "金融·地產·運輸", desc: "貨櫃、散裝、航空與物流，長榮、陽明在此" },
  "16": { name: "觀光餐旅", cluster: "生活服務", desc: "飯店、餐飲與旅行社，晶華、雄獅在此" },
  "17": { name: "金融保險業", cluster: "金融·地產·運輸", desc: "金控、銀行、保險與證券，資本額最大的類別" },
  "18": { name: "貿易百貨", cluster: "金融·地產·運輸", desc: "百貨、超商與貿易商，統一超、遠百在此" },
  "20": { name: "其他業", cluster: "金融·地產·運輸", desc: "無法歸入既有類別的公司，組成最雜" },
  "21": { name: "化學工業", cluster: "傳產製造", desc: "特用化學、肥料、油漆與化學原料" },
  "22": { name: "生技醫療業", cluster: "生活服務", desc: "製藥、醫材與生技新藥，家數多、規模小" },
  "23": { name: "油電燃氣業", cluster: "傳產製造", desc: "煉油、瓦斯與汽電共生，台塑化為龍頭" },
  "24": { name: "半導體業", cluster: "電子科技", desc: "IC 設計、晶圓代工、封測與設備，台積電在此" },
  "25": { name: "電腦及週邊設備業", cluster: "電子科技", desc: "筆電、伺服器、主機板與品牌廠，鴻海系以外的主力" },
  "26": { name: "光電業", cluster: "電子科技", desc: "面板、LED、光學鏡頭與太陽能" },
  "27": { name: "通信網路業", cluster: "電子科技", desc: "電信業者與網通設備，中華電、智邦在此" },
  "28": { name: "電子零組件業", cluster: "電子科技", desc: "被動元件、PCB、連接器、電源，家數最多的類別" },
  "29": { name: "電子通路業", cluster: "電子科技", desc: "IC 通路與電子產品經銷，聯強、文曄在此" },
  "30": { name: "資訊服務業", cluster: "電子科技", desc: "軟體、系統整合與遊戲研發" },
  "31": { name: "其他電子業", cluster: "電子科技", desc: "電子代工與設備，鴻海、漢唐在此" },
  "32": { name: "文化創意業", cluster: "生活服務", desc: "遊戲、出版、影視與文創通路，鈊象、誠品生活在此" },
  "33": { name: "農業科技業", cluster: "生活服務", desc: "農產、飼料與農業生技，僅上櫃有掛牌" },
  "35": { name: "綠能環保業", cluster: "傳產製造", desc: "再生能源、儲能與環保工程，2024 年新增類別" },
  "36": { name: "數位雲端業", cluster: "電子科技", desc: "雲端服務、電商平台與數位支付，2024 年新增類別" },
  "37": { name: "運動休閒業", cluster: "生活服務", desc: "健身器材、自行車與運動用品，2024 年新增類別" },
  "38": { name: "居家生活業", cluster: "生活服務", desc: "家具、家飾與生活用品通路，2024 年新增類別" },
  "91": { name: "存託憑證", cluster: "金融·地產·運輸", desc: "外國企業在台發行的 TDR" },
};

type CompanyRow = typeof schema.companies.$inferInsert;

function cleanWebsite(raw: string): string {
  const w = raw.trim();
  if (!w || w === "-") return "";
  return /^https?:\/\//i.test(w) ? w : `https://${w}`;
}

function rocToIso(roc: string): string {
  const m = roc.trim().match(/^(\d{3})(\d{2})(\d{2})$/);
  if (!m) return "";
  return `${Number(m[1]) + 1911}-${m[2]}-${m[3]}`;
}

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`官方資料來源回應 ${res.status}`);
  return res.json();
}

async function fetchCompanies(signal: AbortSignal): Promise<CompanyRow[]> {
  const [twseRaw, tpexRaw] = await Promise.all([
    fetchJson(TWSE_URL, signal),
    fetchJson(TPEX_URL, signal),
  ]);
  if (!Array.isArray(twseRaw) || !Array.isArray(tpexRaw)) {
    throw new Error("官方資料格式異常");
  }
  const rows: CompanyRow[] = [];
  for (const r of twseRaw as Record<string, string>[]) {
    if (!r["公司代號"]) continue;
    rows.push({
      code: r["公司代號"].trim(),
      name: (r["公司簡稱"] ?? "").trim(),
      fullName: (r["公司名稱"] ?? "").trim(),
      industryCode: (r["產業別"] ?? "").trim(),
      market: "上市",
      capital: Math.round(Number(r["實收資本額"]) || 0),
      listedDate: (r["上市日期"] ?? "").trim(),
      website: cleanWebsite(r["網址"] ?? ""),
      dataDate: rocToIso(r["出表日期"] ?? ""),
    });
  }
  for (const r of tpexRaw as Record<string, string>[]) {
    if (!r["SecuritiesCompanyCode"]) continue;
    rows.push({
      code: r["SecuritiesCompanyCode"].trim(),
      name: (r["CompanyAbbreviation"] ?? "").trim(),
      fullName: (r["CompanyName"] ?? "").trim(),
      industryCode: (r["SecuritiesIndustryCode"] ?? "").trim(),
      market: "上櫃",
      capital: Math.round(Number(r["Paidin.Capital.NTDollars"]) || 0),
      listedDate: (r["DateOfListing"] ?? "").trim(),
      website: cleanWebsite(r["WebAddress"] ?? ""),
      dataDate: rocToIso(r["Date"] ?? ""),
    });
  }
  if (rows.length < 1500) throw new Error("官方資料筆數異常，未更新");
  // Dedupe by code, listed board wins.
  const byCode = new Map<string, CompanyRow>();
  for (const row of rows) if (!byCode.has(row.code)) byCode.set(row.code, row);
  return [...byCode.values()];
}

async function saveCompanies(ctx: Ctx, rows: CompanyRow[]): Promise<void> {
  const db = ctx.db<typeof schema>();
  const statements: BatchItem<"sqlite">[] = [db.delete(schema.companies)];
  for (let i = 0; i < rows.length; i += 200) {
    statements.push(db.insert(schema.companies).values(rows.slice(i, i + 200)));
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

// --- Themes: seeding + news discovery ---

async function seedBuiltinThemes(ctx: Ctx): Promise<number> {
  const db = ctx.db<typeof schema>();
  const meta = await db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, "themes_seeded"));
  if (meta.length > 0) return 0;
  const now = new Date().toISOString();
  const statements: BatchItem<"sqlite">[] = [];
  BUILTIN_THEMES.forEach((t, i) => {
    statements.push(
      db.insert(schema.themes).values({
        id: t.id,
        name: t.name,
        category: t.category,
        tagline: t.tagline,
        description: t.description,
        origin: "builtin",
        sort: i,
        createdAt: now,
        updatedAt: now,
      }),
    );
    statements.push(
      db.insert(schema.themeMembers).values(
        t.members.map((mm) => ({
          themeId: t.id,
          code: mm.code,
          role: mm.role,
          stage: mm.stage,
        })),
      ),
    );
    statements.push(
      db.insert(schema.themeNews).values({
        themeId: t.id,
        title: t.source.title,
        url: t.source.url,
        sourceName: t.source.sourceName,
        publishedAt: "",
        foundAt: now,
      }),
    );
  });
  statements.push(
    db.insert(schema.appMeta).values({ key: "themes_seeded", value: now }),
  );
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  return BUILTIN_THEMES.length;
}

type NewsItem = {
  title: string;
  url: string;
  sourceName: string;
  snippet: string;
  publishedAt: string;
};

const DISCOVER_QUERIES = [
  "台股 新題材 概念股 財經新聞",
  "台股 光通訊 低軌衛星 機器人 概念股 新聞",
  "台股 量子 後量子密碼 資安 概念股 新聞",
  "台灣 產業新趨勢 供應鏈 概念股 新聞",
  "台股 AI 伺服器 先進封裝 液冷 記憶體 概念股 新聞",
];

async function fetchThemeNews(ctx: Ctx): Promise<NewsItem[]> {
  const since = new Date(Date.now() - 45 * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  const responses = await Promise.all(
    DISCOVER_QUERIES.map((q) =>
      ctx.tool.web_search(q, { language_code: "zh", since, timeout_secs: 60 }),
    ),
  );
  const byUrl = new Map<string, NewsItem>();
  for (const res of responses) {
    for (const r of res.content.results) {
      if (!r.url || !r.title || r.is_index_page) continue;
      if (byUrl.has(r.url)) continue;
      byUrl.set(r.url, {
        title: r.title.trim(),
        url: r.url,
        sourceName: (r.source ?? "").trim(),
        snippet: (r.snippet ?? "").replace(/\s+/g, " ").trim().slice(0, 600),
        publishedAt: (r.published_at ?? "").slice(0, 10),
      });
    }
  }
  const items = [...byUrl.values()].slice(0, 40);
  if (items.length === 0) throw new Error("新聞搜尋沒有回傳結果");
  return items;
}

const classificationSchema = z.object({
  themes: z
    .array(
      z.object({
        name: z.string().min(1).max(30),
        category: z.string().max(30),
        tagline: z.string().max(80),
        description: z.string().max(400),
        companies: z
          .array(
            z.object({
              code: z.string().max(10),
              name: z.string().max(30),
              role: z.string().max(60),
              stage: z.string().max(30),
            }),
          )
          .max(14),
        newsIndexes: z.array(z.number().int().min(0)).max(8),
      }),
    )
    .max(14),
});

function normalizeThemeName(name: string): string {
  return name.replace(/[\s·・\-—/]/g, "").toLowerCase();
}

async function classifyAndSaveThemes(
  ctx: Ctx,
  news: NewsItem[],
): Promise<{ newThemes: number; updatedThemes: number; newsAttached: number }> {
  const db = ctx.db<typeof schema>();
  const [existingThemes, companyRows] = await Promise.all([
    db.select().from(schema.themes),
    db.select().from(schema.companies),
  ]);
  const roster = new Map(companyRows.map((c) => [c.code, c.name]));
  const existingNames = existingThemes.map((t) => t.name).join("、") || "（尚無）";
  const newsText = news
    .map(
      (n, i) =>
        `[${i}] ${n.title}（${n.sourceName || "財經新聞"}${n.publishedAt ? `，${n.publishedAt}` : ""}）\n${n.snippet}`,
    )
    .join("\n\n");

  const result = await ctx.inference.complete(
    `你是台股產業分類研究員。以下是最近 45 天公開財經新聞搜尋結果。請把新聞歸類成「題材」（例如光通訊、低軌衛星、機器人、量子、資安這類市場主題），並對應到新聞中提到的台灣上市櫃公司。

既有題材清單：${existingNames}
規則：
- 新聞屬於既有題材時，name 必須與既有題材名稱完全相同。
- 新聞出現既有清單沒有的新興題材時，才建立新題材，名稱簡短（例如「無人機」「重電」），並給 category（AI 基礎建設／太空與國防／實體 AI／能源與車用／安全與量子／其他，擇一）、tagline（一句話）、description（兩三句，說明題材邏輯與供應鏈分工）。
- companies 只能列新聞標題或摘要中明確提到的台灣上市櫃公司，附股票代號、公司簡稱、在題材中的角色 role 與供應鏈環節 stage。新聞沒提到的公司不要自行補上；代號不確定就不要列。
- newsIndexes 列出屬於該題材的新聞編號。
- 與台股題材無關的新聞（大盤漲跌、個股財報、ETF 申購等）不要歸類。
- 最多回傳 14 個題材，優先保留有多篇新聞或多家公司的新興題材。

新聞清單：
${newsText}`,
    { schema: classificationSchema, timeout_secs: 180 },
  );

  const now = new Date().toISOString();
  const byNormalized = new Map(
    existingThemes.map((t) => [normalizeThemeName(t.name), t]),
  );
  let newThemes = 0;
  let updatedThemes = 0;
  let newsAttached = 0;
  const statements: BatchItem<"sqlite">[] = [];
  const memberKeys = new Set(
    (await db.select().from(schema.themeMembers)).map(
      (mm) => `${mm.themeId}:${mm.code}`,
    ),
  );
  const newsKeys = new Set(
    (await db.select().from(schema.themeNews)).map((n) => `${n.themeId}:${n.url}`),
  );
  let maxSort = existingThemes.reduce((mx, t) => Math.max(mx, t.sort), 0);

  for (const theme of result.themes) {
    const validNews = theme.newsIndexes
      .map((i) => news[i])
      .filter((n): n is NewsItem => Boolean(n));
    if (validNews.length === 0) continue;
    const existing = byNormalized.get(normalizeThemeName(theme.name));
    let themeId: string;
    if (existing) {
      themeId = existing.id;
      updatedThemes += 1;
    } else {
      if (newThemes >= 6) continue;
      themeId = `news-${Date.now().toString(36)}-${newThemes}`;
      maxSort += 1;
      statements.push(
        db.insert(schema.themes).values({
          id: themeId,
          name: theme.name.trim(),
          category: theme.category.trim() || "其他",
          tagline: theme.tagline.trim(),
          description: theme.description.trim(),
          origin: "news",
          sort: maxSort,
          createdAt: now,
          updatedAt: now,
        }),
      );
      byNormalized.set(normalizeThemeName(theme.name), {
        id: themeId,
        name: theme.name,
        category: theme.category,
        tagline: theme.tagline,
        description: theme.description,
        origin: "news",
        sort: maxSort,
        createdAt: now,
        updatedAt: now,
      });
      newThemes += 1;
    }
    for (const c of theme.companies) {
      const code = c.code.trim();
      const rosterName = roster.get(code);
      if (!rosterName) continue;
      const given = c.name.replace(/\s/g, "");
      const actual = rosterName.replace(/[*＊\s]/g, "");
      if (given && !actual.includes(given) && !given.includes(actual)) continue;
      const key = `${themeId}:${code}`;
      if (memberKeys.has(key)) continue;
      memberKeys.add(key);
      statements.push(
        db.insert(schema.themeMembers).values({
          themeId,
          code,
          role: c.role.trim(),
          stage: c.stage.trim(),
        }),
      );
    }
    for (const n of validNews) {
      const key = `${themeId}:${n.url}`;
      if (newsKeys.has(key)) continue;
      newsKeys.add(key);
      newsAttached += 1;
      statements.push(
        db.insert(schema.themeNews).values({
          themeId,
          title: n.title,
          url: n.url,
          sourceName: n.sourceName,
          publishedAt: n.publishedAt,
          foundAt: now,
        }),
      );
    }
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
  return { newThemes, updatedThemes, newsAttached };
}

const companySchema = z.object({
  code: z.string(),
  name: z.string(),
  fullName: z.string(),
  industryCode: z.string(),
  market: z.string(),
  capital: z.number(),
  listedDate: z.string(),
  website: z.string(),
});

// --- Capital flow （資金流向）: 三大法人 net flow by industry / theme ---
// Sources (post-market, per trading day):
//   TWSE T86 三大法人買賣超日報 + MI_INDEX 每日收盤行情
//   TPEx 三大法人買賣明細 + 上櫃股票行情
// Amounts are estimated as net shares × close; only roster companies stored.

const FLOW_KEY = "flow";
const FLOW_TARGET_DAYS = 21;
const FLOW_KEEP_DAYS = 30;
const UA = { "User-Agent": "Mozilla/5.0 (compatible; MuseSpace/1.0)" };

type FlowRow = typeof schema.companyFlow.$inferInsert;

function parseNum(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number(raw.replace(/,/g, "").replace(/<[^>]*>/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

async function fetchJsonUrl(url: string, signal: AbortSignal): Promise<unknown> {
  // One retry for transient network failures (TPEx sometimes drops the
  // connection mid-body under load); HTTP errors fail immediately.
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { signal, headers: UA });
      if (!res.ok) throw new Error(`官方盤後資料來源回應 ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt >= 1 || signal.aborted || err instanceof Error && err.message.startsWith("官方盤後")) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

// A signal that aborts when the parent does or after `ms`, whichever first.
function withDeadline(parent: AbortSignal, ms: number): AbortSignal {
  const controller = new AbortController();
  if (parent.aborted) {
    controller.abort(parent.reason);
    return controller.signal;
  }
  const timer = setTimeout(() => controller.abort(new Error("抓取逾時")), ms);
  parent.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      controller.abort(parent.reason);
    },
    { once: true },
  );
  controller.signal.addEventListener("abort", () => clearTimeout(timer), {
    once: true,
  });
  return controller.signal;
}

type InstiShares = { foreign: number; trust: number; dealer: number; net: number };
type Quote = { close: number; change: number; tradeValue: number };

async function fetchFlowDay(
  date: string,
  roster: Set<string>,
  signal: AbortSignal,
): Promise<FlowRow[] | null> {
  const ymd = date.replace(/-/g, "");
  const slash = date.replace(/-/g, "/");
  const [t86, mi, tpexInsti, tpexQuotes] = await Promise.all([
    fetchJsonUrl(
      `https://www.twse.com.tw/rwd/zh/fund/T86?date=${ymd}&selectType=ALLBUT0999&response=json`,
      signal,
    ) as Promise<{ stat?: string; data?: string[][] }>,
    fetchJsonUrl(
      `https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=${ymd}&type=ALLBUT0999&response=json`,
      signal,
    ) as Promise<{
      stat?: string;
      tables?: { fields?: string[]; data?: string[][] }[];
    }>,
    fetchJsonUrl(
      `https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?date=${slash}&type=Daily&sect=AL&id=&response=json`,
      signal,
    ) as Promise<{ tables?: { data?: string[][] }[] }>,
    fetchJsonUrl(
      `https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date=${slash}&type=AL&id=&response=json`,
      signal,
    ) as Promise<{ tables?: { data?: string[][] }[] }>,
  ]);

  const twseRows = t86.stat === "OK" ? (t86.data ?? []) : [];
  const tpexInstiRows = tpexInsti.tables?.[0]?.data ?? [];
  if (twseRows.length === 0 && tpexInstiRows.length === 0) return null;
  if (twseRows.length === 0 || tpexInstiRows.length === 0) {
    throw new Error(`${date} 上市或上櫃法人資料不完整，未更新該日`);
  }

  const insti = new Map<string, InstiShares>();
  for (const r of twseRows) {
    const code = (r[0] ?? "").trim();
    if (!roster.has(code)) continue;
    insti.set(code, {
      foreign: parseNum(r[4]) + parseNum(r[7]),
      trust: parseNum(r[10]),
      dealer: parseNum(r[11]),
      net: parseNum(r[18]),
    });
  }
  for (const r of tpexInstiRows) {
    const code = (r[0] ?? "").trim();
    if (!roster.has(code)) continue;
    insti.set(code, {
      foreign: parseNum(r[10]),
      trust: parseNum(r[13]),
      dealer: parseNum(r[22]),
      net: parseNum(r[23]),
    });
  }

  const quotes = new Map<string, Quote>();
  const miTable = (mi.tables ?? []).find(
    (t) => t.fields?.includes("證券代號") && t.fields?.includes("收盤價"),
  );
  for (const r of miTable?.data ?? []) {
    const code = (r[0] ?? "").trim();
    if (!roster.has(code)) continue;
    const signRaw = r[9] ?? "";
    const sign = signRaw.includes("+") ? 1 : signRaw.includes("-") ? -1 : 0;
    quotes.set(code, {
      close: parseNum(r[8]),
      change: sign * parseNum(r[10]),
      tradeValue: parseNum(r[4]),
    });
  }
  for (const r of tpexQuotes.tables?.[0]?.data ?? []) {
    const code = (r[0] ?? "").trim();
    if (!roster.has(code)) continue;
    quotes.set(code, {
      close: parseNum(r[2]),
      change: parseNum(r[3]),
      tradeValue: parseNum(r[9]),
    });
  }
  if (quotes.size < 1000) throw new Error(`${date} 收盤行情筆數異常，未更新該日`);

  const rows: FlowRow[] = [];
  for (const [code, q] of quotes) {
    const s = insti.get(code) ?? { foreign: 0, trust: 0, dealer: 0, net: 0 };
    rows.push({
      date,
      code,
      netAmount: Math.round(s.net * q.close),
      foreignAmount: Math.round(s.foreign * q.close),
      trustAmount: Math.round(s.trust * q.close),
      dealerAmount: Math.round(s.dealer * q.close),
      tradeValue: Math.round(q.tradeValue),
      closeX100: Math.round(q.close * 100),
      changeX100: Math.round(q.change * 100),
    });
  }
  return rows;
}

function taipeiToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(
    new Date(),
  );
}

function addDays(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function isWeekday(iso: string): boolean {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return dow >= 1 && dow <= 5;
}

async function fetchMissingFlow(
  ctx: Ctx,
  signal: AbortSignal,
): Promise<{ rows: FlowRow[]; nonTrading: string[]; fetchedDays: number }> {
  const db = ctx.db<typeof schema>();
  const [companyRows, flowDates, metaRows] = await Promise.all([
    db.select({ code: schema.companies.code }).from(schema.companies),
    db.select({ date: schema.companyFlow.date }).from(schema.companyFlow),
    db.select().from(schema.appMeta).where(eq(schema.appMeta.key, "flow_nontrading")),
  ]);
  if (companyRows.length === 0) throw new Error("請先抓取公司名冊");
  const roster = new Set(companyRows.map((c) => c.code));
  const stored = new Set(flowDates.map((d) => d.date));
  let nonTrading: string[] = [];
  try {
    nonTrading = JSON.parse(metaRows[0]?.value ?? "[]") as string[];
  } catch {
    nonTrading = [];
  }
  const knownNonTrading = new Set(nonTrading);
  const latestStored = [...stored].sort().at(-1) ?? "";

  const today = taipeiToday();
  const candidates: string[] = [];
  for (let i = 0; i < 60; i++) {
    const d = addDays(today, -i);
    if (isWeekday(d) && !stored.has(d) && !knownNonTrading.has(d)) {
      candidates.push(d);
    }
  }
  // Always try missing days newer than what we have; backfill older days
  // only until we hold FLOW_TARGET_DAYS trading days (the +2 covers
  // holidays among the candidates). Once full, older days are left alone —
  // refetching them would just be pruned again on save.
  const newer = candidates.filter((d) => d > latestStored);
  const older = candidates.filter((d) => d <= latestStored);
  const needBackfill = Math.max(0, FLOW_TARGET_DAYS - stored.size);
  const plan = [
    ...newer,
    ...(needBackfill > 0 ? older.slice(0, needBackfill + 2) : []),
  ].slice(0, 4);

  // Fetch days one at a time, never in parallel: TPEx throttles concurrent
  // post-market requests so hard that 3 days at once (6 TPEx calls) took
  // 33–86 s each and dropped connections, blowing the 90 s refresh budget
  // and discarding the whole batch — every retry then failed the same way.
  // Sequential days take ~4–8 s each. A day that fails is skipped (retried
  // next run) instead of sinking the days that succeeded, and we stop
  // starting new days in time to save what we have before the budget ends.
  const rows: FlowRow[] = [];
  const newNonTrading: string[] = [];
  let fetchedDays = 0;
  let firstError: unknown = null;
  const startedAt = Date.now();
  for (const d of plan) {
    if (Date.now() - startedAt > 45_000) break;
    try {
      const dayRows = await fetchFlowDay(d, roster, withDeadline(signal, 35_000));
      if (dayRows === null) {
        // Only remember past weekdays as non-trading; today may just be
        // pre-publication, so retry it on the next run.
        if (d < today) newNonTrading.push(d);
      } else {
        rows.push(...dayRows);
        fetchedDays += 1;
      }
    } catch (err) {
      firstError ??= err;
      if (signal.aborted) break;
    }
  }
  // Partial progress is a success the client can build on; only a run that
  // got nothing at all (and didn't just confirm holidays / up-to-date)
  // counts as a failure.
  if (fetchedDays === 0 && newNonTrading.length === 0 && firstError) {
    throw firstError;
  }
  return { rows, nonTrading: newNonTrading, fetchedDays };
}

async function saveFlow(
  ctx: Ctx,
  payload: { rows: FlowRow[]; nonTrading: string[] },
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const statements: BatchItem<"sqlite">[] = [];
  const dates = [...new Set(payload.rows.map((r) => r.date))];
  for (const d of dates) {
    statements.push(
      db.delete(schema.companyFlow).where(eq(schema.companyFlow.date, d)),
    );
  }
  for (let i = 0; i < payload.rows.length; i += 200) {
    statements.push(
      db.insert(schema.companyFlow).values(payload.rows.slice(i, i + 200)),
    );
  }
  if (payload.nonTrading.length > 0) {
    const meta = await db
      .select()
      .from(schema.appMeta)
      .where(eq(schema.appMeta.key, "flow_nontrading"));
    let existing: string[] = [];
    try {
      existing = JSON.parse(meta[0]?.value ?? "[]") as string[];
    } catch {
      existing = [];
    }
    const merged = [...new Set([...existing, ...payload.nonTrading])]
      .sort()
      .slice(-60);
    if (meta[0]) {
      statements.push(
        db
          .update(schema.appMeta)
          .set({ value: JSON.stringify(merged) })
          .where(eq(schema.appMeta.key, "flow_nontrading")),
      );
    } else {
      statements.push(
        db.insert(schema.appMeta).values({
          key: "flow_nontrading",
          value: JSON.stringify(merged),
        }),
      );
    }
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);

  // Prune to the latest FLOW_KEEP_DAYS trading days.
  const allDates = (
    await db.select({ date: schema.companyFlow.date }).from(schema.companyFlow)
  )
    .map((d) => d.date);
  const uniqueDates = [...new Set(allDates)].sort();
  const excess = uniqueDates.slice(0, Math.max(0, uniqueDates.length - FLOW_KEEP_DAYS));
  if (excess.length > 0) {
    const deletes = excess.map((d) =>
      db.delete(schema.companyFlow).where(eq(schema.companyFlow.date, d)),
    );
    const [dFirst, ...dRest] = deletes;
    if (dFirst) await db.batch([dFirst, ...dRest]);
  }
}

const flowDaySchema = z.object({
  net: z.number(),
  foreign: z.number(),
  trust: z.number(),
  dealer: z.number(),
  tradeValue: z.number(),
  up: z.number(),
  down: z.number(),
  flat: z.number(),
});

type FlowDayAgg = z.infer<typeof flowDaySchema>;

function emptyAgg(): FlowDayAgg {
  return { net: 0, foreign: 0, trust: 0, dealer: 0, tradeValue: 0, up: 0, down: 0, flat: 0 };
}

async function loadFlowContext(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const [flowRows, companyRows, themeRows, memberRows] = await Promise.all([
    db.select().from(schema.companyFlow).orderBy(asc(schema.companyFlow.date)),
    db.select().from(schema.companies),
    db.select().from(schema.themes).orderBy(asc(schema.themes.sort)),
    db.select().from(schema.themeMembers),
  ]);
  const dates = [...new Set(flowRows.map((r) => r.date))].sort().slice(-25);
  const dateIndex = new Map(dates.map((d, i) => [d, i]));
  const rows = flowRows.filter((r) => dateIndex.has(r.date));
  return { rows, companyRows, themeRows, memberRows, dates, dateIndex };
}

function aggregateFlow(
  rows: (typeof schema.companyFlow.$inferSelect)[],
  dateIndex: Map<string, number>,
  dayCount: number,
  codes: Set<string>,
): FlowDayAgg[] {
  const daily = Array.from({ length: dayCount }, emptyAgg);
  for (const r of rows) {
    if (!codes.has(r.code)) continue;
    const i = dateIndex.get(r.date);
    if (i === undefined) continue;
    const agg = daily[i];
    if (!agg) continue;
    agg.net += r.netAmount;
    agg.foreign += r.foreignAmount;
    agg.trust += r.trustAmount;
    agg.dealer += r.dealerAmount;
    agg.tradeValue += r.tradeValue;
    if (r.changeX100 > 0) agg.up += 1;
    else if (r.changeX100 < 0) agg.down += 1;
    else agg.flat += 1;
  }
  return daily;
}

// --- 盤中資金流向 (intraday trading-activity proxy) ---
// 三大法人買賣超 is post-market only, so the intraday view uses trading
// activity as a proxy: TWSE MIS getStockInfo (~5 s delayed) for every
// roster company, aggregated per official industry and per theme into
// estimated trade amount (latest price × cumulative volume; MIS does not
// publish per-stock trade value), share of market amount, amount-weighted
// change, and up/down breadth. Tested 2026-12-20: batches of 150 codes,
// 3 concurrent, all 2,005 companies in ~7 s; 200+ per request is refused
// and higher concurrency gets 502s, so stay gentle and cache 45 s.

const INTRADAY_CACHE_MS = 45_000;
const INTRADAY_SNAPSHOT_KEEP_DATES = 3;

function taipeiNow(): { date: string; time: string; weekday: number } {
  // Asia/Taipei is UTC+8 year-round (no DST).
  const d = new Date(Date.now() + 8 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`,
    weekday: d.getUTCDay(),
  };
}

function intradayMarketState(tradeDate: string): { state: string; isLive: boolean } {
  const now = taipeiNow();
  const weekday = now.weekday >= 1 && now.weekday <= 5;
  if (tradeDate && tradeDate === now.date) {
    if (now.time < "09:00:00") return { state: "盤前", isLive: false };
    if (now.time <= "13:35:00") return { state: "盤中", isLive: true };
    return { state: "已收盤", isLive: false };
  }
  if (weekday && now.time < "09:00:00") return { state: "盤前", isLive: false };
  return { state: "非交易時段", isLive: false };
}

type IntradayQuote = {
  code: string;
  date: string;
  time: string;
  price: number;
  prevClose: number;
  volumeLots: number;
  amount: number;
};

async function fetchIntradayQuotes(
  companies: { code: string; market: string }[],
): Promise<{ quotes: IntradayQuote[]; tradeDate: string; quoteTime: string }> {
  const roster = new Set(companies.map((c) => c.code));
  const chunks: { code: string; market: string }[][] = [];
  for (let i = 0; i < companies.length; i += 150) {
    chunks.push(companies.slice(i, i + 150));
  }
  const fetchChunk = async (
    chunk: { code: string; market: string }[],
  ): Promise<Record<string, string>[]> => {
    const exCh = chunk
      .map((c) => `${c.market === "上櫃" ? "otc" : "tse"}_${c.code}.tw`)
      .join("|");
    const url = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(exCh)}&json=1&delay=0`;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30_000);
        const res = await fetch(url, { signal: controller.signal, headers: UA });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`MIS 盤中行情回應 ${res.status}`);
        const data = (await res.json()) as {
          rtcode?: string;
          msgArray?: Record<string, string>[];
        };
        if (data.rtcode !== "0000" || !data.msgArray?.length) {
          throw new Error("MIS 盤中行情格式異常");
        }
        return data.msgArray;
      } catch (err) {
        lastError = err;
        await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      }
    }
    throw lastError instanceof Error ? lastError : new Error("MIS 盤中行情抓取失敗");
  };

  // Worker pool: at most 3 MIS requests in flight.
  const results: Record<string, string>[][] = new Array(chunks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, chunks.length) }, async () => {
      while (next < chunks.length) {
        const i = next++;
        const chunk = chunks[i];
        if (chunk) results[i] = await fetchChunk(chunk);
      }
    }),
  );

  const quotes: IntradayQuote[] = [];
  const dateCounts = new Map<string, number>();
  let quoteTime = "";
  for (const msgArray of results) {
    for (const m of msgArray ?? []) {
      const code = (m.c ?? "").trim();
      if (!code || !roster.has(code)) continue;
      // z = latest trade price; "-" when the last tick had no trade, then
      // oz (closing-auction / last matched price) and pz are fallbacks.
      const price = [m.z, m.oz, m.pz].map((s) => parseNum(s)).find((n) => n > 0) ?? 0;
      const prevClose = parseNum(m.y);
      const volumeLots = Math.round(parseNum(m.v));
      const rawDate = (m.d ?? "").trim();
      const date = /^\d{8}$/.test(rawDate)
        ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
        : "";
      const time = (m.t ?? "").trim();
      quotes.push({
        code,
        date,
        time,
        price,
        prevClose,
        volumeLots,
        amount: Math.round(price * volumeLots * 1000),
      });
      if (date) dateCounts.set(date, (dateCounts.get(date) ?? 0) + 1);
      if (volumeLots > 0 && time > quoteTime) quoteTime = time;
    }
  }
  const tradeDate =
    [...dateCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  if (quotes.length < 1500 || !tradeDate) {
    throw new Error("MIS 盤中行情筆數異常，未更新");
  }
  return { quotes, tradeDate, quoteTime };
}

type IntradayAgg = {
  amount: number;
  share: number;
  wtdChange: number;
  up: number;
  down: number;
  flat: number;
};

function aggregateIntraday(
  codes: Iterable<string>,
  quoteByCode: Map<string, IntradayQuote>,
  marketAmount: number,
): IntradayAgg {
  let amount = 0;
  let weighted = 0;
  let up = 0;
  let down = 0;
  let flat = 0;
  for (const code of codes) {
    const q = quoteByCode.get(code);
    if (!q) continue;
    amount += q.amount;
    if (q.price > 0 && q.prevClose > 0) {
      weighted += q.amount * ((q.price - q.prevClose) / q.prevClose) * 100;
      if (q.price > q.prevClose) up += 1;
      else if (q.price < q.prevClose) down += 1;
      else flat += 1;
    }
  }
  return {
    amount,
    share: marketAmount > 0 ? (amount / marketAmount) * 100 : 0,
    wtdChange: amount > 0 ? weighted / amount : 0,
    up,
    down,
    flat,
  };
}

async function loadIntradayContext(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const [quoteRows, companyRows, themeRows, memberRows, metaRows] =
    await Promise.all([
      db.select().from(schema.intradayQuotes),
      db.select().from(schema.companies),
      db.select().from(schema.themes).orderBy(asc(schema.themes.sort)),
      db.select().from(schema.themeMembers),
      db.select().from(schema.appMeta),
    ]);
  const meta = new Map(metaRows.map((r) => [r.key, r.value]));
  const quoteByCode = new Map<string, IntradayQuote>(
    quoteRows.map((r) => [
      r.code,
      {
        code: r.code,
        date: r.date,
        time: r.time,
        price: r.price,
        prevClose: r.prevClose,
        volumeLots: r.volumeLots,
        amount: r.amount,
      },
    ]),
  );
  const marketAmount = quoteRows.reduce((s, r) => s + r.amount, 0);
  const allCodes = new Set(companyRows.map((c) => c.code));
  const byIndustry = new Map<string, Set<string>>();
  for (const c of companyRows) {
    const set = byIndustry.get(c.industryCode) ?? new Set<string>();
    set.add(c.code);
    byIndustry.set(c.industryCode, set);
  }
  const membersByTheme = new Map<string, Set<string>>();
  for (const mm of memberRows) {
    if (!allCodes.has(mm.code)) continue;
    const set = membersByTheme.get(mm.themeId) ?? new Set<string>();
    set.add(mm.code);
    membersByTheme.set(mm.themeId, set);
  }
  return {
    quoteRows,
    companyRows,
    themeRows,
    meta,
    quoteByCode,
    marketAmount,
    allCodes,
    byIndustry,
    membersByTheme,
  };
}

const intradaySectorSchema = z.object({
  id: z.string(),
  name: z.string(),
  sub: z.string(),
  companyCount: z.number(),
  amount: z.number(),
  share: z.number(),
  wtdChange: z.number(),
  up: z.number(),
  down: z.number(),
  flat: z.number(),
  topMembers: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      amount: z.number(),
      changePct: z.number(),
      price: z.number(),
    }),
  ),
});

export const Actions = {
  getMap: defineAction({
    description:
      "Returns the Taiwan industry map: official industry categories with editorial clusters, all listed/OTC companies, and the user's starred industries/companies and notes.",
    request: z.object({}),
    response: z.object({
      industries: z.array(
        z.object({
          code: z.string(),
          name: z.string(),
          cluster: z.string(),
          desc: z.string(),
        }),
      ),
      companies: z.array(companySchema),
      dataDate: z.string(),
      starredIndustries: z.array(z.string()),
      notes: z.array(z.object({ code: z.string(), note: z.string() })),
      starredCompanies: z.array(z.string()),
      themes: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          category: z.string(),
          tagline: z.string(),
          description: z.string(),
          origin: z.string(),
          members: z.array(
            z.object({ code: z.string(), role: z.string(), stage: z.string() }),
          ),
          news: z.array(
            z.object({
              title: z.string(),
              url: z.string(),
              sourceName: z.string(),
              publishedAt: z.string(),
            }),
          ),
        }),
      ),
      starredThemes: z.array(z.string()),
      themeNotes: z.array(z.object({ id: z.string(), note: z.string() })),
      themesSeeded: z.boolean(),
      status: refreshStatusSchema,
      discoverStatus: refreshStatusSchema,
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const [rows, marks, stars, themeRows, memberRows, newsRows, themeMarkRows, metaRows] =
        await Promise.all([
          db.select().from(schema.companies).orderBy(asc(schema.companies.code)),
          db.select().from(schema.industryMarks),
          db.select().from(schema.companyStars),
          db
            .select()
            .from(schema.themes)
            .orderBy(asc(schema.themes.sort), asc(schema.themes.createdAt)),
          db.select().from(schema.themeMembers),
          db
            .select()
            .from(schema.themeNews)
            .orderBy(desc(schema.themeNews.foundAt), desc(schema.themeNews.id)),
          db.select().from(schema.themeMarks),
          db.select().from(schema.appMeta).where(eq(schema.appMeta.key, "themes_seeded")),
        ]);
      const present = new Set(rows.map((r) => r.industryCode));
      const industries = [...present].sort().map((code) => {
        const meta = INDUSTRIES[code];
        return {
          code,
          name: meta?.name ?? `產業別 ${code}`,
          cluster: meta?.cluster ?? "其他",
          desc: meta?.desc ?? "",
        };
      });
      return {
        industries,
        companies: rows.map((r) => ({
          code: r.code,
          name: r.name,
          fullName: r.fullName,
          industryCode: r.industryCode,
          market: r.market,
          capital: r.capital,
          listedDate: r.listedDate,
          website: r.website,
        })),
        dataDate: rows.reduce((max, r) => (r.dataDate > max ? r.dataDate : max), ""),
        starredIndustries: marks.filter((m) => m.starred === 1).map((m) => m.code),
        notes: marks
          .filter((m) => m.note.trim())
          .map((m) => ({ code: m.code, note: m.note })),
        starredCompanies: stars.map((s) => s.code),
        themes: themeRows.map((t) => ({
          id: t.id,
          name: t.name,
          category: t.category,
          tagline: t.tagline,
          description: t.description,
          origin: t.origin,
          members: memberRows
            .filter((mm) => mm.themeId === t.id)
            .map((mm) => ({ code: mm.code, role: mm.role, stage: mm.stage })),
          news: newsRows
            .filter((n) => n.themeId === t.id)
            .slice(0, 12)
            .map((n) => ({
              title: n.title,
              url: n.url,
              sourceName: n.sourceName,
              publishedAt: n.publishedAt,
            })),
        })),
        starredThemes: themeMarkRows.filter((mm) => mm.starred === 1).map((mm) => mm.themeId),
        themeNotes: themeMarkRows
          .filter((mm) => mm.note.trim())
          .map((mm) => ({ id: mm.themeId, note: mm.note })),
        themesSeeded: metaRows.length > 0,
        status: await refreshStatus(ctx, REFRESH_KEY),
        discoverStatus: await refreshStatus(ctx, DISCOVER_KEY),
      };
    },
  }),

  refreshCompanies: defineAction({
    description:
      "Re-fetches the listed (TWSE) and OTC (TPEx) company rosters with official industry codes and replaces the stored map data.",
    request: z.object({}),
    response: z.object({ status: refreshStatusSchema, count: z.number() }),
    async handler(ctx) {
      let count = 0;
      const status = await refreshData(ctx, REFRESH_KEY, {
        label: "上市公司名冊",
        fetch: (signal) => fetchCompanies(signal),
        save: async (rows) => {
          count = rows.length;
          await saveCompanies(ctx, rows);
        },
      });
      ctx.invalidateQueries();
      return { status, count };
    },
  }),

  toggleIndustryStar: defineAction({
    description: "Stars or unstars one industry category for the user's watchlist.",
    request: z.object({ code: z.string().min(1).max(4) }),
    response: z.object({ code: z.string(), starred: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.industryMarks)
        .where(eq(schema.industryMarks.code, args.code));
      const current = existing[0];
      const starred = !(current?.starred === 1);
      if (current) {
        await db
          .update(schema.industryMarks)
          .set({ starred: starred ? 1 : 0 })
          .where(eq(schema.industryMarks.code, args.code));
      } else {
        await db
          .insert(schema.industryMarks)
          .values({ code: args.code, starred: starred ? 1 : 0, note: "" });
      }
      ctx.invalidateQueries();
      return { code: args.code, starred };
    },
  }),

  saveIndustryNote: defineAction({
    description: "Saves the user's research note for one industry category.",
    request: z.object({
      code: z.string().min(1).max(4),
      note: z.string().max(4000),
    }),
    response: z.object({ code: z.string(), note: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.industryMarks)
        .where(eq(schema.industryMarks.code, args.code));
      if (existing[0]) {
        await db
          .update(schema.industryMarks)
          .set({ note: args.note })
          .where(eq(schema.industryMarks.code, args.code));
      } else {
        await db
          .insert(schema.industryMarks)
          .values({ code: args.code, starred: 0, note: args.note });
      }
      ctx.invalidateQueries();
      return { code: args.code, note: args.note };
    },
  }),

  toggleCompanyStar: defineAction({
    description: "Stars or unstars one company for the user's watchlist.",
    request: z.object({ code: z.string().min(1).max(10) }),
    response: z.object({ code: z.string(), starred: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.companyStars)
        .where(eq(schema.companyStars.code, args.code));
      const starred = existing.length === 0;
      if (starred) {
        await db.insert(schema.companyStars).values({ code: args.code });
      } else {
        await db
          .delete(schema.companyStars)
          .where(eq(schema.companyStars.code, args.code));
      }
      ctx.invalidateQueries();
      return { code: args.code, starred };
    },
  }),

  seedThemes: defineAction({
    description:
      "Seeds the built-in editorial themes （光通訊、衛星、機器人、量子、資安等） once; never overwrites user edits or resurrects deleted themes.",
    request: z.object({}),
    response: z.object({ seeded: z.number() }),
    async handler(ctx) {
      const seeded = await seedBuiltinThemes(ctx);
      ctx.invalidateQueries();
      return { seeded };
    },
  }),

  discoverThemes: defineAction({
    description:
      "Searches recent public financial news for emerging Taiwan stock themes, classifies them into existing or new themes, maps mentioned listed/OTC companies (validated against the official roster), and attaches source article links.",
    request: z.object({}),
    response: z.object({
      status: refreshStatusSchema,
      newThemes: z.number(),
      updatedThemes: z.number(),
      newsAttached: z.number(),
    }),
    async handler(ctx) {
      let summary = { newThemes: 0, updatedThemes: 0, newsAttached: 0 };
      const status = await refreshData(ctx, DISCOVER_KEY, {
        label: "新聞題材",
        fetch: () => fetchThemeNews(ctx),
        save: async (news) => {
          summary = await classifyAndSaveThemes(ctx, news);
        },
      });
      ctx.invalidateQueries();
      return { status, ...summary };
    },
  }),

  createTheme: defineAction({
    description: "Creates a user-defined theme.",
    request: z.object({
      name: z.string().trim().min(1).max(30),
      category: z.string().trim().max(30),
      tagline: z.string().trim().max(80),
      description: z.string().trim().max(1000),
    }),
    response: z.object({ id: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.themes);
      if (
        rows.some(
          (t) => normalizeThemeName(t.name) === normalizeThemeName(args.name),
        )
      ) {
        throw new Error("已有同名題材");
      }
      const id = `user-${Date.now().toString(36)}`;
      const now = new Date().toISOString();
      await db.insert(schema.themes).values({
        id,
        name: args.name,
        category: args.category || "其他",
        tagline: args.tagline,
        description: args.description,
        origin: "user",
        sort: rows.reduce((mx, t) => Math.max(mx, t.sort), 0) + 1,
        createdAt: now,
        updatedAt: now,
      });
      ctx.invalidateQueries();
      return { id };
    },
  }),

  updateTheme: defineAction({
    description: "Edits a theme's name, category, tagline, and description.",
    request: z.object({
      id: z.string().min(1).max(80),
      name: z.string().trim().min(1).max(30),
      category: z.string().trim().max(30),
      tagline: z.string().trim().max(80),
      description: z.string().trim().max(1000),
    }),
    response: z.object({ id: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.themes)
        .set({
          name: args.name,
          category: args.category || "其他",
          tagline: args.tagline,
          description: args.description,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(schema.themes.id, args.id));
      ctx.invalidateQueries();
      return { id: args.id };
    },
  }),

  deleteTheme: defineAction({
    description: "Deletes a theme with its members, news links, star, and note.",
    request: z.object({ id: z.string().min(1).max(80) }),
    response: z.object({ id: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.themeMembers).where(eq(schema.themeMembers.themeId, args.id)),
        db.delete(schema.themeNews).where(eq(schema.themeNews.themeId, args.id)),
        db.delete(schema.themeMarks).where(eq(schema.themeMarks.themeId, args.id)),
        db.delete(schema.themes).where(eq(schema.themes.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { id: args.id };
    },
  }),

  addThemeMember: defineAction({
    description: "Adds one listed/OTC company to a theme with its role and supply-chain stage.",
    request: z.object({
      themeId: z.string().min(1).max(80),
      code: z.string().trim().min(1).max(10),
      role: z.string().trim().max(60),
      stage: z.string().trim().max(30),
    }),
    response: z.object({ themeId: z.string(), code: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const company = await db
        .select()
        .from(schema.companies)
        .where(eq(schema.companies.code, args.code));
      if (company.length === 0) throw new Error("名冊裡找不到這家公司代號");
      const existing = await db
        .select()
        .from(schema.themeMembers)
        .where(
          and(
            eq(schema.themeMembers.themeId, args.themeId),
            eq(schema.themeMembers.code, args.code),
          ),
        );
      if (existing.length > 0) throw new Error("這家公司已在題材中");
      await db.insert(schema.themeMembers).values({
        themeId: args.themeId,
        code: args.code,
        role: args.role,
        stage: args.stage,
      });
      ctx.invalidateQueries();
      return { themeId: args.themeId, code: args.code };
    },
  }),

  removeThemeMember: defineAction({
    description: "Removes one company from a theme.",
    request: z.object({
      themeId: z.string().min(1).max(80),
      code: z.string().min(1).max(10),
    }),
    response: z.object({ themeId: z.string(), code: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.themeMembers)
        .where(
          and(
            eq(schema.themeMembers.themeId, args.themeId),
            eq(schema.themeMembers.code, args.code),
          ),
        );
      ctx.invalidateQueries();
      return { themeId: args.themeId, code: args.code };
    },
  }),

  toggleThemeStar: defineAction({
    description: "Stars or unstars one theme for the user's watchlist.",
    request: z.object({ id: z.string().min(1).max(80) }),
    response: z.object({ id: z.string(), starred: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.themeMarks)
        .where(eq(schema.themeMarks.themeId, args.id));
      const current = existing[0];
      const starred = !(current?.starred === 1);
      if (current) {
        await db
          .update(schema.themeMarks)
          .set({ starred: starred ? 1 : 0 })
          .where(eq(schema.themeMarks.themeId, args.id));
      } else {
        await db
          .insert(schema.themeMarks)
          .values({ themeId: args.id, starred: starred ? 1 : 0, note: "" });
      }
      ctx.invalidateQueries();
      return { id: args.id, starred };
    },
  }),

  saveThemeNote: defineAction({
    description: "Saves the user's research note for one theme.",
    request: z.object({
      id: z.string().min(1).max(80),
      note: z.string().max(4000),
    }),
    response: z.object({ id: z.string(), note: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.themeMarks)
        .where(eq(schema.themeMarks.themeId, args.id));
      if (existing[0]) {
        await db
          .update(schema.themeMarks)
          .set({ note: args.note })
          .where(eq(schema.themeMarks.themeId, args.id));
      } else {
        await db
          .insert(schema.themeMarks)
          .values({ themeId: args.id, starred: 0, note: args.note });
      }
      ctx.invalidateQueries();
      return { id: args.id, note: args.note };
    },
  }),

  getFlow: defineAction({
    description:
      "Returns daily institutional （三大法人） net-flow aggregates per official industry and per theme (every theme in the themes table, including news-discovered and user-added ones, with per-member daily net flow for contributor ranking) for the stored trading days, plus market totals, for the capital-flow rotation view.",
    request: z.object({}),
    response: z.object({
      dates: z.array(z.string()),
      market: z.array(flowDaySchema),
      industries: z.array(
        z.object({
          code: z.string(),
          name: z.string(),
          cluster: z.string(),
          companyCount: z.number(),
          daily: z.array(flowDaySchema),
        }),
      ),
      themes: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          category: z.string(),
          origin: z.string(),
          companyCount: z.number(),
          daily: z.array(flowDaySchema),
          members: z.array(
            z.object({
              code: z.string(),
              name: z.string(),
              dailyNet: z.array(z.number()),
            }),
          ),
        }),
      ),
      status: refreshStatusSchema,
    }),
    async handler(ctx) {
      const { rows, companyRows, themeRows, memberRows, dates, dateIndex } =
        await loadFlowContext(ctx);
      const allCodes = new Set(companyRows.map((c) => c.code));
      const byIndustry = new Map<string, Set<string>>();
      for (const c of companyRows) {
        const set = byIndustry.get(c.industryCode) ?? new Set<string>();
        set.add(c.code);
        byIndustry.set(c.industryCode, set);
      }
      const membersByTheme = new Map<string, Set<string>>();
      for (const mm of memberRows) {
        if (!allCodes.has(mm.code)) continue;
        const set = membersByTheme.get(mm.themeId) ?? new Set<string>();
        set.add(mm.code);
        membersByTheme.set(mm.themeId, set);
      }
      // Per-member daily net flow, so the client can rank each theme's
      // contributing stocks at any replay date and dedupe category totals.
      const nameByCode = new Map(companyRows.map((c) => [c.code, c.name]));
      const dailyNetByCode = new Map<string, number[]>();
      for (const r of rows) {
        const i = dateIndex.get(r.date);
        if (i === undefined) continue;
        let arr = dailyNetByCode.get(r.code);
        if (!arr) {
          arr = Array.from({ length: dates.length }, () => 0);
          dailyNetByCode.set(r.code, arr);
        }
        arr[i] = r.netAmount;
      }
      return {
        dates,
        market: aggregateFlow(rows, dateIndex, dates.length, allCodes),
        industries: [...byIndustry.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([code, codes]) => ({
            code,
            name: INDUSTRIES[code]?.name ?? `產業別 ${code}`,
            cluster: INDUSTRIES[code]?.cluster ?? "其他",
            companyCount: codes.size,
            daily: aggregateFlow(rows, dateIndex, dates.length, codes),
          })),
        themes: themeRows.map((t) => {
          const codes = membersByTheme.get(t.id) ?? new Set<string>();
          return {
            id: t.id,
            name: t.name,
            category: t.category,
            origin: t.origin,
            companyCount: codes.size,
            daily: aggregateFlow(rows, dateIndex, dates.length, codes),
            members: [...codes].map((code) => ({
              code,
              name: nameByCode.get(code) ?? code,
              dailyNet:
                dailyNetByCode.get(code) ??
                Array.from({ length: dates.length }, () => 0),
            })),
          };
        }),
        status: await refreshStatus(ctx, FLOW_KEY),
      };
    },
  }),

  refreshFlow: defineAction({
    description:
      "Fetches missing post-market institutional flow days from TWSE/TPEx (backfills to about 21 trading days, then one new day per run) and stores per-company net amounts estimated from net shares × close.",
    request: z.object({}),
    response: z.object({
      status: refreshStatusSchema,
      fetchedDays: z.number(),
      // Days newly stored plus holidays confirmed; 0 means already up to date.
      progressDays: z.number(),
      latestDate: z.string(),
    }),
    async handler(ctx) {
      let fetchedDays = 0;
      let progressDays = 0;
      let latestDate = "";
      const status = await refreshData(ctx, FLOW_KEY, {
        label: "資金流向",
        // An empty payload means "already up to date" (e.g. a weekend with a
        // full backfill), which is a success, not missing data.
        isEmpty: () => false,
        fetch: (signal) => fetchMissingFlow(ctx, signal),
        save: async (payload) => {
          fetchedDays = payload.fetchedDays;
          progressDays = payload.fetchedDays + payload.nonTrading.length;
          latestDate = payload.rows.reduce(
            (max, r) => (r.date > max ? r.date : max),
            "",
          );
          await saveFlow(ctx, payload);
        },
      });
      ctx.invalidateQueries();
      return { status, fetchedDays, progressDays, latestDate };
    },
  }),

  getFlowDetail: defineAction({
    description:
      "Returns per-company daily institutional net flow, consecutive buy/sell streak, and latest close/change for one industry or theme, sorted by absolute 5-day net flow.",
    request: z.object({
      kind: z.enum(["industry", "theme"]),
      id: z.string().min(1).max(80),
    }),
    response: z.object({
      dates: z.array(z.string()),
      companies: z.array(
        z.object({
          code: z.string(),
          name: z.string(),
          market: z.string(),
          industryCode: z.string(),
          dailyNet: z.array(z.number()),
          streak: z.number(),
          close: z.number(),
          changePct: z.number(),
          tradeValue: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { rows, companyRows, memberRows, dates, dateIndex } =
        await loadFlowContext(ctx);
      const codes =
        args.kind === "industry"
          ? companyRows
              .filter((c) => c.industryCode === args.id)
              .map((c) => c.code)
          : memberRows.filter((mm) => mm.themeId === args.id).map((mm) => mm.code);
      const codeSet = new Set(codes);
      const byCode = new Map<
        string,
        { dailyNet: number[]; close: number; changePct: number; tradeValue: number }
      >();
      for (const code of codeSet) {
        byCode.set(code, {
          dailyNet: Array.from({ length: dates.length }, () => 0),
          close: 0,
          changePct: 0,
          tradeValue: 0,
        });
      }
      for (const r of rows) {
        if (!codeSet.has(r.code)) continue;
        const entry = byCode.get(r.code);
        const i = dateIndex.get(r.date);
        if (!entry || i === undefined) continue;
        entry.dailyNet[i] = r.netAmount;
        if (i === dates.length - 1) {
          entry.close = r.closeX100 / 100;
          const prev = (r.closeX100 - r.changeX100) / 100;
          entry.changePct = prev > 0 ? (r.changeX100 / 100 / prev) * 100 : 0;
          entry.tradeValue = r.tradeValue;
        }
      }
      const companyByCode = new Map(companyRows.map((c) => [c.code, c]));
      const companies = [...byCode.entries()]
        .map(([code, entry]) => {
          let streak = 0;
          const last = entry.dailyNet.at(-1) ?? 0;
          if (last !== 0) {
            const sign = Math.sign(last);
            for (let i = entry.dailyNet.length - 1; i >= 0; i--) {
              if (Math.sign(entry.dailyNet[i] ?? 0) === sign) streak += sign;
              else break;
            }
          }
          const company = companyByCode.get(code);
          return {
            code,
            name: company?.name ?? code,
            market: company?.market ?? "",
            industryCode: company?.industryCode ?? "",
            dailyNet: entry.dailyNet,
            streak,
            close: entry.close,
            changePct: entry.changePct,
            tradeValue: entry.tradeValue,
          };
        })
        .sort((a, b) => {
          const sum5 = (arr: number[]) =>
            Math.abs(arr.slice(-5).reduce((s, n) => s + n, 0));
          return sum5(b.dailyNet) - sum5(a.dailyNet);
        });
      return { dates, companies };
    },
  }),

  getIntraday: defineAction({
    description:
      "Returns the intraday （盤中） trading-activity view from the latest stored TWSE MIS quotes: per official industry and per theme estimated trade amount, share of market amount, amount-weighted change, up/down breadth and top contributing stocks, plus today's per-sector share snapshots for the intraday trend. This is a trading-activity proxy, not institutional flow.",
    request: z.object({}),
    response: z.object({
      tradeDate: z.string(),
      quoteTime: z.string(),
      fetchedAt: z.string(),
      marketState: z.string(),
      isLive: z.boolean(),
      market: z.object({
        amount: z.number(),
        wtdChange: z.number(),
        up: z.number(),
        down: z.number(),
        flat: z.number(),
        companyCount: z.number(),
      }),
      industries: z.array(intradaySectorSchema),
      themes: z.array(
        intradaySectorSchema.extend({
          origin: z.string(),
          members: z.array(
            z.object({
              code: z.string(),
              name: z.string(),
              amount: z.number(),
              changePct: z.number(),
            }),
          ),
        }),
      ),
      snapshots: z.object({
        date: z.string(),
        times: z.array(z.string()),
        series: z.array(
          z.object({
            kind: z.string(),
            id: z.string(),
            share: z.array(z.number().nullable()),
            wtdChange: z.array(z.number().nullable()),
          }),
        ),
      }),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const {
        companyRows,
        themeRows,
        meta,
        quoteByCode,
        marketAmount,
        allCodes,
        byIndustry,
        membersByTheme,
      } = await loadIntradayContext(ctx);
      const tradeDate = meta.get("intraday_trade_date") ?? "";
      const { state, isLive } = intradayMarketState(tradeDate);
      const nameByCode = new Map(companyRows.map((c) => [c.code, c.name]));
      const memberInfo = (code: string) => {
        const q = quoteByCode.get(code);
        return {
          code,
          name: nameByCode.get(code) ?? code,
          amount: q?.amount ?? 0,
          changePct:
            q && q.price > 0 && q.prevClose > 0
              ? ((q.price - q.prevClose) / q.prevClose) * 100
              : 0,
          price: q?.price ?? 0,
        };
      };
      const sectorOf = (codes: Set<string>) => ({
        ...aggregateIntraday(codes, quoteByCode, marketAmount),
        topMembers: [...codes]
          .map(memberInfo)
          .filter((m) => m.amount > 0)
          .sort((a, b) => b.amount - a.amount)
          .slice(0, 5),
      });

      // Snapshot series for the trade date (or the latest stored date).
      const snapRows = await db
        .select()
        .from(schema.intradaySnapshots)
        .orderBy(asc(schema.intradaySnapshots.date), asc(schema.intradaySnapshots.time));
      const snapDates = [...new Set(snapRows.map((r) => r.date))].sort();
      const snapDate = snapDates.includes(tradeDate)
        ? tradeDate
        : (snapDates.at(-1) ?? "");
      const daySnaps = snapRows.filter((r) => r.date === snapDate);
      const times = [...new Set(daySnaps.map((r) => r.time))].sort();
      const timeIndex = new Map(times.map((t, i) => [t, i]));
      const seriesMap = new Map<
        string,
        { kind: string; id: string; share: (number | null)[]; wtdChange: (number | null)[] }
      >();
      for (const r of daySnaps) {
        const key = `${r.kind}:${r.sectorId}`;
        let entry = seriesMap.get(key);
        if (!entry) {
          entry = {
            kind: r.kind,
            id: r.sectorId,
            share: Array.from({ length: times.length }, () => null),
            wtdChange: Array.from({ length: times.length }, () => null),
          };
          seriesMap.set(key, entry);
        }
        const i = timeIndex.get(r.time);
        if (i !== undefined) {
          entry.share[i] = r.share;
          entry.wtdChange[i] = r.wtdChange;
        }
      }

      const marketAgg = aggregateIntraday(allCodes, quoteByCode, marketAmount);
      return {
        tradeDate,
        quoteTime: meta.get("intraday_quote_time") ?? "",
        fetchedAt: meta.get("intraday_fetched_at") ?? "",
        marketState: state,
        isLive,
        market: {
          amount: marketAmount,
          wtdChange: marketAgg.wtdChange,
          up: marketAgg.up,
          down: marketAgg.down,
          flat: marketAgg.flat,
          companyCount: quoteByCode.size,
        },
        industries: [...byIndustry.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([code, codes]) => ({
            id: code,
            name: INDUSTRIES[code]?.name ?? `產業別 ${code}`,
            sub: INDUSTRIES[code]?.cluster ?? "其他",
            companyCount: codes.size,
            ...sectorOf(codes),
          })),
        themes: themeRows.map((t) => {
          const codes = membersByTheme.get(t.id) ?? new Set<string>();
          return {
            id: t.id,
            name: t.name,
            sub: t.category || "其他",
            origin: t.origin,
            companyCount: codes.size,
            ...sectorOf(codes),
            members: [...codes].map((code) => {
              const info = memberInfo(code);
              return {
                code: info.code,
                name: info.name,
                amount: info.amount,
                changePct: info.changePct,
              };
            }),
          };
        }),
        snapshots: { date: snapDate, times, series: [...seriesMap.values()] },
      };
    },
  }),

  refreshIntraday: defineAction({
    description:
      "Fetches intraday quotes for all listed/OTC companies from TWSE MIS (about 5-second delayed), stores them, and records a per-industry/per-theme snapshot for the intraday share trend. Cached for 45 seconds; mode=auto (scheduled) only fetches during trading hours.",
    request: z.object({
      mode: z.enum(["auto", "manual"]).optional(),
      force: z.boolean().optional(),
    }),
    response: z.object({
      fetched: z.boolean(),
      tradeDate: z.string(),
      quoteTime: z.string(),
      fetchedAt: z.string(),
      marketState: z.string(),
      isLive: z.boolean(),
      companyCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const metaRows = await db.select().from(schema.appMeta);
      const meta = new Map(metaRows.map((r) => [r.key, r.value]));
      const cached = () => {
        const tradeDate = meta.get("intraday_trade_date") ?? "";
        const { state, isLive } = intradayMarketState(tradeDate);
        return {
          fetched: false,
          tradeDate,
          quoteTime: meta.get("intraday_quote_time") ?? "",
          fetchedAt: meta.get("intraday_fetched_at") ?? "",
          marketState: state,
          isLive,
          companyCount: 0,
        };
      };
      const lastFetched = Date.parse(meta.get("intraday_fetched_at") ?? "");
      if (
        !args.force &&
        Number.isFinite(lastFetched) &&
        Date.now() - lastFetched < INTRADAY_CACHE_MS
      ) {
        return cached();
      }
      if (args.mode === "auto") {
        const now = taipeiNow();
        const inWindow =
          now.weekday >= 1 &&
          now.weekday <= 5 &&
          now.time >= "08:55:00" &&
          now.time <= "13:35:00";
        if (!inWindow) return cached();
      }
      const companyRows = await db
        .select({ code: schema.companies.code, market: schema.companies.market })
        .from(schema.companies);
      if (companyRows.length === 0) throw new Error("請先抓取公司名冊");
      const { quotes, tradeDate, quoteTime } =
        await fetchIntradayQuotes(companyRows);
      const fetchedAt = new Date().toISOString();

      const statements: BatchItem<"sqlite">[] = [
        db.delete(schema.intradayQuotes),
      ];
      for (let i = 0; i < quotes.length; i += 200) {
        statements.push(
          db.insert(schema.intradayQuotes).values(quotes.slice(i, i + 200)),
        );
      }
      const metaUpserts: [string, string][] = [
        ["intraday_fetched_at", fetchedAt],
        ["intraday_trade_date", tradeDate],
        ["intraday_quote_time", quoteTime],
      ];
      for (const [key, value] of metaUpserts) {
        statements.push(
          meta.has(key)
            ? db
                .update(schema.appMeta)
                .set({ value })
                .where(eq(schema.appMeta.key, key))
            : db.insert(schema.appMeta).values({ key, value }),
        );
      }
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);

      // Snapshot per sector at the quote minute (replaced if re-fetched
      // within the same minute), then prune to the latest few dates.
      const { quoteByCode, marketAmount, byIndustry, membersByTheme } =
        await loadIntradayContext(ctx);
      const snapTime = quoteTime.slice(0, 5);
      if (tradeDate && snapTime) {
        const snapRows: (typeof schema.intradaySnapshots.$inferInsert)[] = [];
        for (const [code, codes] of byIndustry) {
          snapRows.push({
            date: tradeDate,
            time: snapTime,
            kind: "industry" as const,
            sectorId: code,
            ...aggregateIntraday(codes, quoteByCode, marketAmount),
          });
        }
        for (const [themeId, codes] of membersByTheme) {
          snapRows.push({
            date: tradeDate,
            time: snapTime,
            kind: "theme" as const,
            sectorId: themeId,
            ...aggregateIntraday(codes, quoteByCode, marketAmount),
          });
        }
        const snapStatements: BatchItem<"sqlite">[] = [
          db
            .delete(schema.intradaySnapshots)
            .where(
              and(
                eq(schema.intradaySnapshots.date, tradeDate),
                eq(schema.intradaySnapshots.time, snapTime),
              ),
            ),
        ];
        for (let i = 0; i < snapRows.length; i += 200) {
          snapStatements.push(
            db.insert(schema.intradaySnapshots).values(snapRows.slice(i, i + 200)),
          );
        }
        const [sFirst, ...sRest] = snapStatements;
        if (sFirst) await db.batch([sFirst, ...sRest]);

        const allSnapDates = [
          ...new Set(
            (
              await db
                .select({ date: schema.intradaySnapshots.date })
                .from(schema.intradaySnapshots)
            ).map((r) => r.date),
          ),
        ].sort();
        const excess = allSnapDates.slice(
          0,
          Math.max(0, allSnapDates.length - INTRADAY_SNAPSHOT_KEEP_DATES),
        );
        if (excess.length > 0) {
          const deletes = excess.map((d) =>
            db
              .delete(schema.intradaySnapshots)
              .where(eq(schema.intradaySnapshots.date, d)),
          );
          const [dFirst, ...dRest] = deletes;
          if (dFirst) await db.batch([dFirst, ...dRest]);
        }
      }

      ctx.invalidateQueries();
      const { state, isLive } = intradayMarketState(tradeDate);
      return {
        fetched: true,
        tradeDate,
        quoteTime,
        fetchedAt,
        marketState: state,
        isLive,
        companyCount: quotes.length,
      };
    },
  }),

  getIntradayDetail: defineAction({
    description:
      "Returns per-company intraday quotes (latest price, change %, estimated trade amount and share of the sector) for one industry or theme, sorted by estimated amount.",
    request: z.object({
      kind: z.enum(["industry", "theme"]),
      id: z.string().min(1).max(80),
    }),
    response: z.object({
      companies: z.array(
        z.object({
          code: z.string(),
          name: z.string(),
          market: z.string(),
          price: z.number(),
          changePct: z.number(),
          volumeLots: z.number(),
          amount: z.number(),
          shareOfSector: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { companyRows, quoteByCode, byIndustry, membersByTheme } =
        await loadIntradayContext(ctx);
      const codes =
        args.kind === "industry"
          ? (byIndustry.get(args.id) ?? new Set<string>())
          : (membersByTheme.get(args.id) ?? new Set<string>());
      const companyByCode = new Map(companyRows.map((c) => [c.code, c]));
      const sectorAmount = [...codes].reduce(
        (s, code) => s + (quoteByCode.get(code)?.amount ?? 0),
        0,
      );
      return {
        companies: [...codes]
          .map((code) => {
            const q = quoteByCode.get(code);
            const company = companyByCode.get(code);
            return {
              code,
              name: company?.name ?? code,
              market: company?.market ?? "",
              price: q?.price ?? 0,
              changePct:
                q && q.price > 0 && q.prevClose > 0
                  ? ((q.price - q.prevClose) / q.prevClose) * 100
                  : 0,
              volumeLots: q?.volumeLots ?? 0,
              amount: q?.amount ?? 0,
              shareOfSector:
                sectorAmount > 0 ? ((q?.amount ?? 0) / sectorAmount) * 100 : 0,
            };
          })
          .sort((a, b) => b.amount - a.amount),
      };
    },
  }),

  getCompanyFin: defineAction({
    description:
      "Returns one company's fundamentals page data: profile, theme roles, latest-period key metrics (close, PE, PB, yield, EPS, margins) from TWSE/TPEx OpenAPI, same-industry peer medians/percentiles, cached MOPS history (24-month revenue, 8-quarter income statement, cash flow, balance sheet, 5-year dividends), 20-day institutional flow, and which parts still need loading.",
    request: z.object({ code: z.string().trim().min(1).max(10) }),
    response: companyFinSchema,
    async handler(ctx, args) {
      return assembleCompanyFin(ctx, args.code, (industryCode) => ({
        name: INDUSTRIES[industryCode]?.name ?? `產業別 ${industryCode}`,
        cluster: INDUSTRIES[industryCode]?.cluster ?? "其他",
      }));
    },
  }),

  loadCompanyFin: defineAction({
    description:
      "Fetches the next batch of one company's missing financial history (monthly revenue, quarterly income statement, cash flow, balance sheet, dividends) from MOPS （公開資訊觀測站）, caches it, and returns the updated fundamentals page data with loading progress; call repeatedly until progress.remaining is 0.",
    request: z.object({ code: z.string().trim().min(1).max(10) }),
    response: companyFinSchema.extend({
      fetched: z.number(),
    }),
    async handler(ctx, args) {
      const { company, snapshot } = await loadCompanyBasics(ctx, args.code);
      let fetched = 0;
      if (company) {
        const result = await loadCompanyFinBatch(ctx, company, snapshot);
        fetched = result.fetched;
      }
      const data = await assembleCompanyFin(ctx, args.code, (industryCode) => ({
        name: INDUSTRIES[industryCode]?.name ?? `產業別 ${industryCode}`,
        cluster: INDUSTRIES[industryCode]?.cluster ?? "其他",
      }));
      return { ...data, fetched };
    },
  }),

  refreshFinSnapshot: defineAction({
    description:
      "Refreshes one part (rev monthly revenue / val PE-PB-yield / is income statement / bs balance sheet) of the all-company latest-period financial snapshot from TWSE/TPEx OpenAPI bulk feeds; used for key metrics and peer comparison on company pages.",
    request: z.object({ part: z.enum(["rev", "val", "is", "bs"]) }),
    response: z.object({
      status: refreshStatusSchema,
      part: z.string(),
      count: z.number(),
    }),
    async handler(ctx, args) {
      let count = 0;
      const status = await refreshData(ctx, `fin-snapshot-${args.part}`, {
        label: "財報快照",
        fetch: async (signal) => {
          // Fetch+save in one step: the part merge is idempotent and the
          // payload is too large to round-trip through the refresh channel.
          count = await refreshFinPart(ctx, args.part as FinPart, signal);
          return count;
        },
        save: async () => {},
      });
      ctx.invalidateQueries();
      return { status, part: args.part, count };
    },
  }),
} satisfies ActionsModule;
