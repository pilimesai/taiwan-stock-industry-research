import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshStatusLine, SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type MapData = ApiResponse<typeof api, "getMap">;
type Company = MapData["companies"][number];
type Industry = MapData["industries"][number];
type Theme = MapData["themes"][number];

const THEME_CATEGORIES = [
  "AI 基礎建設",
  "太空與國防",
  "實體 AI",
  "能源與車用",
  "安全與量子",
  "其他",
] as const;

function categoryColor(category: string): string {
  switch (category) {
    case "AI 基礎建設":
      return "var(--c-tech)";
    case "太空與國防":
      return "var(--c-fin)";
    case "實體 AI":
      return "var(--c-mfg)";
    case "能源與車用":
      return "#65a30d";
    case "安全與量子":
      return "var(--c-life)";
    default:
      return "var(--dim)";
  }
}

function originLabel(origin: string): string {
  if (origin === "news") return "新聞發現";
  if (origin === "user") return "自訂";
  return "內建題材";
}

const CLUSTERS = [
  { name: "電子科技", color: "var(--c-tech)" },
  { name: "傳產製造", color: "var(--c-mfg)" },
  { name: "生活服務", color: "var(--c-life)" },
  { name: "金融·地產·運輸", color: "var(--c-fin)" },
] as const;

function clusterColor(cluster: string): string {
  return CLUSTERS.find((c) => c.name === cluster)?.color ?? "var(--dim)";
}

function fmtCapital(n: number): string {
  if (n >= 1e11) return `${(n / 1e11).toFixed(2)} 千億`;
  if (n >= 1e8) return `${(n / 1e8).toFixed(n >= 1e10 ? 0 : 1)} 億`;
  if (n >= 1e4) return `${Math.round(n / 1e4)} 萬`;
  return `${n}`;
}

function fmtDate(yyyymmdd: string): string {
  const m = yyyymmdd.match(/^(\d{4})(\d{2})(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : yyyymmdd;
}

// --- Squarified treemap: rects in % of container ---
type Rect = { id: string; x: number; y: number; w: number; h: number };

function treemap(
  items: { id: string; value: number }[],
  width: number,
  height: number,
): Rect[] {
  const total = items.reduce((s, i) => s + i.value, 0);
  if (total <= 0) return [];
  const scaled = items
    .map((i) => ({ id: i.id, area: (i.value / total) * width * height }))
    .sort((a, b) => b.area - a.area);
  const rects: Rect[] = [];
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;
  let row: typeof scaled = [];

  const worst = (areas: number[], side: number) => {
    const sum = areas.reduce((s, a) => s + a, 0);
    if (sum === 0 || side === 0) return Infinity;
    return Math.max(
      ...areas.map((a) => Math.max((side * side * a) / (sum * sum), (sum * sum) / (side * side * a))),
    );
  };

  const layoutRow = () => {
    const sum = row.reduce((s, i) => s + i.area, 0);
    if (w >= h) {
      const rowW = sum / h;
      let cy = y;
      for (const item of row) {
        const itemH = item.area / rowW;
        rects.push({ id: item.id, x, y: cy, w: rowW, h: itemH });
        cy += itemH;
      }
      x += rowW;
      w -= rowW;
    } else {
      const rowH = sum / w;
      let cx = x;
      for (const item of row) {
        const itemW = item.area / rowH;
        rects.push({ id: item.id, x: cx, y, w: itemW, h: rowH });
        cx += itemW;
      }
      y += rowH;
      h -= rowH;
    }
    row = [];
  };

  for (const item of scaled) {
    const side = Math.min(w, h);
    const current = row.map((i) => i.area);
    if (row.length === 0 || worst([...current, item.area], side) <= worst(current, side)) {
      row.push(item);
    } else {
      layoutRow();
      row.push(item);
    }
  }
  if (row.length) layoutRow();
  return rects.map((r) => ({
    id: r.id,
    x: (r.x / width) * 100,
    y: (r.y / height) * 100,
    w: (r.w / width) * 100,
    h: (r.h / height) * 100,
  }));
}

export function App() {
  const queryClient = useQueryClient();
  const map = useQuery({ queryKey: ["map"], queryFn: () => api.getMap({}) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["map"] });

  const [view, setView] = useState<"themes" | "map" | "flow">("themes");
  const [market, setMarket] = useState<"全部" | "上市" | "上櫃">("全部");
  const [starredOnly, setStarredOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [companyCode, setCompanyCode] = useState<string | null>(null);
  const [selectedTheme, setSelectedTheme] = useState<string | null>(null);
  const [themeCategory, setThemeCategory] = useState<string>("全部");
  const [highlight, setHighlight] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [detailQuery, setDetailQuery] = useState("");
  const detailRef = useRef<HTMLDivElement>(null);
  const themeDetailRef = useRef<HTMLDivElement>(null);

  const refresh = useMutation({
    mutationFn: () => api.refreshCompanies({}),
    onError: () => {},
    onSettled: invalidate,
  });
  const discover = useMutation({
    mutationFn: () => api.discoverThemes({}),
    onError: () => {},
    onSettled: invalidate,
  });
  const seed = useMutation({
    mutationFn: () => api.seedThemes({}),
    onSettled: invalidate,
  });
  const starTheme = useMutation({
    mutationFn: (id: string) => api.toggleThemeStar({ id }),
    onSettled: invalidate,
  });
  const starIndustry = useMutation({
    mutationFn: (code: string) => api.toggleIndustryStar({ code }),
    onSettled: invalidate,
  });
  const starCompany = useMutation({
    mutationFn: (code: string) => api.toggleCompanyStar({ code }),
    onSettled: invalidate,
  });

  const data = map.data;
  const companies = useMemo(() => {
    const all = data?.companies ?? [];
    return market === "全部" ? all : all.filter((c) => c.market === market);
  }, [data, market]);

  const byIndustry = useMemo(() => {
    const m = new Map<string, Company[]>();
    for (const c of companies) {
      const list = m.get(c.industryCode) ?? [];
      list.push(c);
      m.set(c.industryCode, list);
    }
    for (const list of m.values()) list.sort((a, b) => b.capital - a.capital);
    return m;
  }, [companies]);

  const starredIndustries = new Set(data?.starredIndustries ?? []);
  const starredCompanies = new Set(data?.starredCompanies ?? []);
  const starredThemes = new Set(data?.starredThemes ?? []);
  const notes = new Map((data?.notes ?? []).map((n) => [n.code, n.note]));
  const themeNotes = new Map((data?.themeNotes ?? []).map((n) => [n.id, n.note]));
  const companyByCode = useMemo(
    () => new Map((data?.companies ?? []).map((c) => [c.code, c])),
    [data],
  );
  const themesOfCompany = useMemo(() => {
    const m = new Map<string, Theme[]>();
    for (const t of data?.themes ?? []) {
      for (const member of t.members) {
        const list = m.get(member.code) ?? [];
        list.push(t);
        m.set(member.code, list);
      }
    }
    return m;
  }, [data]);

  const openIndustry = (code: string, companyCode?: string) => {
    setView("map");
    setSelected(code);
    setHighlight(companyCode ?? null);
    setDetailQuery("");
    requestAnimationFrame(() =>
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  const openCompany = (code: string) => {
    setCompanyCode(code);
    requestAnimationFrame(() => window.scrollTo({ top: 0 }));
  };

  const openTheme = (id: string) => {
    setView("themes");
    setSelectedTheme(id);
    requestAnimationFrame(() =>
      themeDetailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !data) return [];
    return data.companies
      .filter(
        (c) =>
          c.code.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.fullName.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [query, data]);

  const industryName = (code: string) =>
    data?.industries.find((i) => i.code === code)?.name ?? code;

  const themeSearchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !data) return [];
    return data.themes
      .filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.tagline.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q),
      )
      .slice(0, 6);
  }, [query, data]);

  const visibleThemes = (data?.themes ?? []).filter(
    (t) =>
      (themeCategory === "全部" || t.category === themeCategory) &&
      (!starredOnly || starredThemes.has(t.id)),
  );
  const selectedThemeObj = data?.themes.find((t) => t.id === selectedTheme);

  const selectedIndustry = data?.industries.find((i) => i.code === selected);
  const selectedCompanies = selected ? (byIndustry.get(selected) ?? []) : [];
  const listedCount = (data?.companies ?? []).filter((c) => c.market === "上市").length;
  const otcCount = (data?.companies ?? []).filter((c) => c.market === "上櫃").length;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-5xl px-4 pb-10">
        {/* Stats strip */}
        <section className="pt-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold leading-tight">台股產業地圖</h1>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {data && data.companies.length > 0 ? (
                  <>
                    上市 <span className="mono">{listedCount.toLocaleString()}</span> 家 · 上櫃{" "}
                    <span className="mono">{otcCount.toLocaleString()}</span> 家 ·{" "}
                    <span className="mono">{data.industries.length}</span> 個官方產業別 ·{" "}
                    <span className="mono">{data.themes.length}</span> 個題材
                    {data.dataDate && <> · 資料日期 {data.dataDate}</>}
                  </>
                ) : (
                  "證交所與櫃買中心的官方產業分類"
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => discover.mutate()}
                disabled={discover.isPending}
                className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
              >
                {discover.isPending ? "搜尋新聞中…" : "搜尋新聞題材"}
              </button>
              <button
                type="button"
                onClick={() => refresh.mutate()}
                disabled={refresh.isPending}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium disabled:opacity-50"
              >
                {refresh.isPending ? "更新中…" : "更新名冊"}
              </button>
            </div>
          </div>
          <RefreshStatusLine
            status={data?.discoverStatus}
            mutation={discover}
            locale="zh-TW"
            text={{
              refreshing: "搜尋財經新聞並分類題材中，約需一分鐘…",
              updated: "新聞題材更新於 {time}",
              lastUpdated: "上次搜尋新聞題材 {time}",
              failed: "新聞題材搜尋失敗，顯示的是上次分類的結果。",
              slow: "分類比平常久，稍後再回來看。",
            }}
            className="mt-1 text-xs text-[var(--dim)]"
          />
          {discover.isSuccess && (
            <p className="mt-1 text-xs text-[var(--dim)]">
              本次發現 {discover.data.newThemes} 個新題材、更新 {discover.data.updatedThemes}{" "}
              個題材、附上 {discover.data.newsAttached} 篇來源新聞。
            </p>
          )}
          <RefreshStatusLine
            status={data?.status}
            mutation={refresh}
            locale="zh-TW"
            text={{
              refreshing: "更新名冊中…",
              updated: "名冊更新於 {time}",
              lastUpdated: "上次更新 {time}",
              failed: "名冊更新失敗，顯示的是上次抓到的資料。",
              slow: "更新比平常久，稍後再回來看。",
            }}
            className="mt-1 text-xs text-[var(--dim)]"
          />
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
            「新題材」是市場主題分類（光通訊、衛星、機器人、量子、資安…），可由財經新聞自動發現，也能自己增刪；「產業地圖」依證交所／櫃買中心官方產業別，格子面積＝公司家數；「資金流向」分盤中與盤後：盤中用成交比重與加權漲跌看資金集中方向，盤後列三大法人買賣超，兩者都可依各題材分類或官方產業別看板塊輪動。
          </p>
        </section>

        {map.isPending && <p className="py-16 text-center text-sm text-[var(--dim)]">載入中…</p>}
        {map.error && (
          <p className="py-16 text-center text-sm">載入失敗，請重新整理頁面。</p>
        )}

        {data && data.companies.length === 0 && (
          <section className="mt-10 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
            <p className="text-base font-medium">還沒有公司名冊</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              從證交所與櫃買中心抓取上市櫃公司與官方產業別，第一次約需幾秒。
            </p>
            <button
              type="button"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
              className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
            >
              {refresh.isPending ? "抓取中…" : "抓取官方名冊"}
            </button>
          </section>
        )}

        {data && data.companies.length > 0 && (
          <>
            {/* Search */}
            <section className="relative mt-5">
              <input
                aria-label="搜尋公司代號、名稱或題材"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜尋公司或題材：2330、台積電、光通訊、量子…"
                className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-base outline-none focus:border-[var(--accent)]"
              />
              {query.trim() && (
                <ul className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-lg">
                  {themeSearchResults.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setQuery("");
                          openTheme(t.id);
                        }}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[var(--surface2)]"
                      >
                        <span
                          className="inline-block h-3 w-3 shrink-0 rounded-sm"
                          style={{ background: categoryColor(t.category) }}
                        />
                        <span className="font-medium">{t.name}</span>
                        <span className="ml-auto text-xs text-[var(--dim)]">
                          題材 · {t.category} · {t.members.length} 家
                        </span>
                      </button>
                    </li>
                  ))}
                  {searchResults.length === 0 && themeSearchResults.length === 0 && (
                    <li className="px-4 py-3 text-sm text-[var(--dim)]">找不到符合的公司或題材</li>
                  )}
                  {searchResults.map((c) => (
                    <li key={c.code}>
                      <button
                        type="button"
                        onClick={() => {
                          setQuery("");
                          openCompany(c.code);
                        }}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[var(--surface2)]"
                      >
                        <span className="mono text-sm text-[var(--dim)]">{c.code}</span>
                        <span className="font-medium">{c.name}</span>
                        <span className="ml-auto text-xs text-[var(--dim)]">
                          {c.market} · {industryName(c.industryCode)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {companyCode && (
              <CompanyDetail
                key={companyCode}
                code={companyCode}
                onBack={() => setCompanyCode(null)}
                onOpenIndustry={(code) => {
                  setCompanyCode(null);
                  openIndustry(code);
                }}
                onOpenTheme={(id) => {
                  setCompanyCode(null);
                  openTheme(id);
                }}
              />
            )}

            {!companyCode && (
            <>
            {/* View tabs */}
            <section className="mt-5 grid grid-cols-3 gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1" aria-label="檢視切換">
              {(
                [
                  ["themes", `新題材（${data.themes.length}）`],
                  ["map", "產業地圖"],
                  ["flow", "資金流向"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={`rounded-full py-2 text-sm font-semibold ${
                    view === v
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </section>

            {/* Filters */}
            <section className="mt-4 flex flex-wrap items-center gap-2" aria-label="篩選">
              {view === "themes" &&
                ["全部", ...THEME_CATEGORIES].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={themeCategory === cat}
                    onClick={() => setThemeCategory(cat)}
                    className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
                      themeCategory === cat
                        ? "bg-[var(--text)] text-[var(--bg)]"
                        : "border border-[var(--border)] bg-[var(--surface)]"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              {view === "map" &&
                (["全部", "上市", "上櫃"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={market === m}
                  onClick={() => setMarket(m)}
                  className={`rounded-full px-4 py-1.5 text-sm font-medium ${
                    market === m
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "border border-[var(--border)] bg-[var(--surface)]"
                  }`}
                >
                  {m}
                </button>
              ))}
              <button
                type="button"
                aria-pressed={starredOnly}
                onClick={() => setStarredOnly((v) => !v)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium ${
                  starredOnly
                    ? "bg-[var(--text)] text-[var(--bg)]"
                    : "border border-[var(--border)] bg-[var(--surface)]"
                }`}
              >
                ★ 只看星號
              </button>
              <span className="ml-auto text-xs text-[var(--dim)]">
                {view === "flow" ? (
                  <>盤中成交熱度 · 盤後法人資料</>
                ) : view === "themes" ? (
                  <>
                    目前顯示 <span className="mono">{visibleThemes.length}</span> 個題材
                  </>
                ) : (
                  <>
                    目前顯示 <span className="mono">{companies.length.toLocaleString()}</span> 家
                  </>
                )}
              </span>
            </section>

            {/* Watchlist */}
            {(starredThemes.size > 0 ||
              starredIndustries.size > 0 ||
              starredCompanies.size > 0) && (
              <section className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <h2 className="text-sm font-semibold">我的觀察</h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  {data.themes
                    .filter((t) => starredThemes.has(t.id))
                    .map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => openTheme(t.id)}
                        className="rounded-full px-3 py-1 text-sm font-medium text-[var(--tile-text)]"
                        style={{ background: categoryColor(t.category) }}
                      >
                        ★ {t.name}
                      </button>
                    ))}
                  {[...starredIndustries].map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => openIndustry(code)}
                      className="rounded-full px-3 py-1 text-sm font-medium text-[var(--tile-text)]"
                      style={{
                        background: clusterColor(
                          data.industries.find((i) => i.code === code)?.cluster ?? "",
                        ),
                      }}
                    >
                      {industryName(code)}
                    </button>
                  ))}
                  {data.companies
                    .filter((c) => starredCompanies.has(c.code))
                    .map((c) => (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() => openCompany(c.code)}
                        className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-3 py-1 text-sm"
                      >
                        <span className="mono text-xs text-[var(--dim)]">{c.code}</span> {c.name}
                      </button>
                    ))}
                </div>
              </section>
            )}

            {/* Capital flow */}
            {view === "flow" && (
              <FlowSection
                starredIndustries={starredIndustries}
                starredThemes={starredThemes}
                starredOnly={starredOnly}
                onOpenCompany={openCompany}
                onOpenIndustry={openIndustry}
                onOpenTheme={openTheme}
                onToggleIndustryStar={(code) => starIndustry.mutate(code)}
                onToggleThemeStar={(id) => starTheme.mutate(id)}
              />
            )}

            {/* Themes */}
            {view === "themes" && (
              <ThemesSection
                themes={visibleThemes}
                allThemes={data.themes}
                themesSeeded={data.themesSeeded}
                companyByCode={companyByCode}
                starredThemes={starredThemes}
                selectedTheme={selectedTheme}
                onOpenTheme={openTheme}
                onToggleStar={(id) => starTheme.mutate(id)}
                onSeed={() => seed.mutate()}
                seeding={seed.isPending}
                onDiscover={() => discover.mutate()}
                discovering={discover.isPending}
              />
            )}
            {view === "themes" && (
              <div ref={themeDetailRef} className="scroll-mt-4">
                {selectedThemeObj ? (
                  <ThemeDetail
                    key={selectedThemeObj.id}
                    theme={selectedThemeObj}
                    companyByCode={companyByCode}
                    allCompanies={data.companies}
                    industryName={industryName}
                    starred={starredThemes.has(selectedThemeObj.id)}
                    note={themeNotes.get(selectedThemeObj.id) ?? ""}
                    starredCompanies={starredCompanies}
                    onToggleStar={() => starTheme.mutate(selectedThemeObj.id)}
                    onToggleCompany={(code) => starCompany.mutate(code)}
                    onOpenCompany={openCompany}
                    onDeleted={() => setSelectedTheme(null)}
                  />
                ) : (
                  data.themes.length > 0 && (
                    <p className="mt-8 text-center text-sm text-[var(--dim)]">
                      點任一題材卡，看供應鏈分工、相關公司、來源新聞與研究筆記。
                    </p>
                  )
                )}
              </div>
            )}

            {/* Map */}
            {view === "map" && (
              <>
            {CLUSTERS.map((cluster) => {
              const industries = data.industries.filter(
                (i) =>
                  i.cluster === cluster.name &&
                  (byIndustry.get(i.code)?.length ?? 0) > 0 &&
                  (!starredOnly || starredIndustries.has(i.code)),
              );
              if (industries.length === 0) return null;
              const clusterTotal = industries.reduce(
                (s, i) => s + (byIndustry.get(i.code)?.length ?? 0),
                0,
              );
              const height = Math.max(150, Math.min(430, 90 + Math.sqrt(clusterTotal) * 11));
              const rects = treemap(
                industries.map((i) => ({
                  id: i.code,
                  // Floor so the smallest categories stay tappable/readable.
                  value: Math.max(byIndustry.get(i.code)?.length ?? 0, 12),
                })),
                100,
                height / 4,
              );
              return (
                <section key={cluster.name} className="mt-6">
                  <div className="mb-2 flex items-baseline gap-2">
                    <span
                      className="inline-block h-3 w-3 rounded-sm"
                      style={{ background: cluster.color }}
                    />
                    <h2 className="text-base font-bold">{cluster.name}</h2>
                    <span className="text-xs text-[var(--dim)]">
                      {industries.length} 個產業別 ·{" "}
                      <span className="mono">{clusterTotal.toLocaleString()}</span> 家
                    </span>
                  </div>
                  <div
                    className="relative w-full overflow-hidden rounded-[var(--radius)]"
                    style={{ height }}
                  >
                    {rects.map((r) => {
                      const ind = industries.find((i) => i.code === r.id);
                      if (!ind) return null;
                      const list = byIndustry.get(ind.code) ?? [];
                      const top = list[0];
                      const big = r.w > 20 && r.h > 22;
                      const medium = r.w > 11 && r.h > 13;
                      const isSelected = selected === ind.code;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          aria-label={`${ind.name}，${list.length} 家公司`}
                          aria-pressed={isSelected}
                          onClick={() => openIndustry(ind.code)}
                          className="absolute overflow-hidden p-1.5 text-left align-top transition-[filter] hover:brightness-110"
                          style={{
                            left: `${r.x}%`,
                            top: `${r.y}%`,
                            width: `${r.w}%`,
                            height: `${r.h}%`,
                            background: cluster.color,
                            opacity: isSelected ? 1 : 0.82,
                            boxShadow: isSelected
                              ? "inset 0 0 0 3px var(--text)"
                              : "inset 0 0 0 1px var(--bg)",
                            color: "var(--tile-text)",
                          }}
                        >
                          <span
                            className={`block font-bold leading-tight ${
                              big ? "text-lg" : medium ? "text-sm" : "text-xs"
                            }`}
                          >
                            {starredIndustries.has(ind.code) ? "★ " : ""}
                            {ind.name.replace(/(工業|業)$/, "")}
                          </span>
                          <span className="mono block text-[11px] leading-tight opacity-90">
                            {list.length} 家
                          </span>
                          {big && top && (
                            <span className="mt-1 block text-xs leading-tight opacity-90">
                              資本額最大：{top.name}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}

            {starredOnly && starredIndustries.size === 0 && (
              <p className="mt-8 text-center text-sm text-[var(--dim)]">
                還沒有星號產業。點開任一產業，按「☆ 加入觀察」。
              </p>
            )}

            {/* Detail */}
            <div ref={detailRef} className="scroll-mt-4">
              {selectedIndustry ? (
                <IndustryDetail
                  key={selectedIndustry.code}
                  industry={selectedIndustry}
                  companies={selectedCompanies}
                  allCompanies={data.companies.filter(
                    (c) => c.industryCode === selectedIndustry.code,
                  )}
                  starred={starredIndustries.has(selectedIndustry.code)}
                  note={notes.get(selectedIndustry.code) ?? ""}
                  starredCompanies={starredCompanies}
                  highlight={highlight}
                  detailQuery={detailQuery}
                  setDetailQuery={setDetailQuery}
                  onToggleStar={() => starIndustry.mutate(selectedIndustry.code)}
                  onToggleCompany={(code) => starCompany.mutate(code)}
                  onOpenCompany={openCompany}
                  themesOfCompany={themesOfCompany}
                  onOpenTheme={openTheme}
                />
              ) : (
                <p className="mt-8 text-center text-sm text-[var(--dim)]">
                  點地圖上任一格，看該產業的公司清單與研究筆記。
                </p>
              )}
            </div>

              </>
            )}

            <footer className="mt-10 border-t border-[var(--border)] pt-4 text-xs leading-relaxed text-[var(--dim)]">
              公司名冊來源：臺灣證券交易所、證券櫃檯買賣中心公開資訊（上市公司／上櫃公司基本資料）。
              題材為市場主題歸納，成分股與角色依各題材附的來源新聞／文章整理，新聞自動發現的題材會附原始連結；題材歸屬不代表公司營收占比。
              「資本額」為實收資本額，非市值。資金流向分盤中與盤後：盤中為證交所 MIS 盤中行情（延遲約 5 秒）的成交熱度估算，非法人買賣超；盤後為三大法人買賣超股數乘收盤價的估算金額，來源為證交所／櫃買中心公開盤後資料，每日盤後更新。點任一公司可看基本財報（月營收、季財報、股利、同業對照與法人籌碼，來源為證交所／櫃買中心／公開資訊觀測站公開資料）。本頁為分類研究工具，不含投資建議。
            </footer>
            </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function IndustryDetail(props: {
  industry: Industry;
  companies: Company[];
  allCompanies: Company[];
  starred: boolean;
  note: string;
  starredCompanies: Set<string>;
  highlight: string | null;
  detailQuery: string;
  setDetailQuery: (v: string) => void;
  onToggleStar: () => void;
  onToggleCompany: (code: string) => void;
  onOpenCompany: (code: string) => void;
  themesOfCompany: Map<string, Theme[]>;
  onOpenTheme: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [noteDraft, setNoteDraft] = useState(props.note);
  const [noteMsg, setNoteMsg] = useState("");
  const saveNote = useMutation({
    mutationFn: () => api.saveIndustryNote({ code: props.industry.code, note: noteDraft }),
    onSuccess: () => {
      setNoteMsg("已儲存");
      queryClient.invalidateQueries({ queryKey: ["map"] });
    },
    onError: () => setNoteMsg("儲存失敗，請再試一次"),
  });

  const listed = props.allCompanies.filter((c) => c.market === "上市").length;
  const otc = props.allCompanies.length - listed;
  const totalCapital = props.allCompanies.reduce((s, c) => s + c.capital, 0);
  const q = props.detailQuery.trim().toLowerCase();
  const shown = q
    ? props.companies.filter(
        (c) => c.code.includes(q) || c.name.toLowerCase().includes(q),
      )
    : props.companies;
  const top3 = [...props.allCompanies].sort((a, b) => b.capital - a.capital).slice(0, 3);

  return (
    <section className="mt-8 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">
            <span
              className="mr-2 inline-block h-3.5 w-3.5 rounded-sm align-baseline"
              style={{ background: clusterColor(props.industry.cluster) }}
            />
            {props.industry.name}
            <span className="mono ml-2 text-sm font-normal text-[var(--dim)]">
              產業別 {props.industry.code}
            </span>
          </h2>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {props.industry.cluster}
            {props.industry.desc && <> · {props.industry.desc}</>}
          </p>
        </div>
        <button
          type="button"
          aria-pressed={props.starred}
          onClick={props.onToggleStar}
          className={`rounded-full px-4 py-1.5 text-sm font-medium ${
            props.starred
              ? "bg-[var(--text)] text-[var(--bg)]"
              : "border border-[var(--border)] bg-[var(--surface2)]"
          }`}
        >
          {props.starred ? "★ 觀察中" : "☆ 加入觀察"}
        </button>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-3 text-center">
        <div className="rounded-[var(--radius)] bg-[var(--surface2)] px-2 py-3">
          <div className="mono text-lg font-bold">{props.allCompanies.length}</div>
          <div className="text-xs text-[var(--dim)]">
            家（上市 {listed} · 上櫃 {otc}）
          </div>
        </div>
        <div className="rounded-[var(--radius)] bg-[var(--surface2)] px-2 py-3">
          <div className="mono whitespace-nowrap text-base font-bold sm:text-lg">
            {fmtCapital(totalCapital)}
          </div>
          <div className="text-xs text-[var(--dim)]">實收資本額合計</div>
        </div>
        <div className="rounded-[var(--radius)] bg-[var(--surface2)] px-2 py-3">
          <div className="text-lg font-bold">{top3[0]?.name ?? "—"}</div>
          <div className="text-xs text-[var(--dim)]">資本額最大</div>
        </div>
      </div>

      {top3.length > 0 && (
        <p className="mt-3 text-sm text-[var(--dim)]">
          代表公司（依資本額）：
          {top3.map((c, i) => (
            <span key={c.code}>
              {i > 0 && "、"}
              <span className="font-medium text-[var(--text)]">{c.name}</span>
              <span className="mono text-xs"> {c.code}</span>
            </span>
          ))}
        </p>
      )}

      <div className="mt-4">
        <label htmlFor="industry-note" className="text-sm font-semibold">
          研究筆記
        </label>
        <textarea
          id="industry-note"
          value={noteDraft}
          onChange={(e) => {
            setNoteDraft(e.target.value);
            setNoteMsg("");
          }}
          rows={3}
          {...FIELDS.saveIndustryNote.note}
          placeholder="這個產業的觀察、供應鏈位置、想追的公司…"
          className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
        />
        <div className="mt-1 flex items-center gap-3">
          <button
            type="button"
            onClick={() => saveNote.mutate()}
            disabled={saveNote.isPending || noteDraft === props.note}
            className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40"
          >
            {saveNote.isPending ? "儲存中…" : "儲存筆記"}
          </button>
          {noteMsg && <span className="text-xs text-[var(--dim)]">{noteMsg}</span>}
        </div>
      </div>

      <div className="mt-5 flex items-center gap-3">
        <h3 className="text-sm font-semibold">
          公司清單（依實收資本額排序）
        </h3>
        <input
          aria-label="在產業內搜尋公司"
          value={props.detailQuery}
          onChange={(e) => props.setDetailQuery(e.target.value)}
          placeholder="篩選代號／名稱"
          className="ml-auto w-36 rounded-full border border-[var(--border)] bg-[var(--surface2)] px-3 py-1.5 text-sm outline-none focus:border-[var(--accent)]"
        />
      </div>
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {shown.map((c) => (
          <li
            key={c.code}
            className={`flex items-center gap-2 py-2 ${
              props.highlight === c.code ? "rounded bg-[var(--surface2)] px-2" : ""
            }`}
          >
            <button
              type="button"
              aria-label={`${props.starredCompanies.has(c.code) ? "取消星號" : "星號"} ${c.name}`}
              aria-pressed={props.starredCompanies.has(c.code)}
              onClick={() => props.onToggleCompany(c.code)}
              className="w-9 shrink-0 text-lg leading-none"
            >
              {props.starredCompanies.has(c.code) ? "★" : "☆"}
            </button>
            <span className="mono w-12 shrink-0 text-sm text-[var(--dim)]">{c.code}</span>
            <span className="min-w-0 flex-1">
              <button
                type="button"
                aria-label={`查看 ${c.name} 基本財報`}
                onClick={() => props.onOpenCompany(c.code)}
                className="block max-w-full truncate text-left font-medium text-[var(--accent)]"
              >
                {c.name}
              </button>
              <span className="block break-words text-xs leading-snug text-[var(--dim)]">
                {c.market} · {c.fullName}
                {c.listedDate && <> · {fmtDate(c.listedDate)} 掛牌</>}
              </span>
              {(props.themesOfCompany.get(c.code) ?? []).length > 0 && (
                <span className="mt-1 flex flex-wrap gap-1">
                  {(props.themesOfCompany.get(c.code) ?? []).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => props.onOpenTheme(t.id)}
                      className="rounded-full px-2 py-0.5 text-[11px] font-medium text-[var(--tile-text)]"
                      style={{ background: categoryColor(t.category) }}
                    >
                      {t.name}
                    </button>
                  ))}
                </span>
              )}
            </span>
            <span className="mono shrink-0 whitespace-nowrap text-right text-sm">
              {fmtCapital(c.capital)}
            </span>
            {c.website && (
              <a
                href={c.website}
                target="_blank"
                rel="noreferrer"
                aria-label={`${c.name} 官方網站`}
                className="flex h-9 w-9 shrink-0 items-center justify-center text-[var(--dim)]"
              >
                ↗
              </a>
            )}
          </li>
        ))}
        {shown.length === 0 && (
          <li className="py-4 text-sm text-[var(--dim)]">此篩選下沒有公司。</li>
        )}
      </ul>
    </section>
  );
}

function ThemesSection(props: {
  themes: Theme[];
  allThemes: Theme[];
  themesSeeded: boolean;
  companyByCode: Map<string, Company>;
  starredThemes: Set<string>;
  selectedTheme: string | null;
  onOpenTheme: (id: string) => void;
  onToggleStar: (id: string) => void;
  onSeed: () => void;
  seeding: boolean;
  onDiscover: () => void;
  discovering: boolean;
}) {
  const [showForm, setShowForm] = useState(false);

  if (props.allThemes.length === 0) {
    return (
      <section className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
        <p className="text-base font-medium">還沒有題材</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          載入內建題材庫（光通訊、低軌衛星、機器人、量子、資安等 15 個），或直接搜尋財經新聞自動發現新題材。
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {!props.themesSeeded && (
            <button
              type="button"
              onClick={props.onSeed}
              disabled={props.seeding}
              className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
            >
              {props.seeding ? "載入中…" : "載入內建題材庫"}
            </button>
          )}
          <button
            type="button"
            onClick={props.onDiscover}
            disabled={props.discovering}
            className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-5 py-2.5 text-sm font-medium disabled:opacity-50"
          >
            {props.discovering ? "搜尋新聞中…" : "搜尋新聞題材"}
          </button>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-5 py-2.5 text-sm font-medium"
          >
            新增題材
          </button>
        </div>
        {showForm && (
          <div className="mt-4 text-left">
            <ThemeForm onDone={() => setShowForm(false)} />
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="mt-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-bold">題材清單</h2>
        <button
          type="button"
          aria-expanded={showForm}
          onClick={() => setShowForm((v) => !v)}
          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-medium"
        >
          {showForm ? "收起" : "＋ 新增題材"}
        </button>
      </div>
      {showForm && (
        <div className="mt-3">
          <ThemeForm onDone={() => setShowForm(false)} />
        </div>
      )}
      {props.themes.length === 0 && (
        <p className="mt-8 text-center text-sm text-[var(--dim)]">
          此篩選下沒有題材。換個分類，或按「搜尋新聞題材」找新題材。
        </p>
      )}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {props.themes.map((t) => {
          const memberCompanies = t.members
            .map((mm) => props.companyByCode.get(mm.code))
            .filter((c): c is Company => Boolean(c))
            .sort((a, b) => b.capital - a.capital);
          const isSelected = props.selectedTheme === t.id;
          return (
            <article
              key={t.id}
              onClick={() => props.onOpenTheme(t.id)}
              className="cursor-pointer rounded-[var(--radius)] border bg-[var(--surface)] p-4"
              style={{
                borderColor: isSelected ? "var(--text)" : "var(--border)",
                boxShadow: isSelected ? "inset 0 0 0 1px var(--text)" : undefined,
              }}
            >
              <div className="flex items-start gap-2">
                <span
                  className="mt-1 inline-block h-3.5 w-3.5 shrink-0 rounded-sm"
                  style={{ background: categoryColor(t.category) }}
                />
                <button
                  type="button"
                  aria-label={`開啟題材 ${t.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onOpenTheme(t.id);
                  }}
                  className="min-w-0 flex-1 text-left text-lg font-bold leading-tight"
                >
                  {t.name}
                </button>
                <button
                  type="button"
                  aria-label={`${props.starredThemes.has(t.id) ? "取消星號" : "星號"}題材 ${t.name}`}
                  aria-pressed={props.starredThemes.has(t.id)}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onToggleStar(t.id);
                  }}
                  className="w-9 shrink-0 text-lg leading-none"
                >
                  {props.starredThemes.has(t.id) ? "★" : "☆"}
                </button>
              </div>
              <p className="mt-1 text-sm leading-snug text-[var(--dim)]">{t.tagline}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {memberCompanies.slice(0, 8).map((c) => (
                  <span
                    key={c.code}
                    className="rounded-full bg-[var(--surface2)] px-2 py-0.5 text-xs"
                  >
                    {c.name}
                  </span>
                ))}
                {memberCompanies.length > 8 && (
                  <span className="rounded-full bg-[var(--surface2)] px-2 py-0.5 text-xs text-[var(--dim)]">
                    +{memberCompanies.length - 8}
                  </span>
                )}
              </div>
              <p className="mt-3 text-xs text-[var(--dim)]">
                {t.category} · {originLabel(t.origin)} ·{" "}
                <span className="mono">{t.members.length}</span> 家公司 ·{" "}
                <span className="mono">{t.news.length}</span> 篇來源新聞
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function ThemeForm(props: { theme?: Theme; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(props.theme?.name ?? "");
  const [category, setCategory] = useState(props.theme?.category ?? "AI 基礎建設");
  const [tagline, setTagline] = useState(props.theme?.tagline ?? "");
  const [description, setDescription] = useState(props.theme?.description ?? "");
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: async () =>
      props.theme
        ? await api.updateTheme({
            id: props.theme.id,
            name,
            category,
            tagline,
            description,
          })
        : await api.createTheme({ name, category, tagline, description }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["map"] });
      props.onDone();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "儲存失敗，請再試一次"),
  });

  const inputCls =
    "mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]";

  return (
    <form
      className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) {
          setError("請輸入題材名稱");
          return;
        }
        setError("");
        save.mutate();
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">
          題材名稱
          <input
            {...FIELDS.createTheme.name}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：光通訊、量子、資安"
            className={inputCls}
          />
        </label>
        <label className="text-sm font-medium">
          分類
          <select
            aria-label="題材分類"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={inputCls}
          >
            {THEME_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="mt-3 block text-sm font-medium">
        一句話說明
        <input
          {...FIELDS.createTheme.tagline}
          value={tagline}
          onChange={(e) => setTagline(e.target.value)}
          placeholder="這個題材在做什麼"
          className={inputCls}
        />
      </label>
      <label className="mt-3 block text-sm font-medium">
        題材邏輯與供應鏈
        <textarea
          {...FIELDS.createTheme.description}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          placeholder="驅動因素、供應鏈分工、觀察重點…"
          className={inputCls}
        />
      </label>
      <div className="mt-3 flex items-center gap-3">
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40"
        >
          {save.isPending ? "儲存中…" : props.theme ? "儲存題材" : "建立題材"}
        </button>
        <button
          type="button"
          onClick={props.onDone}
          className="rounded-full border border-[var(--border)] px-4 py-1.5 text-sm"
        >
          取消
        </button>
        {error && <span className="text-xs text-red-600">{error}</span>}
      </div>
    </form>
  );
}

function ThemeDetail(props: {
  theme: Theme;
  companyByCode: Map<string, Company>;
  allCompanies: Company[];
  industryName: (code: string) => string;
  starred: boolean;
  note: string;
  starredCompanies: Set<string>;
  onToggleStar: () => void;
  onToggleCompany: (code: string) => void;
  onOpenCompany: (code: string) => void;
  onDeleted: () => void;
}) {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["map"] });
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [noteDraft, setNoteDraft] = useState(props.note);
  const [noteMsg, setNoteMsg] = useState("");
  const [addQuery, setAddQuery] = useState("");
  const [addCode, setAddCode] = useState("");
  const [addRole, setAddRole] = useState("");
  const [addStage, setAddStage] = useState("");
  const [addError, setAddError] = useState("");

  const saveNote = useMutation({
    mutationFn: () => api.saveThemeNote({ id: props.theme.id, note: noteDraft }),
    onSuccess: () => {
      setNoteMsg("已儲存");
      invalidate();
    },
    onError: () => setNoteMsg("儲存失敗，請再試一次"),
  });
  const deleteTheme = useMutation({
    mutationFn: () => api.deleteTheme({ id: props.theme.id }),
    onSuccess: () => {
      invalidate();
      props.onDeleted();
    },
  });
  const removeMember = useMutation({
    mutationFn: (code: string) =>
      api.removeThemeMember({ themeId: props.theme.id, code }),
    onSettled: invalidate,
  });
  const addMember = useMutation({
    mutationFn: () =>
      api.addThemeMember({
        themeId: props.theme.id,
        code: addCode,
        role: addRole,
        stage: addStage,
      }),
    onSuccess: () => {
      setAddQuery("");
      setAddCode("");
      setAddRole("");
      setAddStage("");
      setAddError("");
      invalidate();
    },
    onError: (e) =>
      setAddError(e instanceof Error ? e.message : "新增失敗，請再試一次"),
  });

  const memberCodes = new Set(props.theme.members.map((mm) => mm.code));
  const addResults = useMemo(() => {
    const q = addQuery.trim().toLowerCase();
    if (!q) return [];
    return props.allCompanies
      .filter(
        (c) =>
          !memberCodes.has(c.code) &&
          (c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)),
      )
      .slice(0, 8);
    // memberCodes is derived from props.theme each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addQuery, props.allCompanies, props.theme]);

  const stages: { stage: string; members: Theme["members"] }[] = [];
  for (const mm of props.theme.members) {
    const stage = mm.stage || "相關公司";
    const group = stages.find((s) => s.stage === stage);
    if (group) group.members.push(mm);
    else stages.push({ stage, members: [mm] });
  }
  for (const group of stages) {
    group.members.sort(
      (a, b) =>
        (props.companyByCode.get(b.code)?.capital ?? 0) -
        (props.companyByCode.get(a.code)?.capital ?? 0),
    );
  }

  const inputCls =
    "rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]";

  return (
    <section className="mt-8 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold">
            <span
              className="mr-2 inline-block h-3.5 w-3.5 rounded-sm align-baseline"
              style={{ background: categoryColor(props.theme.category) }}
            />
            {props.theme.name}
          </h2>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {props.theme.category} · {originLabel(props.theme.origin)} ·{" "}
            {props.theme.members.length} 家相關公司
            {props.theme.tagline && <> · {props.theme.tagline}</>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={props.starred}
            onClick={props.onToggleStar}
            className={`rounded-full px-4 py-1.5 text-sm font-medium ${
              props.starred
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "border border-[var(--border)] bg-[var(--surface2)]"
            }`}
          >
            {props.starred ? "★ 觀察中" : "☆ 加入觀察"}
          </button>
          <button
            type="button"
            aria-expanded={editing}
            onClick={() => setEditing((v) => !v)}
            className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-4 py-1.5 text-sm font-medium"
          >
            編輯題材
          </button>
          {confirmDelete ? (
            <>
              <button
                type="button"
                onClick={() => deleteTheme.mutate()}
                disabled={deleteTheme.isPending}
                className="rounded-full bg-red-600 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {deleteTheme.isPending ? "刪除中…" : "確定刪除"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-full border border-[var(--border)] px-4 py-1.5 text-sm"
              >
                取消
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-4 py-1.5 text-sm font-medium text-red-600"
            >
              刪除題材
            </button>
          )}
        </div>
      </div>

      {editing && (
        <div className="mt-4">
          <ThemeForm theme={props.theme} onDone={() => setEditing(false)} />
        </div>
      )}

      {props.theme.description && (
        <p className="mt-3 text-sm leading-relaxed">{props.theme.description}</p>
      )}

      <h3 className="mt-5 text-sm font-semibold">相關公司（依供應鏈環節）</h3>
      {props.theme.members.length === 0 && (
        <p className="mt-2 text-sm text-[var(--dim)]">
          還沒有公司。用下方搜尋加入，或按「搜尋新聞題材」自動對應。
        </p>
      )}
      {stages.map((group) => (
        <div key={group.stage} className="mt-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">
            {group.stage}
          </h4>
          <ul className="mt-1 divide-y divide-[var(--border)]">
            {group.members.map((mm) => {
              const c = props.companyByCode.get(mm.code);
              if (!c) return null;
              return (
                <li key={mm.code} className="flex items-center gap-2 py-2">
                  <button
                    type="button"
                    aria-label={`${props.starredCompanies.has(c.code) ? "取消星號" : "星號"} ${c.name}`}
                    aria-pressed={props.starredCompanies.has(c.code)}
                    onClick={() => props.onToggleCompany(c.code)}
                    className="w-9 shrink-0 text-lg leading-none"
                  >
                    {props.starredCompanies.has(c.code) ? "★" : "☆"}
                  </button>
                  <span className="mono w-12 shrink-0 text-sm text-[var(--dim)]">
                    {c.code}
                  </span>
                  <span className="min-w-0 flex-1">
                    <button
                      type="button"
                      aria-label={`查看 ${c.name} 基本財報`}
                      onClick={() => props.onOpenCompany(c.code)}
                      className="block max-w-full truncate text-left font-medium text-[var(--accent)]"
                    >
                      {c.name}
                    </button>
                    <span className="block break-words text-xs leading-snug text-[var(--dim)]">
                      {mm.role || "—"} · {c.market} · {props.industryName(c.industryCode)}
                    </span>
                  </span>
                  <span className="mono hidden shrink-0 whitespace-nowrap text-right text-sm sm:block">
                    {fmtCapital(c.capital)}
                  </span>
                  {c.website && (
                    <a
                      href={c.website}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`${c.name} 官方網站`}
                      className="flex h-9 w-9 shrink-0 items-center justify-center text-[var(--dim)]"
                    >
                      ↗
                    </a>
                  )}
                  <button
                    type="button"
                    aria-label={`從題材移除 ${c.name}`}
                    onClick={() => removeMember.mutate(c.code)}
                    className="shrink-0 rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--dim)]"
                  >
                    移除
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      <div className="relative mt-4 rounded-[var(--radius)] bg-[var(--surface2)] p-3">
        <h4 className="text-sm font-semibold">加入公司</h4>
        <div className="mt-2 flex flex-wrap gap-2">
          <input
            aria-label="搜尋要加入的公司代號或名稱"
            value={addQuery}
            onChange={(e) => {
              setAddQuery(e.target.value);
              setAddCode("");
            }}
            placeholder="搜尋代號／名稱，如 2330、台積電"
            className={`${inputCls} min-w-44 flex-1 bg-[var(--surface)]`}
          />
          <input
            aria-label="公司在題材中的角色"
            {...FIELDS.addThemeMember.role}
            value={addRole}
            onChange={(e) => setAddRole(e.target.value)}
            placeholder="角色（選填）"
            className={`${inputCls} w-36 bg-[var(--surface)]`}
          />
          <input
            aria-label="供應鏈環節"
            {...FIELDS.addThemeMember.stage}
            value={addStage}
            onChange={(e) => setAddStage(e.target.value)}
            placeholder="環節（選填）"
            className={`${inputCls} w-32 bg-[var(--surface)]`}
          />
          <button
            type="button"
            disabled={!addCode || addMember.isPending}
            onClick={() => addMember.mutate()}
            className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40"
          >
            {addMember.isPending ? "加入中…" : addCode ? `加入 ${addCode}` : "加入"}
          </button>
        </div>
        {addQuery.trim() && !addCode && (
          <ul className="mt-2 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
            {addResults.length === 0 && (
              <li className="px-3 py-2 text-sm text-[var(--dim)]">找不到可加入的公司</li>
            )}
            {addResults.map((c) => (
              <li key={c.code}>
                <button
                  type="button"
                  onClick={() => {
                    setAddCode(c.code);
                    setAddQuery(`${c.code} ${c.name}`);
                  }}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-[var(--surface2)]"
                >
                  <span className="mono text-sm text-[var(--dim)]">{c.code}</span>
                  <span className="font-medium">{c.name}</span>
                  <span className="ml-auto text-xs text-[var(--dim)]">
                    {c.market} · {props.industryName(c.industryCode)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {addError && <p className="mt-2 text-xs text-red-600">{addError}</p>}
      </div>

      <h3 className="mt-6 text-sm font-semibold">來源新聞</h3>
      {props.theme.news.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--dim)]">
          尚無來源新聞。按上方「搜尋新聞題材」會自動附上相關報導。
        </p>
      ) : (
        <ul className="mt-2 space-y-2">
          {props.theme.news.map((n) => (
            <li key={n.url} className="text-sm leading-snug">
              <a
                href={n.url}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
              >
                {n.title}
              </a>
              <span className="text-xs text-[var(--dim)]">
                {n.sourceName && <> · {n.sourceName}</>}
                {n.publishedAt && <> · {n.publishedAt}</>}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6">
        <label htmlFor="theme-note" className="text-sm font-semibold">
          研究筆記
        </label>
        <textarea
          id="theme-note"
          value={noteDraft}
          onChange={(e) => {
            setNoteDraft(e.target.value);
            setNoteMsg("");
          }}
          rows={3}
          {...FIELDS.saveThemeNote.note}
          placeholder="這個題材的催化劑、純度判斷、想追的公司…"
          className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
        />
        <div className="mt-1 flex items-center gap-3">
          <button
            type="button"
            onClick={() => saveNote.mutate()}
            disabled={saveNote.isPending || noteDraft === props.note}
            className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-40"
          >
            {saveNote.isPending ? "儲存中…" : "儲存筆記"}
          </button>
          {noteMsg && <span className="text-xs text-[var(--dim)]">{noteMsg}</span>}
        </div>
      </div>
    </section>
  );
}

// --- 資金流向：板塊輪動泡泡圖 ---
type FlowData = ApiResponse<typeof api, "getFlow">;
type FlowDay = FlowData["market"][number];
type FlowSector = {
  key: string;
  kind: "industry" | "theme";
  id: string;
  name: string;
  sub: string;
  companyCount: number;
  daily: FlowDay[];
  starred: boolean;
  origin?: string;
  members?: { code: string; name: string; dailyNet: number[] }[];
};

function fmtYi(v: number): string {
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  const abs = Math.abs(v);
  if (abs >= 1e7) {
    const yi = abs / 1e8;
    return `${sign}${yi >= 100 ? yi.toFixed(0) : yi >= 10 ? yi.toFixed(1) : yi.toFixed(2)}億`;
  }
  if (abs >= 1e4) return `${sign}${(abs / 1e4).toFixed(0)}萬`;
  return `${sign}${abs.toFixed(0)}`;
}

// Absolute amount without the leading + (for use after 買超/賣超/大買/大賣）.
function fmtYiAbs(v: number): string {
  return fmtYi(Math.abs(v)).replace(/^\+/, "");
}

function flowColor(v: number): string {
  return v > 0 ? "var(--c-up)" : v < 0 ? "var(--c-down)" : "var(--dim)";
}

function sumNet(daily: FlowDay[], from: number, to: number): number {
  let s = 0;
  for (let i = Math.max(0, from); i <= to && i < daily.length; i++) {
    s += daily[i]?.net ?? 0;
  }
  return s;
}

type SectorMetrics = {
  sector: FlowSector;
  dayNet: number;
  net5: number;
  momentum: number;
  gross20: number;
  net20: number;
  tradeShare: number;
  breadth: FlowDay | undefined;
};

type Quadrant = "漲潮" | "輪動" | "觀望" | "退潮";

function quadrantOf(m: SectorMetrics): Quadrant {
  if (m.net5 >= 0) return m.momentum >= 0 ? "漲潮" : "輪動";
  return m.momentum >= 0 ? "觀望" : "退潮";
}

function quadrantColor(q: Quadrant): string {
  if (q === "漲潮") return "var(--c-up)";
  if (q === "退潮") return "var(--c-down)";
  return "var(--dim)";
}

function sectorMetrics(
  sector: FlowSector,
  asOf: number,
  market: FlowDay[],
): SectorMetrics {
  const net5 = sumNet(sector.daily, asOf - 4, asOf);
  const prev5 = sumNet(sector.daily, asOf - 9, asOf - 5);
  let gross20 = 0;
  for (let i = Math.max(0, asOf - 19); i <= asOf; i++) {
    gross20 += Math.abs(sector.daily[i]?.net ?? 0);
  }
  const marketTrade = market[asOf]?.tradeValue ?? 0;
  return {
    sector,
    dayNet: sector.daily[asOf]?.net ?? 0,
    net5,
    momentum: (net5 - prev5) / 5,
    gross20,
    net20: sumNet(sector.daily, asOf - 19, asOf),
    tradeShare:
      marketTrade > 0
        ? ((sector.daily[asOf]?.tradeValue ?? 0) / marketTrade) * 100
        : 0,
    breadth: sector.daily[asOf],
  };
}

type FlowSectionProps = {
  starredIndustries: Set<string>;
  starredThemes: Set<string>;
  starredOnly: boolean;
  onOpenCompany: (code: string) => void;
  onOpenIndustry: (code: string, companyCode?: string) => void;
  onOpenTheme: (id: string) => void;
  onToggleIndustryStar: (code: string) => void;
  onToggleThemeStar: (id: string) => void;
};

// 資金流向 splits into 盤中 (intraday trading-activity proxy from MIS
// quotes) and 盤後 (三大法人 net flow, published after close). Default to
// 盤中 during trading hours, 盤後 otherwise.
function FlowSection(props: FlowSectionProps) {
  const [mode, setMode] = useState<"intraday" | "post">(() => {
    const now = new Date(Date.now() + 8 * 3600_000);
    const weekday = now.getUTCDay() >= 1 && now.getUTCDay() <= 5;
    const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    return weekday && minutes >= 8 * 60 + 55 && minutes <= 13 * 60 + 35
      ? "intraday"
      : "post";
  });
  return (
    <section className="mt-5">
      <div
        className="grid grid-cols-2 gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1"
        aria-label="資金流向盤中盤後切換"
      >
        {(
          [
            ["intraday", "盤中資金流向"],
            ["post", "盤後法人流向"],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => setMode(m)}
            className={`rounded-full py-2 text-sm font-bold ${
              mode === m ? "bg-[var(--text)] text-[var(--bg)]" : "text-[var(--dim)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
        {mode === "intraday"
          ? "盤中版用成交金額比重與加權漲跌看資金往哪個題材集中（三大法人買賣超盤中不公布，盤後才有）。"
          : "盤後版是三大法人（外資、投信、自營商）實際買賣超，每日盤後約 18:30 後更新。"}
      </p>
      {mode === "intraday" ? (
        <IntradayFlow {...props} />
      ) : (
        <PostMarketFlow {...props} />
      )}
    </section>
  );
}

function PostMarketFlow(props: FlowSectionProps) {
  const queryClient = useQueryClient();
  const flow = useQuery({ queryKey: ["flow"], queryFn: () => api.getFlow({}) });
  const [kind, setKind] = useState<"industry" | "theme">("theme");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  // Replay position is a date, not an index: backfill prepends older days
  // and the daily update appends new ones, and either would silently move
  // an index-based frame mid-playback. null = latest day.
  const [asOfDate, setAsOfDate] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [backfillError, setBackfillError] = useState("");
  const backfillStarted = useRef(false);

  const refreshFlow = useMutation({
    mutationFn: () => api.refreshFlow({}),
    onError: () => {},
  });

  const data = flow.data;
  const dates = data?.dates ?? [];
  const dayCount = dates.length;
  const minIdx = Math.min(9, Math.max(0, dayCount - 1));
  const asOfFound = asOfDate ? dates.indexOf(asOfDate) : -1;
  const asOfIdx =
    asOfFound >= 0
      ? Math.min(Math.max(asOfFound, minIdx), dayCount - 1)
      : dayCount - 1;

  const runBackfill = async () => {
    if (backfilling) return;
    setBackfilling(true);
    setBackfillError("");
    // Each round stores a few more days server-side. A failed round (the
    // official sources are slow, especially TPEx) is retried a few times
    // before giving up, since the days already stored are kept either way.
    let failures = 0;
    try {
      for (let round = 0; round < 15; round++) {
        const current = queryClient.getQueryData<FlowData>(["flow"]);
        if ((current?.dates.length ?? 0) >= 21 && round > 0) break;
        try {
          const result = await api.refreshFlow({});
          failures = 0;
          await queryClient.invalidateQueries({ queryKey: ["flow"] });
          await flow.refetch();
          const updated = queryClient.getQueryData<FlowData>(["flow"]);
          if ((updated?.dates.length ?? 0) >= 21) break;
          if (result.progressDays === 0) break;
        } catch {
          failures += 1;
          await flow.refetch();
          if (failures >= 3) throw new Error("refresh failed");
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    } catch {
      setBackfillError("抓取中斷，已抓到的天數會保留，可再按一次續抓。");
    } finally {
      setBackfilling(false);
    }
  };

  useEffect(() => {
    if (!data || backfillStarted.current) return;
    if (data.dates.length < 21) {
      backfillStarted.current = true;
      void runBackfill();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // One timeout per frame, chained off the current frame, so a slow render
  // or a data refetch can never queue up skipped/doubled frames.
  useEffect(() => {
    if (!playing) return;
    if (asOfIdx >= dayCount - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => {
      setAsOfDate(dates[asOfIdx + 1] ?? null);
    }, 800);
    return () => clearTimeout(timer);
  }, [playing, asOfIdx, dayCount, dates]);

  const industrySectors = useMemo<FlowSector[]>(() => {
    if (!data) return [];
    const list: FlowSector[] = data.industries.map((i) => ({
      key: `industry:${i.code}`,
      kind: "industry" as const,
      id: i.code,
      name: i.name,
      sub: i.cluster,
      companyCount: i.companyCount,
      daily: i.daily,
      starred: props.starredIndustries.has(i.code),
    }));
    return props.starredOnly ? list.filter((s) => s.starred) : list;
  }, [data, props.starredOnly, props.starredIndustries]);

  // Every theme from the themes table (built-in, news-discovered, and
  // user-added alike), so the classification below always matches the
  // 新題材 tab; adding a theme there makes it appear here on next open.
  const themeSectors = useMemo<FlowSector[]>(() => {
    if (!data) return [];
    const list: FlowSector[] = data.themes.map((t) => ({
      key: `theme:${t.id}`,
      kind: "theme" as const,
      id: t.id,
      name: t.name,
      sub: t.category || "其他",
      companyCount: t.companyCount,
      daily: t.daily,
      starred: props.starredThemes.has(t.id),
      origin: t.origin,
      members: t.members,
    }));
    return props.starredOnly ? list.filter((s) => s.starred) : list;
  }, [data, props.starredOnly, props.starredThemes]);

  const sectors = kind === "industry" ? industrySectors : themeSectors;

  const metrics = useMemo(
    () =>
      dayCount > 0
        ? sectors.map((s) => sectorMetrics(s, asOfIdx, data?.market ?? []))
        : [],
    [sectors, asOfIdx, data, dayCount],
  );
  const themeMetrics = useMemo(
    () =>
      dayCount > 0
        ? themeSectors.map((s) => sectorMetrics(s, asOfIdx, data?.market ?? []))
        : [],
    [themeSectors, asOfIdx, data, dayCount],
  );
  const industryMetrics = useMemo(
    () =>
      dayCount > 0
        ? industrySectors.map((s) => sectorMetrics(s, asOfIdx, data?.market ?? []))
        : [],
    [industrySectors, asOfIdx, data, dayCount],
  );
  // Default selection is pinned to the largest sector on the LATEST day,
  // not the replay frame: otherwise the highlighted bubble and the detail
  // panel below swapped sector (and remounted, collapsing its member list
  // while refetching) on almost every playback frame.
  const defaultKey = useMemo(() => {
    if (dayCount === 0) return null;
    const pool = sectors.length > 0 ? sectors : themeSectors;
    let best: string | null = null;
    let bestAbs = -1;
    for (const s of pool) {
      const abs = Math.abs(sumNet(s.daily, dayCount - 5, dayCount - 1));
      if (abs > bestAbs) {
        bestAbs = abs;
        best = s.key;
      }
    }
    return best;
  }, [sectors, themeSectors, dayCount]);
  const selected =
    [...themeMetrics, ...industryMetrics].find(
      (m) => m.sector.key === (selectedKey ?? defaultKey),
    ) ??
    [...metrics].sort((a, b) => Math.abs(b.net5) - Math.abs(a.net5))[0] ??
    [...themeMetrics].sort((a, b) => Math.abs(b.net5) - Math.abs(a.net5))[0];

  // Bubble axes are scaled over the WHOLE replay window, not the current
  // frame. Per-frame maxima rescaled x/y/radius (and added/removed tick
  // labels) every 800 ms, so bubbles jumped around a moving coordinate
  // system instead of travelling through a fixed one.
  const bubbleScale = useMemo(() => {
    let maxX = 1;
    let maxY = 1;
    let maxG = 1;
    for (let idx = minIdx; idx < dayCount; idx++) {
      for (const s of sectors) {
        const m = sectorMetrics(s, idx, data?.market ?? []);
        maxX = Math.max(maxX, Math.abs(m.net5));
        maxY = Math.max(maxY, Math.abs(m.momentum));
        maxG = Math.max(maxG, m.gross20);
      }
    }
    return { maxX, maxY, maxG };
  }, [sectors, minIdx, dayCount, data]);
  // Same fixed-scale idea for the theme cards' net5 bars below the chart.
  const themeBarScale = useMemo(() => {
    let max = 1;
    for (let idx = minIdx; idx < dayCount; idx++) {
      for (const s of themeSectors) {
        max = Math.max(max, Math.abs(sumNet(s.daily, idx - 4, idx)));
      }
    }
    return max;
  }, [themeSectors, minIdx, dayCount]);

  // How many themes each stock belongs to (across ALL themes, not just
  // the starred filter), for the overlap warning on theme cards.
  const themeCountByCode = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of data?.themes ?? []) {
      for (const member of t.members) {
        counts.set(member.code, (counts.get(member.code) ?? 0) + 1);
      }
    }
    return counts;
  }, [data]);

  const selectTheme = (key: string) => {
    setKind("theme");
    setSelectedKey(key);
    requestAnimationFrame(() =>
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };

  if (flow.isPending) {
    return <p className="py-16 text-center text-sm text-[var(--dim)]">載入資金流向中…</p>;
  }
  if (flow.error || !data) {
    return <p className="py-16 text-center text-sm">資金流向載入失敗，請重新整理頁面。</p>;
  }

  return (
    <section className="mt-5">
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="grid grid-cols-2 gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1"
          aria-label="資金流向分類"
        >
          {(
            [
              ["theme", "各題材"],
              ["industry", "官方產業別"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                setKind(k);
                setSelectedKey(null);
              }}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold ${
                kind === k ? "bg-[var(--text)] text-[var(--bg)]" : "text-[var(--dim)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void runBackfill()}
          disabled={backfilling}
          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {backfilling ? "抓取盤後資料中…" : "更新資金流向"}
        </button>
        <span className="ml-auto text-xs text-[var(--dim)]">
          {dayCount > 0 ? (
            <>
              資料至 <span className="mono">{dates[dayCount - 1]}</span> · 共{" "}
              <span className="mono">{dayCount}</span> 個交易日
            </>
          ) : (
            "尚無盤後資料"
          )}
        </span>
      </div>
      <RefreshStatusLine
        status={data.status}
        mutation={refreshFlow}
        locale="zh-TW"
        text={{
          refreshing: "抓取證交所／櫃買中心盤後法人資料中，櫃買中心回應較慢…",
          updated: "資金流向更新於 {time}",
          lastUpdated: "上次更新 {time}（每日盤後約 18:30 後自動更新）",
          failed: "資金流向更新失敗，顯示的是上次抓到的資料。",
          slow: "抓取比平常久，稍後再回來看。",
        }}
        className="mt-1 text-xs text-[var(--dim)]"
      />
      {backfilling && (
        <p className="mt-1 text-xs text-[var(--dim)]">
          回補歷史交易日中（已 {dayCount}/21 日），每段約一分鐘，圖表會逐步完整。
        </p>
      )}
      {backfillError && <p className="mt-1 text-xs text-red-600">{backfillError}</p>}

      {dayCount === 0 && (
        <div className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="text-base font-medium">還沒有資金流向資料</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            從證交所與櫃買中心抓取近 21 個交易日的三大法人買賣超，分段抓取約需幾分鐘，抓到的天數會即時顯示。
          </p>
          <button
            type="button"
            onClick={() => void runBackfill()}
            disabled={backfilling}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            {backfilling ? "抓取中…" : "抓取盤後法人資料"}
          </button>
        </div>
      )}

      {dayCount > 0 && dayCount < 10 && (
        <p className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
          已有 {dayCount} 個交易日，泡泡圖需要至少 10 日（近 5 日對前 5 日）才完整
          {backfilling ? "，回補進行中…" : "，按「更新資金流向」續抓。"}
        </p>
      )}

      {dayCount >= 5 && metrics.length > 0 && (
        <>
          <h2 className="mt-6 text-lg font-bold">
            板塊輪動泡泡圖（{kind === "theme" ? "各題材" : "官方產業別"}）
          </h2>
          <FlowBubbleChart
            metrics={metrics}
            scale={bubbleScale}
            selectedKey={selected?.sector.key ?? null}
            onSelect={setSelectedKey}
          />
          <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
            橫軸＝近 5 日三大法人淨買賣超（右＝買超、紅；左＝賣超、綠），縱軸＝力道變化（近 5
            日日均減前 5 日日均，上＝流入加速），泡泡大小＝近 20
            日買賣超規模。座標以平方根壓縮，避免權值板塊壓扁其他板塊。點泡泡看明細。
          </p>

          {/* Replay */}
          <div className="mt-4 flex items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <button
              type="button"
              aria-label={playing ? "暫停回放" : "播放資金軌跡回放"}
              onClick={() => {
                if (!playing && asOfIdx >= dayCount - 1)
                  setAsOfDate(dates[minIdx] ?? null);
                setPlaying((v) => !v);
              }}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--text)] text-sm text-[var(--bg)]"
            >
              {playing ? "❚❚" : "▶"}
            </button>
            <div className="min-w-0 flex-1">
              <label
                htmlFor="flow-replay"
                className="whitespace-nowrap text-xs text-[var(--dim)]"
              >
                回放截止日 <span className="mono">{dates[asOfIdx]}</span>
                {/* Reserved space: appearing/disappearing text resized the
                    slider and shifted the bar on the first/last frame. */}
                <span className={asOfIdx === dayCount - 1 ? "" : "invisible"}>
                  （最新）
                </span>
              </label>
              <input
                id="flow-replay"
                aria-label="資金軌跡回放截止日"
                type="range"
                min={minIdx}
                max={dayCount - 1}
                value={asOfIdx}
                onChange={(e) => {
                  setPlaying(false);
                  const v = Number(e.target.value);
                  setAsOfDate(v >= dayCount - 1 ? null : (dates[v] ?? null));
                }}
                className="w-full accent-[var(--accent)]"
              />
            </div>
            {/* Always rendered (invisible at the latest day) so the slider
                width never changes when playback starts or ends. */}
            <button
              type="button"
              aria-hidden={asOfIdx === dayCount - 1}
              tabIndex={asOfIdx === dayCount - 1 ? -1 : 0}
              disabled={asOfIdx === dayCount - 1}
              onClick={() => {
                setPlaying(false);
                setAsOfDate(null);
              }}
              className={`shrink-0 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-medium ${
                asOfIdx === dayCount - 1 ? "invisible" : ""
              }`}
            >
              回最新
            </button>
          </div>
        </>
      )}

      {dayCount > 0 && (
        <ThemeFlowClassification
          themeCountByCode={themeCountByCode}
          metrics={themeMetrics}
          totalThemes={data.themes.length}
          starredOnly={props.starredOnly}
          asOfIdx={asOfIdx}
          asOfDate={dates[asOfIdx] ?? ""}
          dayCount={dayCount}
          selectedKey={selected?.sector.key ?? null}
          onSelect={selectTheme}
          playing={playing}
          maxAbsNet5={themeBarScale}
        />
      )}

      {dayCount >= 5 && metrics.length > 0 && (
        <FlowRankings
          metrics={metrics}
          asOfDate={dates[asOfIdx] ?? ""}
          selectedKey={selected?.sector.key ?? null}
          onSelect={setSelectedKey}
        />
      )}

      {dayCount >= 5 && metrics.length === 0 && (
        <p className="mt-8 text-center text-sm text-[var(--dim)]">
          「{kind === "theme" ? "新題材" : "官方產業別"}」目前沒有可顯示的板塊
          {props.starredOnly ? "（星號篩選中）" : ""}。可切換上方分類
          {props.starredOnly ? "、取消「只看星號」" : ""}，或先在產業／題材加上星號。
        </p>
      )}

      {dayCount > 0 && selected && (
        <div ref={detailRef} className="scroll-mt-4">
          <FlowSectorDetail
            key={selected.sector.key}
            metrics={selected}
            dates={dates}
            asOfIdx={asOfIdx}
            onOpenCompany={props.onOpenCompany}
            onOpenIndustry={props.onOpenIndustry}
            onOpenTheme={props.onOpenTheme}
            onToggleStar={() =>
              selected.sector.kind === "industry"
                ? props.onToggleIndustryStar(selected.sector.id)
                : props.onToggleThemeStar(selected.sector.id)
            }
          />
        </div>
      )}

      <p className="mt-6 text-xs leading-relaxed text-[var(--dim)]">
        金額為估算：三大法人（外資、投信、自營商）買賣超股數 ×
        當日收盤價，依證交所三大法人買賣超日報與每日收盤行情、櫃買中心三大法人買賣明細與上櫃股票行情計算，只含上市櫃公司（不含
        ETF）。成交比重與漲跌家數用來看資金是否只集中在權值股。盤後資料，每日約 18:30
        後自動更新，非投資建議。
      </p>
    </section>
  );
}

// --- 盤中資金流向：成交熱度代理指標（非法人買賣超） ---
type IntradayData = ApiResponse<typeof api, "getIntraday">;
type IntradaySector = {
  key: string;
  kind: "industry" | "theme";
  id: string;
  name: string;
  sub: string;
  companyCount: number;
  amount: number;
  share: number;
  wtdChange: number;
  up: number;
  down: number;
  flat: number;
  starred: boolean;
  origin?: string;
  topMembers: IntradayData["industries"][number]["topMembers"];
  members?: IntradayData["themes"][number]["members"];
  shareDelta: number | null;
  shareSeries: (number | null)[];
};

function fmtSignedPct(v: number, digits = 2): string {
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}%`;
}

function fmtFetchedAt(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

function intradayBadge(s: IntradaySector): { label: string; color: string } {
  if (s.shareDelta !== null && Math.abs(s.shareDelta) >= 0.05) {
    if (s.shareDelta > 0)
      return s.wtdChange >= 0
        ? { label: "資金集中流入", color: "var(--c-up)" }
        : { label: "爆量下跌", color: "var(--c-down)" };
    return s.wtdChange >= 0
      ? { label: "量縮上漲", color: "var(--dim)" }
      : { label: "資金退潮", color: "var(--c-down)" };
  }
  if (s.wtdChange > 0.05) return { label: "上漲", color: "var(--c-up)" };
  if (s.wtdChange < -0.05) return { label: "下跌", color: "var(--c-down)" };
  return { label: "平盤附近", color: "var(--dim)" };
}

function IntradayFlow(props: FlowSectionProps) {
  const queryClient = useQueryClient();
  const intraday = useQuery({
    queryKey: ["intraday"],
    queryFn: () => api.getIntraday({}),
  });
  const [kind, setKind] = useState<"industry" | "theme">("theme");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState("");
  const detailRef = useRef<HTMLDivElement>(null);
  const refreshStarted = useRef(false);

  const refresh = useMutation({
    mutationFn: (force: boolean) => api.refreshIntraday({ force }),
    onSuccess: () => {
      setRefreshError("");
      void queryClient.invalidateQueries({ queryKey: ["intraday"] });
    },
    onError: () =>
      setRefreshError("盤中行情抓取失敗，顯示的是上次抓到的資料，可再按更新。"),
  });
  const refreshMutate = refresh.mutate;

  // Fetch on first open, then about once a minute while the market is
  // live (the server caches for 45 s, so this never hammers MIS).
  useEffect(() => {
    if (refreshStarted.current) return;
    refreshStarted.current = true;
    refreshMutate(false);
  }, [refreshMutate]);
  const isLive = intraday.data?.isLive ?? false;
  useEffect(() => {
    if (!isLive) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refreshMutate(false);
    }, 60_000);
    return () => clearInterval(timer);
  }, [isLive, refreshMutate]);

  const data = intraday.data;
  const seriesByKey = useMemo(() => {
    const m = new Map<string, (number | null)[]>();
    for (const s of data?.snapshots.series ?? []) {
      m.set(`${s.kind}:${s.id}`, s.share);
    }
    return m;
  }, [data]);
  const shareDeltaOf = (key: string): number | null => {
    const series = (seriesByKey.get(key) ?? []).filter(
      (v): v is number => v !== null,
    );
    if (series.length < 2) return null;
    return (series.at(-1) ?? 0) - (series[0] ?? 0);
  };

  const themeSectors = useMemo<IntradaySector[]>(() => {
    if (!data) return [];
    const list = data.themes.map((t) => ({
      key: `theme:${t.id}`,
      kind: "theme" as const,
      id: t.id,
      name: t.name,
      sub: t.sub,
      companyCount: t.companyCount,
      amount: t.amount,
      share: t.share,
      wtdChange: t.wtdChange,
      up: t.up,
      down: t.down,
      flat: t.flat,
      starred: props.starredThemes.has(t.id),
      origin: t.origin,
      topMembers: t.topMembers,
      members: t.members,
      shareDelta: shareDeltaOf(`theme:${t.id}`),
      shareSeries: seriesByKey.get(`theme:${t.id}`) ?? [],
    }));
    return props.starredOnly ? list.filter((s) => s.starred) : list;
    // shareDeltaOf reads seriesByKey, already a dependency via data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, props.starredOnly, props.starredThemes, seriesByKey]);
  const industrySectors = useMemo<IntradaySector[]>(() => {
    if (!data) return [];
    const list = data.industries.map((i) => ({
      key: `industry:${i.id}`,
      kind: "industry" as const,
      id: i.id,
      name: i.name,
      sub: i.sub,
      companyCount: i.companyCount,
      amount: i.amount,
      share: i.share,
      wtdChange: i.wtdChange,
      up: i.up,
      down: i.down,
      flat: i.flat,
      starred: props.starredIndustries.has(i.id),
      topMembers: i.topMembers,
      shareDelta: shareDeltaOf(`industry:${i.id}`),
      shareSeries: seriesByKey.get(`industry:${i.id}`) ?? [],
    }));
    return props.starredOnly ? list.filter((s) => s.starred) : list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, props.starredOnly, props.starredIndustries, seriesByKey]);

  const sectors = kind === "industry" ? industrySectors : themeSectors;
  const selected =
    [...themeSectors, ...industrySectors].find((s) => s.key === selectedKey) ??
    [...sectors].sort((a, b) => b.share - a.share)[0] ??
    [...themeSectors].sort((a, b) => b.share - a.share)[0];

  const themeCountByCode = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of data?.themes ?? []) {
      for (const member of t.members) {
        counts.set(member.code, (counts.get(member.code) ?? 0) + 1);
      }
    }
    return counts;
  }, [data]);

  const selectSector = (key: string, scroll = false) => {
    setSelectedKey(key);
    if (scroll) {
      requestAnimationFrame(() =>
        detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    }
  };

  if (intraday.isPending) {
    return <p className="py-16 text-center text-sm text-[var(--dim)]">載入盤中資金流向中…</p>;
  }
  if (intraday.error || !data) {
    return <p className="py-16 text-center text-sm">盤中資金流向載入失敗，請重新整理頁面。</p>;
  }

  const hasData = data.tradeDate !== "" && data.market.amount > 0;
  const stateNote =
    data.marketState === "盤中"
      ? "盤中即時（延遲約 5 秒，每分鐘自動更新）"
      : data.marketState === "已收盤"
        ? "今日已收盤，顯示收盤狀態"
        : data.marketState === "盤前"
          ? "尚未開盤，顯示最近交易日收盤狀態"
          : "非交易時段，顯示最近交易日收盤狀態";

  return (
    <section className="mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="grid grid-cols-2 gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1"
          aria-label="盤中資金流向分類"
        >
          {(
            [
              ["theme", "各題材"],
              ["industry", "官方產業別"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                setKind(k);
                setSelectedKey(null);
              }}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold ${
                kind === k ? "bg-[var(--text)] text-[var(--bg)]" : "text-[var(--dim)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => refresh.mutate(true)}
          disabled={refresh.isPending}
          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {refresh.isPending ? "抓取盤中行情中…" : "更新盤中行情"}
        </button>
        <span className="ml-auto text-xs text-[var(--dim)]">
          {hasData ? (
            <>
              <span
                className="mr-1.5 inline-block rounded-full border px-2 py-0.5 font-bold"
                style={{
                  color: data.isLive ? "var(--c-up)" : "var(--dim)",
                  borderColor: data.isLive ? "var(--c-up)" : "var(--border)",
                }}
              >
                {data.marketState}
              </span>
              行情 <span className="mono">{data.tradeDate} {data.quoteTime.slice(0, 5)}</span>
            </>
          ) : (
            "尚無盤中行情"
          )}
        </span>
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        {stateNote}
        {data.fetchedAt && <> · 上次抓取 {fmtFetchedAt(data.fetchedAt)}</>}
        {refresh.isPending && " · 抓取中…"}
      </p>
      {refreshError && <p className="mt-1 text-xs text-red-600">{refreshError}</p>}

      {!hasData && (
        <div className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="text-base font-medium">還沒有盤中行情資料</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            從證交所 MIS 抓取全部上市櫃公司盤中行情（延遲約 5 秒），約需十秒。
          </p>
          <button
            type="button"
            onClick={() => refresh.mutate(true)}
            disabled={refresh.isPending}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
          >
            {refresh.isPending ? "抓取中…" : "抓取盤中行情"}
          </button>
        </div>
      )}

      {hasData && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
            {[
              {
                label: "全市場估算成交金額",
                value: `${fmtYiAbs(data.market.amount)}`,
              },
              {
                label: "成交值加權漲跌幅",
                value: fmtSignedPct(data.market.wtdChange),
                color: flowColor(data.market.wtdChange),
              },
              {
                label: "漲/跌/平家數",
                value: `${data.market.up}/${data.market.down}/${data.market.flat}`,
              },
              {
                label: "涵蓋公司",
                value: `${data.market.companyCount.toLocaleString()} 家`,
              },
            ].map((s) => (
              <div
                key={s.label}
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2.5"
              >
                <div
                  className="mono whitespace-nowrap text-base font-bold"
                  style={s.color ? { color: s.color } : undefined}
                >
                  {s.value}
                </div>
                <div className="text-xs text-[var(--dim)]">{s.label}</div>
              </div>
            ))}
          </div>

          {sectors.length > 0 ? (
            <>
              <h2 className="mt-6 text-lg font-bold">
                盤中資金集中泡泡圖（{kind === "theme" ? "各題材" : "官方產業別"}）
              </h2>
              <IntradayBubbleChart
                sectors={sectors}
                selectedKey={selected?.key ?? null}
                onSelect={(key) => selectSector(key)}
              />
              <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                橫軸＝成交金額佔全市場比重（右＝資金越集中），縱軸＝成交值加權漲跌幅（上＝上漲、紅；下＝下跌、綠），泡泡大小＝估算成交金額。右上＝集中上漲、右下＝爆量下跌，點泡泡看明細。
              </p>
            </>
          ) : (
            <p className="mt-8 text-center text-sm text-[var(--dim)]">
              「{kind === "theme" ? "新題材" : "官方產業別"}」目前沒有可顯示的板塊
              {props.starredOnly ? "（星號篩選中）" : ""}。可切換上方分類
              {props.starredOnly ? "、取消「只看星號」" : ""}。
            </p>
          )}

          <IntradayThemeClassification
            sectors={themeSectors}
            totalThemes={data.themes.length}
            starredOnly={props.starredOnly}
            themeCountByCode={themeCountByCode}
            selectedKey={selected?.key ?? null}
            snapshotCount={data.snapshots.times.length}
            onSelect={(key) => {
              setKind("theme");
              selectSector(key, true);
            }}
          />

          {sectors.length > 0 && (
            <IntradayRankings
              sectors={sectors}
              selectedKey={selected?.key ?? null}
              onSelect={(key) => selectSector(key, true)}
            />
          )}

          {selected && (
            <div ref={detailRef} className="scroll-mt-4">
              <IntradaySectorDetail
                key={selected.key}
                sector={selected}
                snapshotTimes={data.snapshots.times}
                snapshotDate={data.snapshots.date}
                onOpenCompany={props.onOpenCompany}
                onOpenIndustry={props.onOpenIndustry}
                onOpenTheme={props.onOpenTheme}
                onToggleStar={() =>
                  selected.kind === "industry"
                    ? props.onToggleIndustryStar(selected.id)
                    : props.onToggleThemeStar(selected.id)
                }
              />
            </div>
          )}
        </>
      )}

      <p className="mt-6 text-xs leading-relaxed text-[var(--dim)]">
        盤中版是成交熱度代理指標，不是法人買賣超：三大法人買賣超盤中不公布，要看法人方向請切換「盤後法人流向」。爆量下跌的題材比重也會變高，務必配合加權漲跌幅一起看。金額為估算（最新價
        × 累積成交量），來源為證交所 MIS 盤中行情（延遲約 5 秒），只含上市櫃公司（不含
        ETF）。非投資建議。
      </p>
    </section>
  );
}

function IntradayBubbleChart(props: {
  sectors: IntradaySector[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const W = 400;
  const H = 440;
  const m = { l: 36, r: 12, t: 30, b: 40 };
  const plotW = W - m.l - m.r;
  const plotH = H - m.t - m.b;
  const cy = m.t + plotH / 2;
  const maxShare = Math.max(1, ...props.sectors.map((s) => s.share));
  const maxChange = Math.max(1, ...props.sectors.map((s) => Math.abs(s.wtdChange)));
  const maxAmount = Math.max(1, ...props.sectors.map((s) => s.amount));
  const tx = (share: number) =>
    m.l + Math.sqrt(Math.max(0, share) / maxShare) * (plotW - 40);
  const ty = (v: number) =>
    cy - Math.sign(v) * Math.sqrt(Math.abs(v) / maxChange) * (plotH / 2 - 30);
  const xTicks: number[] = [];
  for (const t of [0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30, 40]) {
    if (t >= maxShare * 0.98) continue;
    const x = tx(t);
    const last = xTicks.at(-1);
    if (x - m.l < 30) continue;
    if (last !== undefined && x - tx(last) < 34) continue;
    xTicks.push(t);
  }
  const yTicks = [1, 2, 3, 5].filter((t) => t < maxChange * 0.95);
  const sorted = [...props.sectors].sort((a, b) => b.amount - a.amount);

  return (
    <div className="mx-auto mt-4 max-w-2xl rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full"
        role="img"
        aria-label="盤中資金集中泡泡圖"
      >
        <rect x={m.l} y={m.t} width={plotW} height={plotH / 2} fill="var(--c-up)" opacity={0.05} />
        <rect x={m.l} y={cy} width={plotW} height={plotH / 2} fill="var(--c-down)" opacity={0.05} />
        {xTicks.map((t) => (
          <g key={t}>
            <line x1={tx(t)} y1={m.t} x2={tx(t)} y2={m.t + plotH} stroke="var(--border)" strokeDasharray="3 4" />
            <text x={tx(t)} y={m.t + plotH + 14} fontSize={9} fill="var(--dim)" textAnchor="middle">
              {t}%
            </text>
          </g>
        ))}
        {yTicks.map((t) => (
          <g key={t} fontSize={9} fill="var(--dim)">
            <line x1={m.l} y1={ty(t)} x2={m.l + plotW} y2={ty(t)} stroke="var(--border)" strokeDasharray="3 4" />
            <line x1={m.l} y1={ty(-t)} x2={m.l + plotW} y2={ty(-t)} stroke="var(--border)" strokeDasharray="3 4" />
            <text x={m.l - 4} y={ty(t) + 3} textAnchor="end">+{t}%</text>
            <text x={m.l - 4} y={ty(-t) + 3} textAnchor="end">−{t}%</text>
          </g>
        ))}
        <line x1={m.l} y1={cy} x2={m.l + plotW} y2={cy} stroke="var(--dim)" strokeWidth={1} />
        <g fontSize={12} fontWeight={700}>
          <text x={m.l + plotW - 4} y={m.t + 14} textAnchor="end" fill="var(--c-up)">集中上漲</text>
          <text x={m.l + plotW - 4} y={m.t + plotH - 6} textAnchor="end" fill="var(--c-down)">爆量下跌</text>
          <text x={m.l + 4} y={m.t + 14} fill="var(--dim)">分散上漲</text>
          <text x={m.l + 4} y={m.t + plotH - 6} fill="var(--dim)">冷清下跌</text>
        </g>
        <g fontSize={10} fill="var(--dim)">
          <text x={m.l + plotW} y={H - 4} textAnchor="end">成交比重 →</text>
          <text x={12} y={cy} textAnchor="middle" transform={`rotate(-90 12 ${cy})`}>
            加權漲跌幅 →
          </text>
        </g>
        {sorted.map((s) => {
          const x = tx(s.share);
          const y = ty(s.wtdChange);
          const r = 5 + 24 * Math.sqrt(s.amount / maxAmount);
          const isSelected = props.selectedKey === s.key;
          const shortName = s.name.replace(/(工業|業)$/, "");
          return (
            <g
              key={s.key}
              onClick={() => props.onSelect(s.key)}
              className="cursor-pointer"
              style={{
                transform: `translate(${x}px, ${y}px)`,
                transition: "transform 650ms ease",
              }}
            >
              <title>
                {s.name}：成交比重 {s.share.toFixed(2)}%，加權漲跌{" "}
                {fmtSignedPct(s.wtdChange)}，估算成交 {fmtYiAbs(s.amount)}
              </title>
              <circle
                cx={0}
                cy={0}
                r={r}
                fill={flowColor(s.wtdChange)}
                opacity={isSelected ? 0.92 : 0.62}
                stroke={isSelected ? "var(--text)" : "var(--surface)"}
                strokeWidth={isSelected ? 2.5 : 1.2}
                style={{ transition: "r 650ms ease, fill 650ms ease" }}
              />
              {(r >= 12 || isSelected) && (
                <text
                  x={0}
                  y={-r - 3}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={isSelected ? 700 : 600}
                  fill="var(--text)"
                >
                  {s.starred ? "★" : ""}
                  {shortName}
                </text>
              )}
              {r >= 17 && (
                <text x={0} y={4} textAnchor="middle" fontSize={10} fontWeight={700} fill="#ffffff">
                  {s.share.toFixed(1)}%
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

type IntradayThemeSort = "category" | "share" | "amount" | "change" | "shareDelta";

function IntradayThemeClassification(props: {
  sectors: IntradaySector[];
  totalThemes: number;
  starredOnly: boolean;
  themeCountByCode: Map<string, number>;
  selectedKey: string | null;
  snapshotCount: number;
  onSelect: (key: string) => void;
}) {
  const [category, setCategory] = useState("全部");
  const [sort, setSort] = useState<IntradayThemeSort>("category");
  const categories = useMemo(() => {
    const present = [...new Set(props.sectors.map((s) => s.sub))];
    const known = THEME_CATEGORIES.filter((c) => present.includes(c));
    const extra = present.filter(
      (c) => !(THEME_CATEGORIES as readonly string[]).includes(c),
    );
    return [...known, ...extra];
  }, [props.sectors]);
  const effectiveCategory = categories.includes(category) ? category : "全部";
  const filtered = props.sectors.filter(
    (s) => effectiveCategory === "全部" || s.sub === effectiveCategory,
  );
  const maxShare = Math.max(0.1, ...props.sectors.map((s) => s.share));
  const sorted = [...filtered].sort((a, b) => {
    switch (sort) {
      case "share":
        return b.share - a.share;
      case "amount":
        return b.amount - a.amount;
      case "change":
        return b.wtdChange - a.wtdChange;
      case "shareDelta":
        return (b.shareDelta ?? -Infinity) - (a.shareDelta ?? -Infinity);
      default:
        return 0;
    }
  });

  // Category totals dedupe stocks shared by several themes in the category.
  const groups = categories
    .map((cat) => {
      const items = filtered.filter((s) => s.sub === cat);
      const seen = new Map<string, { amount: number; changePct: number }>();
      for (const s of items) {
        for (const member of s.members ?? []) {
          if (!seen.has(member.code)) {
            seen.set(member.code, { amount: member.amount, changePct: member.changePct });
          }
        }
      }
      let amount = 0;
      let weighted = 0;
      for (const v of seen.values()) {
        amount += v.amount;
        weighted += v.amount * v.changePct;
      }
      return {
        category: cat,
        items,
        amount,
        wtdChange: amount > 0 ? weighted / amount : 0,
        memberCount: seen.size,
      };
    })
    .filter((g) => g.items.length > 0);

  const themeCard = (s: IntradaySector) => {
    const badge = intradayBadge(s);
    const isSelected = props.selectedKey === s.key;
    const contributors = s.topMembers.slice(0, 3);
    const overlapping = contributors.filter(
      (c) => (props.themeCountByCode.get(c.code) ?? 0) > 1,
    );
    return (
      <button
        key={s.key}
        type="button"
        aria-label={`查看 ${s.name} 盤中資金明細`}
        aria-pressed={isSelected}
        onClick={() => props.onSelect(s.key)}
        className={`w-full rounded-[var(--radius)] border bg-[var(--surface)] p-3.5 text-left ${
          isSelected ? "border-[var(--accent)]" : "border-[var(--border)]"
        }`}
      >
        <span className="flex items-center gap-2">
          <span
            className="inline-block h-3 w-3 shrink-0 rounded-sm"
            style={{ background: categoryColor(s.sub) }}
          />
          <span className="min-w-0 flex-1 truncate text-base font-bold">
            {s.starred ? "★ " : ""}
            {s.name}
          </span>
          {s.origin && s.origin !== "builtin" && (
            <span className="shrink-0 rounded-full border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--dim)]">
              {originLabel(s.origin)}
            </span>
          )}
          <span
            className="shrink-0 rounded-full border px-2 py-0.5 text-xs font-bold"
            style={{ color: badge.color, borderColor: badge.color }}
          >
            {badge.label}
          </span>
        </span>
        <span className="mt-1 block truncate text-xs text-[var(--dim)]">
          {s.sub} · {s.companyCount} 家成分股 · 漲{s.up}/跌{s.down}/平{s.flat}
          {s.shareDelta !== null &&
            ` · 比重較首筆快照 ${s.shareDelta > 0 ? "+" : s.shareDelta < 0 ? "−" : ""}${Math.abs(s.shareDelta).toFixed(2)} 個百分點`}
        </span>
        <span className="mt-2.5 grid grid-cols-3 gap-2">
          <span className="min-w-0">
            <span className="mono block truncate text-base font-bold">
              {s.share.toFixed(2)}%
            </span>
            <span className="block text-xs text-[var(--dim)]">成交比重</span>
          </span>
          <span className="min-w-0">
            <span className="mono block truncate text-base font-bold">
              {fmtYiAbs(s.amount)}
            </span>
            <span className="block text-xs text-[var(--dim)]">估算成交金額</span>
          </span>
          <span className="min-w-0">
            <span
              className="mono block truncate text-base font-bold"
              style={{ color: flowColor(s.wtdChange) }}
            >
              {fmtSignedPct(s.wtdChange)}
            </span>
            <span className="block text-xs text-[var(--dim)]">加權漲跌幅</span>
          </span>
        </span>
        <span className="relative mt-2.5 block h-1.5 rounded-full bg-[var(--surface2)]" aria-hidden="true">
          <span
            className="absolute left-0 top-0 h-full rounded-full"
            style={{
              background: flowColor(s.wtdChange),
              width: `${Math.min(100, (s.share / maxShare) * 100)}%`,
            }}
          />
        </span>
        <span className="mt-2 line-clamp-3 min-h-[62px] text-xs leading-relaxed text-[var(--dim)]">
          {s.companyCount === 0
            ? "尚無成分股，到題材詳情加入公司後開始計算。"
            : contributors.length === 0
              ? "成分股尚無成交。"
              : (
                <>
                  主要成交：
                  {contributors.map((c, i) => (
                    <span key={c.code}>
                      {i > 0 ? " · " : ""}
                      {c.name}{" "}
                      <span className="mono font-semibold">{fmtYiAbs(c.amount)}</span>{" "}
                      <span
                        className="mono font-semibold"
                        style={{ color: flowColor(c.changePct) }}
                      >
                        {fmtSignedPct(c.changePct, 1)}
                      </span>
                    </span>
                  ))}
                  {overlapping.length > 0 && (
                    <span className="block text-[var(--c-mfg)]">
                      ⚠{" "}
                      {overlapping
                        .slice(0, 2)
                        .map(
                          (c) =>
                            `${c.name}同屬 ${props.themeCountByCode.get(c.code)} 個題材`,
                        )
                        .join("、")}
                      ，各題材比重不可相加
                    </span>
                  )}
                </>
              )}
        </span>
      </button>
    );
  };

  return (
    <section className="mt-6" aria-label="各題材盤中資金分類">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold">
            各題材盤中資金
            {props.totalThemes > 0 && (
              <span className="ml-2 text-sm font-medium text-[var(--dim)]">
                共 {props.totalThemes} 個題材
              </span>
            )}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
            依題材分類分組，與「新題材」分頁同步。點任一題材看成分股成交排行與當日比重走勢。
            {props.snapshotCount < 2 &&
              "當日快照累積中，比重變化與走勢會在盤中逐步完整。"}
          </p>
        </div>
        {props.sectors.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-[var(--dim)]">
            排序
            <select
              aria-label="題材盤中資金排序"
              value={sort}
              onChange={(e) => setSort(e.target.value as IntradayThemeSort)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--text)]"
            >
              <option value="category">依題材分類</option>
              <option value="share">成交比重優先</option>
              <option value="amount">成交金額優先</option>
              <option value="change">加權漲幅優先</option>
              <option value="shareDelta">比重升幅優先</option>
            </select>
          </label>
        )}
      </div>

      {props.totalThemes === 0 ? (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="text-base font-medium">還沒有題材分類</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            到「新題材」分頁搜尋新聞題材或新增題材，新增後會自動出現在這裡。
          </p>
        </div>
      ) : props.sectors.length === 0 ? (
        <p className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
          星號篩選下沒有題材。取消「只看星號」即可看到全部 {props.totalThemes}{" "}
          個題材的盤中資金，或先在題材加上星號。
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2" aria-label="依題材分類篩選盤中資金">
            {["全部", ...categories].map((cat) => {
              const count =
                cat === "全部"
                  ? props.sectors.length
                  : props.sectors.filter((s) => s.sub === cat).length;
              const active = effectiveCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(cat)}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
                    active
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "border border-[var(--border)] bg-[var(--surface)]"
                  }`}
                >
                  {cat === "全部" ? "全部題材" : cat}
                  <span className="mono ml-1 inline-block min-w-[2ch] text-center text-xs opacity-70">{count}</span>
                </button>
              );
            })}
          </div>
          {filtered.length === 0 ? (
            <p className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
              此篩選下沒有題材，換個題材分類看看。
            </p>
          ) : sort === "category" ? (
            groups.map((group) => (
              <div key={group.category} className="mt-5">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h3 className="flex items-center gap-2 text-base font-bold">
                    <span
                      className="inline-block h-3.5 w-3.5 rounded-sm"
                      style={{ background: categoryColor(group.category) }}
                    />
                    {group.category}
                  </h3>
                  <span className="text-xs text-[var(--dim)]">
                    {group.items.length} 個題材 · 成分股去重 {group.memberCount} 家
                  </span>
                  <span className="w-full whitespace-nowrap text-xs text-[var(--dim)] sm:ml-auto sm:w-auto">
                    分類合計成交{" "}
                    <span className="mono text-sm font-bold">{fmtYiAbs(group.amount)}</span>{" "}
                    · 加權{" "}
                    <span
                      className="mono font-semibold"
                      style={{ color: flowColor(group.wtdChange) }}
                    >
                      {fmtSignedPct(group.wtdChange)}
                    </span>
                  </span>
                </div>
                <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {group.items.map(themeCard)}
                </div>
              </div>
            ))
          ) : (
            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {sorted.map(themeCard)}
            </div>
          )}
          <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
            徽章依比重變化與加權漲跌判定：資金集中流入＝比重升且上漲、爆量下跌＝比重升但下跌、量縮上漲＝比重降但上漲、資金退潮＝比重降且下跌。題材之間成分股會重疊，各題材比重不可直接相加；分類合計已將重複成分股去重。
          </p>
        </>
      )}
    </section>
  );
}

function IntradayRankings(props: {
  sectors: IntradaySector[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const byShare = [...props.sectors].sort((a, b) => b.share - a.share);
  const byChange = [...props.sectors].sort((a, b) => b.wtdChange - a.wtdChange);
  const hasDelta = props.sectors.some((s) => s.shareDelta !== null);
  const byDelta = [...props.sectors].sort(
    (a, b) => (b.shareDelta ?? -Infinity) - (a.shareDelta ?? -Infinity),
  );
  const groups: {
    title: string;
    items: IntradaySector[];
    value: (s: IntradaySector) => string;
    color: (s: IntradaySector) => string;
  }[] = [
    {
      title: "成交比重最高",
      items: byShare.slice(0, 5),
      value: (s) => `${s.share.toFixed(2)}%`,
      color: () => "var(--text)",
    },
    {
      title: "加權漲幅最高",
      items: byChange.slice(0, 5),
      value: (s) => fmtSignedPct(s.wtdChange),
      color: (s) => flowColor(s.wtdChange),
    },
    {
      title: "加權跌幅最大",
      items: byChange.slice(-5).reverse(),
      value: (s) => fmtSignedPct(s.wtdChange),
      color: (s) => flowColor(s.wtdChange),
    },
    hasDelta
      ? {
          title: "比重升幅最大（較首筆快照）",
          items: byDelta.slice(0, 5),
          value: (s) =>
            s.shareDelta === null
              ? "—"
              : `${s.shareDelta > 0 ? "+" : s.shareDelta < 0 ? "−" : ""}${Math.abs(s.shareDelta).toFixed(2)}pp`,
          color: (s) => flowColor(s.shareDelta ?? 0),
        }
      : {
          title: "估算成交金額最大",
          items: byShare.slice(0, 5),
          value: (s) => fmtYiAbs(s.amount),
          color: () => "var(--text)",
        },
  ];
  return (
    <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
      {groups.map((group) => (
        <div
          key={group.title}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3"
        >
          <h3 className="text-sm font-bold">{group.title}</h3>
          <ul className="mt-1 divide-y divide-[var(--border)]">
            {group.items.map((s) => (
              <li key={s.key}>
                <button
                  type="button"
                  aria-label={`查看 ${s.name} 盤中資金明細`}
                  aria-pressed={props.selectedKey === s.key}
                  onClick={() => props.onSelect(s.key)}
                  className="flex w-full items-center gap-2 py-2 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {s.starred ? "★ " : ""}
                      {s.name}
                    </span>
                    <span className="block truncate text-xs text-[var(--dim)]">
                      比重 {s.share.toFixed(2)}% · {fmtYiAbs(s.amount)} · 漲{s.up}/跌{s.down}/平{s.flat}
                    </span>
                  </span>
                  <span
                    className="mono shrink-0 text-sm font-bold"
                    style={{ color: group.color(s) }}
                  >
                    {group.value(s)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function IntradaySectorDetail(props: {
  sector: IntradaySector;
  snapshotTimes: string[];
  snapshotDate: string;
  onOpenCompany: (code: string) => void;
  onOpenIndustry: (code: string, companyCode?: string) => void;
  onOpenTheme: (id: string) => void;
  onToggleStar: () => void;
}) {
  const { sector } = props;
  const [showAll, setShowAll] = useState(false);
  const detail = useQuery({
    queryKey: ["intraday-detail", sector.kind, sector.id],
    queryFn: () => api.getIntradayDetail({ kind: sector.kind, id: sector.id }),
  });
  const members = detail.data?.companies ?? [];
  const shownMembers = showAll ? members : members.slice(0, 25);
  const badge = intradayBadge(sector);

  // 當日成交比重走勢 from stored snapshots (fixed 09:00–13:30 x-domain so
  // the line grows into a stable frame as snapshots accumulate).
  const points = props.snapshotTimes
    .map((time, i) => ({ time, share: sector.shareSeries[i] ?? null }))
    .filter((p): p is { time: string; share: number } => p.share !== null);
  const W = 400;
  const H = 150;
  const pad = { l: 8, r: 8, t: 14, b: 20 };
  const toMinutes = (hhmm: string) => {
    const [h = 9, mi = 0] = hhmm.split(":").map(Number);
    return h * 60 + mi;
  };
  const px = (time: string) =>
    pad.l +
    ((Math.min(Math.max(toMinutes(time), 540), 810) - 540) / 270) *
      (W - pad.l - pad.r);
  const shares = points.map((p) => p.share);
  const minShare = shares.length ? Math.min(...shares) : 0;
  const maxShare = shares.length ? Math.max(...shares) : 1;
  const span = Math.max(0.1, maxShare - minShare);
  const py = (v: number) =>
    pad.t + (1 - (v - (minShare - span * 0.15)) / (span * 1.3)) * (H - pad.t - pad.b);

  const stats: { label: string; value: string; color?: string }[] = [
    { label: "成交比重", value: `${sector.share.toFixed(2)}%` },
    { label: "估算成交金額", value: fmtYiAbs(sector.amount) },
    {
      label: "加權漲跌幅",
      value: fmtSignedPct(sector.wtdChange),
      color: flowColor(sector.wtdChange),
    },
    {
      label: "比重變化（較首筆）",
      value:
        sector.shareDelta === null
          ? "快照累積中"
          : `${sector.shareDelta > 0 ? "+" : sector.shareDelta < 0 ? "−" : ""}${Math.abs(sector.shareDelta).toFixed(2)}pp`,
      color: sector.shareDelta === null ? undefined : flowColor(sector.shareDelta),
    },
    { label: "漲/跌/平家數", value: `${sector.up}/${sector.down}/${sector.flat}` },
    { label: "成分股", value: `${sector.companyCount} 家` },
  ];

  return (
    <section className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex flex-wrap items-center gap-2 text-xl font-bold">
            {sector.name}
            <span
              className="rounded-full border px-2 py-0.5 text-xs font-bold"
              style={{ color: badge.color, borderColor: badge.color }}
            >
              {badge.label}
            </span>
          </h3>
          <p className="mt-0.5 text-sm text-[var(--dim)]">
            {sector.kind === "industry" ? "官方產業別" : "題材"} · {sector.sub} ·{" "}
            {sector.companyCount} 家
            {sector.origin && sector.origin !== "builtin"
              ? ` · ${originLabel(sector.origin)}`
              : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            aria-pressed={sector.starred}
            onClick={props.onToggleStar}
            className={`rounded-full px-4 py-1.5 text-sm font-medium ${
              sector.starred
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "border border-[var(--border)] bg-[var(--surface2)]"
            }`}
          >
            {sector.starred ? "★ 觀察中" : "☆ 加入觀察"}
          </button>
          <button
            type="button"
            onClick={() =>
              sector.kind === "industry"
                ? props.onOpenIndustry(sector.id)
                : props.onOpenTheme(sector.id)
            }
            className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-4 py-1.5 text-sm font-medium"
          >
            {sector.kind === "industry" ? "產業詳情與筆記" : "題材詳情與筆記"}
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {stats.map((s) => (
          <div key={s.label} className="rounded-[var(--radius)] bg-[var(--surface2)] px-2 py-2.5">
            <div
              className="mono whitespace-nowrap text-sm font-bold sm:text-base"
              style={s.color ? { color: s.color } : undefined}
            >
              {s.value}
            </div>
            <div className="text-xs text-[var(--dim)]">{s.label}</div>
          </div>
        ))}
      </div>

      <h4 className="mt-5 text-sm font-semibold">
        當日成交比重走勢{props.snapshotDate ? `（${props.snapshotDate}）` : ""}
      </h4>
      {points.length >= 2 ? (
        <svg viewBox={`0 0 ${W} ${H}`} className="mt-1 block w-full" role="img" aria-label={`${sector.name} 當日成交比重走勢`}>
          <polyline
            points={points.map((p) => `${px(p.time)},${py(p.share)}`).join(" ")}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2}
          />
          {points.map((p) => (
            <circle key={p.time} cx={px(p.time)} cy={py(p.share)} r={2.5} fill="var(--accent)">
              <title>
                {p.time}：比重 {p.share.toFixed(2)}%
              </title>
            </circle>
          ))}
          <text x={pad.l} y={H - 4} fontSize={9} fill="var(--dim)">09:00</text>
          <text x={W - pad.r} y={H - 4} fontSize={9} fill="var(--dim)" textAnchor="end">
            13:30 · 目前 {sector.share.toFixed(2)}%
          </text>
        </svg>
      ) : (
        <p className="mt-1 text-sm text-[var(--dim)]">
          快照累積中：盤中每分鐘存一筆比重（頁面開著時自動更新，另有每 5
          分鐘排程），累積兩筆以上就會畫出走勢。
        </p>
      )}

      <h4 className="mt-5 text-sm font-semibold">
        {sector.kind === "theme"
          ? "成分股成交排行（依估算成交金額排序）"
          : "個股成交排行（依估算成交金額排序）"}
      </h4>
      {detail.isPending && <p className="mt-2 text-sm text-[var(--dim)]">載入個股明細中…</p>}
      {detail.error && <p className="mt-2 text-sm">個股明細載入失敗，請再點一次板塊。</p>}
      <ul className="mt-1 divide-y divide-[var(--border)]">
        {shownMembers.map((c) => (
          <li key={c.code} className="flex items-center gap-2 py-2">
            <span className="mono w-12 shrink-0 text-sm text-[var(--dim)]">{c.code}</span>
            <span className="min-w-0 flex-1">
              <button
                type="button"
                aria-label={`查看 ${c.name} 基本財報`}
                onClick={() => props.onOpenCompany(c.code)}
                className="block max-w-full truncate text-left font-medium text-[var(--accent)]"
              >
                {c.name}
              </button>
              <span className="block truncate text-xs text-[var(--dim)]">
                {c.market}
                {c.price > 0 && (
                  <>
                    {" "}· 最新價 <span className="mono">{c.price.toFixed(2)}</span>{" "}
                    <span style={{ color: flowColor(c.changePct) }}>
                      {fmtSignedPct(c.changePct)}
                    </span>
                  </>
                )}
                {c.volumeLots > 0 && (
                  <> · 累積量 <span className="mono">{c.volumeLots.toLocaleString()}</span> 張</>
                )}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="mono block text-sm font-bold">{fmtYiAbs(c.amount)}</span>
              <span className="block text-xs text-[var(--dim)]">
                佔板塊 {c.shareOfSector.toFixed(1)}%
              </span>
            </span>
          </li>
        ))}
      </ul>
      {members.length > 25 && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
          className="mt-3 rounded-full border border-[var(--border)] px-4 py-1.5 text-sm font-medium"
        >
          {showAll ? "收起" : `顯示全部 ${members.length} 家`}
        </button>
      )}
    </section>
  );
}

type ThemeFlowSort =
  | "category"
  | "net5desc"
  | "net5asc"
  | "absNet5"
  | "dayNet"
  | "momentum"
  | "tradeShare";

// 各題材資金流向： every theme (built-in, news-discovered, user-added)
// grouped by its 題材分類， each with 近5日/當日法人淨買賣超、力道變化、
// quadrant, 成交比重 and its top contributing stocks. Tapping a theme
// opens its 成分股明細 below.
function ThemeFlowClassification(props: {
  themeCountByCode: Map<string, number>;
  metrics: SectorMetrics[];
  totalThemes: number;
  starredOnly: boolean;
  asOfIdx: number;
  asOfDate: string;
  dayCount: number;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  playing: boolean;
  maxAbsNet5: number;
}) {
  const [category, setCategory] = useState("全部");
  const [quadrant, setQuadrant] = useState<"全部" | Quadrant>("全部");
  const [sort, setSort] = useState<ThemeFlowSort>("category");

  const categories = useMemo(() => {
    const present = [...new Set(props.metrics.map((m) => m.sector.sub))];
    const known = THEME_CATEGORIES.filter((c) => present.includes(c));
    const extra = present.filter(
      (c) => !(THEME_CATEGORIES as readonly string[]).includes(c),
    );
    return [...known, ...extra];
  }, [props.metrics]);
  const effectiveCategory = categories.includes(category) ? category : "全部";

  const inCategory = props.metrics.filter(
    (m) => effectiveCategory === "全部" || m.sector.sub === effectiveCategory,
  );
  const quadrantCounts = useMemo(() => {
    const counts = new Map<Quadrant, number>();
    for (const m of inCategory) {
      const q = quadrantOf(m);
      counts.set(q, (counts.get(q) ?? 0) + 1);
    }
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.metrics, effectiveCategory]);
  const liveFiltered = inCategory.filter(
    (m) => quadrant === "全部" || quadrantOf(m) === quadrant,
  );
  // Fixed over the replay window (passed in), so card bars don't rescale
  // every frame.
  const maxAbsNet5 = props.maxAbsNet5;

  const liveSorted = [...liveFiltered].sort((a, b) => {
    switch (sort) {
      case "net5desc":
        return b.net5 - a.net5;
      case "net5asc":
        return a.net5 - b.net5;
      case "absNet5":
        return Math.abs(b.net5) - Math.abs(a.net5);
      case "dayNet":
        return b.dayNet - a.dayNet;
      case "momentum":
        return b.momentum - a.momentum;
      case "tradeShare":
        return b.tradeShare - a.tradeShare;
      default:
        return 0;
    }
  });

  // While the bubble replay is playing, freeze this list's membership and
  // order (values and quadrant badges still update live). This section sits
  // ABOVE the bubble chart: with a quadrant filter active, cards entering /
  // leaving each frame changed the section height and shoved the chart up
  // and down the screen — the reported "畫面無法固定". The snapshot is
  // retaken if the user changes filter/sort mid-playback, and released on
  // pause so the filter applies again.
  const filterSig = `${effectiveCategory}|${quadrant}|${sort}`;
  const [frozen, setFrozen] = useState<{ sig: string; keys: string[] } | null>(
    null,
  );
  useEffect(() => {
    if (!props.playing) {
      if (frozen) setFrozen(null);
      return;
    }
    if (frozen?.sig !== filterSig) {
      setFrozen({
        sig: filterSig,
        keys: liveSorted.map((m) => m.sector.key),
      });
    }
    // liveSorted is the snapshot source at play/filter-change time only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.playing, filterSig]);
  const frozenActive = props.playing && frozen?.sig === filterSig;
  const filtered = frozenActive
    ? inCategory.filter((m) => frozen.keys.includes(m.sector.key))
    : liveFiltered;
  const sorted = frozenActive
    ? [...filtered].sort(
        (a, b) =>
          frozen.keys.indexOf(a.sector.key) -
          frozen.keys.indexOf(b.sector.key),
      )
    : liveSorted;

  const memberNet5 = (dailyNet: number[]) =>
    dailyNet
      .slice(Math.max(0, props.asOfIdx - 4), props.asOfIdx + 1)
      .reduce((s, n) => s + n, 0);

  // Category totals dedupe stocks shared by several themes in the category.
  const groups = categories
    .map((cat) => {
      const items = filtered.filter((m) => m.sector.sub === cat);
      const seen = new Map<string, number[]>();
      for (const m of items) {
        for (const member of m.sector.members ?? []) {
          if (!seen.has(member.code)) seen.set(member.code, member.dailyNet);
        }
      }
      let net5 = 0;
      let dayNet = 0;
      for (const dailyNet of seen.values()) {
        net5 += memberNet5(dailyNet);
        dayNet += dailyNet[props.asOfIdx] ?? 0;
      }
      return { category: cat, items, net5, dayNet, memberCount: seen.size };
    })
    .filter((g) => g.items.length > 0);

  const themeCard = (m: SectorMetrics) => {
    const q = quadrantOf(m);
    const isSelected = props.selectedKey === m.sector.key;
    const contributors = (m.sector.members ?? [])
      .map((member) => ({ ...member, net5: memberNet5(member.dailyNet) }))
      .filter((c) => c.net5 !== 0)
      .sort((a, b) => Math.abs(b.net5) - Math.abs(a.net5))
      .slice(0, 3);
    const barPct = Math.min(50, (Math.abs(m.net5) / maxAbsNet5) * 50);
    // Cross-theme overlap: a top contributor that also belongs to other
    // themes means this theme's amount double-counts that stock elsewhere.
    const overlapping = contributors.filter(
      (c) => (props.themeCountByCode.get(c.code) ?? 0) > 1,
    );
    const overlapNote =
      overlapping.length > 0
        ? `⚠ ${overlapping
            .slice(0, 2)
            .map(
              (c) =>
                `${c.name}同屬 ${props.themeCountByCode.get(c.code)} 個題材`,
            )
            .join("、")}，各題材金額不可相加`
        : "";
    // Base effect: momentum = (net5 − prev5)/5. When the prior 5 days were
    // a large opposite flow, the momentum mostly reflects that base
    // rolling off, not fresh buying/selling.
    const prev5 = sumNet(m.sector.daily, props.asOfIdx - 9, props.asOfIdx - 5);
    let baseNote = "";
    if (Math.abs(prev5) >= 1e8 && Math.abs(prev5) >= Math.abs(m.net5)) {
      const memberPrev5 = (dailyNet: number[]) =>
        dailyNet
          .slice(Math.max(0, props.asOfIdx - 9), props.asOfIdx - 4)
          .reduce((sum, n) => sum + n, 0);
      const driver = (m.sector.members ?? [])
        .map((member) => ({ ...member, prev5: memberPrev5(member.dailyNet) }))
        .filter(
          (c) =>
            Math.sign(c.prev5) === Math.sign(prev5) &&
            Math.abs(c.prev5) >= Math.abs(prev5) * 0.5,
        )
        .sort((a, b) => Math.abs(b.prev5) - Math.abs(a.prev5))[0];
      const who = driver
        ? `（主因 ${driver.name} ${fmtYiAbs(driver.prev5)}）`
        : "";
      baseNote =
        prev5 < 0
          ? `基期效應：前5日合計大賣 ${fmtYiAbs(prev5)}${who}，力道被低基期放大`
          : `基期效應：前5日合計大買 ${fmtYiAbs(prev5)}${who}，力道放緩多為高基期`;
    }
    return (
      <button
        key={m.sector.key}
        type="button"
        aria-label={`查看 ${m.sector.name} 題材資金流向明細`}
        aria-pressed={isSelected}
        onClick={() => props.onSelect(m.sector.key)}
        className={`w-full rounded-[var(--radius)] border bg-[var(--surface)] p-3.5 text-left ${
          isSelected ? "border-[var(--accent)]" : "border-[var(--border)]"
        }`}
      >
        <span className="flex items-center gap-2">
          <span
            className="inline-block h-3 w-3 shrink-0 rounded-sm"
            style={{ background: categoryColor(m.sector.sub) }}
          />
          <span className="min-w-0 flex-1 truncate text-base font-bold">
            {m.sector.starred ? "★ " : ""}
            {m.sector.name}
          </span>
          {m.sector.origin && m.sector.origin !== "builtin" && (
            <span className="shrink-0 rounded-full border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--dim)]">
              {originLabel(m.sector.origin)}
            </span>
          )}
          <span
            className="shrink-0 rounded-full border px-2 py-0.5 text-xs font-bold"
            style={{ color: quadrantColor(q), borderColor: quadrantColor(q) }}
          >
            {q}
          </span>
        </span>
        {/* truncate: wrapping lines changed card height per frame and
            moved everything below (including the bubble chart). */}
        <span className="mt-1 block truncate text-xs text-[var(--dim)]">
          {m.sector.sub} · {m.sector.companyCount} 家成分股 · 成交比重{" "}
          {m.tradeShare.toFixed(1)}% · 漲{m.breadth?.up ?? 0}/跌
          {m.breadth?.down ?? 0}/平{m.breadth?.flat ?? 0}
        </span>
        <span className="mt-2.5 grid grid-cols-3 gap-2">
          {(
            [
              ["近5日淨買賣超", m.net5, fmtYi(m.net5)],
              ["當日淨買賣超", m.dayNet, fmtYi(m.dayNet)],
              ["力道變化（日均）", m.momentum, `${fmtYi(m.momentum)}/日`],
            ] as const
          ).map(([label, value, text]) => (
            <span key={label} className="min-w-0">
              <span
                className="mono block truncate text-base font-bold"
                style={{ color: flowColor(value) }}
              >
                {text}
              </span>
              <span className="block text-xs text-[var(--dim)]">{label}</span>
            </span>
          ))}
        </span>
        <span className="relative mt-2.5 block h-1.5 rounded-full bg-[var(--surface2)]" aria-hidden="true">
          <span className="absolute left-1/2 top-[-2px] h-[10px] w-px bg-[var(--border)]" />
          <span
            className="absolute top-0 h-full rounded-full"
            style={{
              background: flowColor(m.net5),
              width: `${barPct}%`,
              ...(m.net5 >= 0 ? { left: "50%" } : { right: "50%" }),
            }}
          />
        </span>
        {/* Fixed three-line height (contributors + overlap/base-effect
            warnings): card height never changes between replay frames. */}
        <span className="mt-2 line-clamp-3 min-h-[62px] text-xs leading-relaxed text-[var(--dim)]">
          {m.sector.companyCount === 0
            ? "尚無成分股，到題材詳情加入公司後開始計算。"
            : contributors.length === 0
              ? "成分股近5日無法人買賣超。"
              : (
                <>
                  主要貢獻（近5日）：
                  {contributors.map((c, i) => (
                    <span key={c.code}>
                      {i > 0 ? " · " : ""}
                      {c.name}{" "}
                      <span
                        className="mono font-semibold"
                        style={{ color: flowColor(c.net5) }}
                      >
                        {fmtYi(c.net5)}
                      </span>
                    </span>
                  ))}
                  {overlapNote && (
                    <span className="block text-[var(--c-mfg)]">{overlapNote}</span>
                  )}
                  {baseNote && (
                    <span className="block text-[var(--c-mfg)]">{baseNote}</span>
                  )}
                </>
              )}
        </span>
      </button>
    );
  };

  return (
    <section className="mt-6" aria-label="各題材資金流向分類">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold">
            各題材資金流向
            {props.totalThemes > 0 && (
              <span className="ml-2 text-sm font-medium text-[var(--dim)]">
                共 {props.totalThemes} 個題材
              </span>
            )}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
            依題材分類分組，與「新題材」分頁同步（含新聞發現與自訂題材，新增後自動出現）。
            截至 <span className="mono">{props.asOfDate}</span>
            ，點任一題材看成分股貢獻排行與資金走勢。
            {props.dayCount < 10 &&
              `目前僅 ${props.dayCount} 個交易日，力道變化與象限需滿 10 日才完整，先供參考。`}
          </p>
        </div>
        {props.metrics.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-[var(--dim)]">
            排序
            <select
              aria-label="題材資金流向排序"
              value={sort}
              onChange={(e) => setSort(e.target.value as ThemeFlowSort)}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-medium text-[var(--text)]"
            >
              <option value="category">依題材分類</option>
              <option value="net5desc">近5日買超優先</option>
              <option value="net5asc">近5日賣超優先</option>
              <option value="absNet5">近5日規模（絕對值）</option>
              <option value="dayNet">當日買超優先</option>
              <option value="momentum">力道變化優先</option>
              <option value="tradeShare">成交比重優先</option>
            </select>
          </label>
        )}
      </div>

      {props.totalThemes === 0 ? (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="text-base font-medium">還沒有題材分類</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            到「新題材」分頁搜尋新聞題材或新增題材，新增後會自動出現在這裡，並依成分股計算各題材的法人資金流向。
          </p>
        </div>
      ) : props.metrics.length === 0 ? (
        <p className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
          星號篩選下沒有題材。取消「只看星號」即可看到全部 {props.totalThemes}{" "}
          個題材的資金流向，或先在題材加上星號。
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2" aria-label="依題材分類篩選">
            {["全部", ...categories].map((cat) => {
              const count =
                cat === "全部"
                  ? props.metrics.length
                  : props.metrics.filter((m) => m.sector.sub === cat).length;
              const active = effectiveCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(cat)}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
                    active
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "border border-[var(--border)] bg-[var(--surface)]"
                  }`}
                >
                  {cat === "全部" ? "全部題材" : cat}
                  <span className="mono ml-1 inline-block min-w-[2ch] text-center text-xs opacity-70">{count}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap gap-2" aria-label="依象限篩選">
            {(["全部", "漲潮", "輪動", "觀望", "退潮"] as const).map((q) => {
              const active = quadrant === q;
              return (
                <button
                  key={q}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setQuadrant(q)}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${
                    active
                      ? "bg-[var(--text)] text-[var(--bg)]"
                      : "border border-[var(--border)] bg-[var(--surface)]"
                  }`}
                  style={
                    !active && q !== "全部"
                      ? { color: quadrantColor(q) }
                      : undefined
                  }
                >
                  {q === "全部" ? "全部象限" : q}
                  <span className="mono ml-1 inline-block min-w-[2ch] text-center opacity-70">
                    {q === "全部"
                      ? inCategory.length
                      : (quadrantCounts.get(q) ?? 0)}
                  </span>
                </button>
              );
            })}
          </div>

          {filtered.length === 0 ? (
            <p className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
              此篩選下沒有題材，換個題材分類或象限看看。
            </p>
          ) : sort === "category" ? (
            groups.map((group) => (
              <div key={group.category} className="mt-5">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h3 className="flex items-center gap-2 text-base font-bold">
                    <span
                      className="inline-block h-3.5 w-3.5 rounded-sm"
                      style={{ background: categoryColor(group.category) }}
                    />
                    {group.category}
                  </h3>
                  <span className="text-xs text-[var(--dim)]">
                    {group.items.length} 個題材 · 成分股去重 {group.memberCount} 家
                  </span>
                  {/* Own line on phones, right-aligned on wider screens:
                      value-length changes used to wrap this span on some
                      frames only, changing the section height mid-play. */}
                  <span className="w-full whitespace-nowrap text-xs text-[var(--dim)] sm:ml-auto sm:w-auto">
                    分類合計近5日{" "}
                    <span
                      className="mono text-sm font-bold"
                      style={{ color: flowColor(group.net5) }}
                    >
                      {fmtYi(group.net5)}
                    </span>{" "}
                    · 當日{" "}
                    <span
                      className="mono font-semibold"
                      style={{ color: flowColor(group.dayNet) }}
                    >
                      {fmtYi(group.dayNet)}
                    </span>
                  </span>
                </div>
                <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {group.items.map(themeCard)}
                </div>
              </div>
            ))
          ) : (
            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {sorted.map(themeCard)}
            </div>
          )}

          <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
            象限依近5日淨買賣超與力道變化判定：漲潮＝買超且加速、輪動＝買超但放緩、觀望＝賣超但力道回升、退潮＝賣超且加速。
            題材之間成分股會重疊（例如光通訊與矽光子），各題材金額不可直接相加；分類合計已將重複成分股去重。
          </p>
        </>
      )}
    </section>
  );
}

function FlowBubbleChart(props: {
  metrics: SectorMetrics[];
  // Axis maxima over the whole replay window (see FlowSection), so the
  // coordinate system, ticks and bubble radii stay fixed while playing.
  scale: { maxX: number; maxY: number; maxG: number };
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const W = 400;
  const H = 440;
  const m = { l: 36, r: 12, t: 30, b: 40 };
  const plotW = W - m.l - m.r;
  const plotH = H - m.t - m.b;
  const cx = m.l + plotW / 2;
  const cy = m.t + plotH / 2;
  const { maxX, maxY, maxG } = props.scale;
  const tx = (v: number) =>
    cx + Math.sign(v) * Math.sqrt(Math.abs(v) / maxX) * (plotW / 2 - 34);
  const ty = (v: number) =>
    cy - Math.sign(v) * Math.sqrt(Math.abs(v) / maxY) * (plotH / 2 - 30);
  // Keep only ticks whose labels won't collide near the center under the
  // sqrt scale (10/30/100億 otherwise pile up on top of each other).
  const ticks: number[] = [];
  for (const t of [10, 30, 100, 300, 1000, 3000]) {
    if (t * 1e8 >= maxX * 0.98) continue;
    const x = tx(t * 1e8);
    const last = ticks.at(-1);
    if (x - cx < 38) continue;
    if (last !== undefined && x - tx(last * 1e8) < 38) continue;
    ticks.push(t);
  }
  const sorted = [...props.metrics].sort((a, b) => b.gross20 - a.gross20);

  return (
    <div className="mx-auto mt-4 max-w-2xl rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full"
        role="img"
        aria-label="板塊資金輪動泡泡圖"
      >
        {/* quadrant tints */}
        <rect x={cx} y={m.t} width={plotW / 2} height={plotH / 2} fill="var(--c-up)" opacity={0.06} />
        <rect x={m.l} y={cy} width={plotW / 2} height={plotH / 2} fill="var(--c-down)" opacity={0.06} />
        {ticks.map((t) => (
          <g key={t} stroke="var(--border)" strokeDasharray="3 4">
            <line x1={tx(t * 1e8)} y1={m.t} x2={tx(t * 1e8)} y2={m.t + plotH} />
            <line x1={tx(-t * 1e8)} y1={m.t} x2={tx(-t * 1e8)} y2={m.t + plotH} />
          </g>
        ))}
        <line x1={cx} y1={m.t} x2={cx} y2={m.t + plotH} stroke="var(--dim)" strokeWidth={1} />
        <line x1={m.l} y1={cy} x2={m.l + plotW} y2={cy} stroke="var(--dim)" strokeWidth={1} />
        {ticks.map((t) => (
          <g key={`label-${t}`} fontSize={9} fill="var(--dim)" textAnchor="middle">
            <text x={tx(t * 1e8)} y={m.t + plotH + 14}>{t}億</text>
            <text x={tx(-t * 1e8)} y={m.t + plotH + 14}>−{t}億</text>
          </g>
        ))}
        <g fontSize={12} fontWeight={700}>
          <text x={m.l + plotW - 4} y={m.t + 14} textAnchor="end" fill="var(--c-up)">漲潮</text>
          <text x={m.l + plotW - 4} y={m.t + plotH - 6} textAnchor="end" fill="var(--dim)">輪動</text>
          <text x={m.l + 4} y={m.t + 14} fill="var(--dim)">觀望</text>
          <text x={m.l + 4} y={m.t + plotH - 6} fill="var(--c-down)">退潮</text>
        </g>
        <g fontSize={10} fill="var(--dim)">
          <text x={m.l + plotW} y={H - 4} textAnchor="end">近5日淨買賣超 →</text>
          <text
            x={12}
            y={cy}
            textAnchor="middle"
            transform={`rotate(-90 12 ${cy})`}
          >
            力道變化 →
          </text>
        </g>
        {sorted.map((item) => {
          const x = tx(item.net5);
          const y = ty(item.momentum);
          const r = 5 + 24 * Math.sqrt(item.gross20 / maxG);
          const isSelected = props.selectedKey === item.sector.key;
          const shortName = item.sector.name.replace(/(工業|業)$/, "");
          return (
            <g
              key={item.sector.key}
              onClick={() => props.onSelect(item.sector.key)}
              className="cursor-pointer"
              // Bubbles glide between replay frames (800 ms apart) instead
              // of teleporting; transform keeps the label attached.
              style={{
                transform: `translate(${x}px, ${y}px)`,
                transition: "transform 650ms ease",
              }}
            >
              <title>
                {item.sector.name}：近5日 {fmtYi(item.net5)}，力道變化{" "}
                {fmtYi(item.momentum)}/日，近20日 {fmtYi(item.net20)}
              </title>
              <circle
                cx={0}
                cy={0}
                r={r}
                fill={flowColor(item.net5)}
                opacity={isSelected ? 0.92 : 0.62}
                stroke={isSelected ? "var(--text)" : "var(--surface)"}
                strokeWidth={isSelected ? 2.5 : 1.2}
                style={{ transition: "r 650ms ease, fill 650ms ease" }}
              />
              {(r >= 12 || isSelected) && (
                <text
                  x={0}
                  y={-r - 3}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={isSelected ? 700 : 600}
                  fill="var(--text)"
                >
                  {item.sector.starred ? "★" : ""}
                  {shortName}
                </text>
              )}
              {r >= 17 && (
                <text
                  x={0}
                  y={4}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={700}
                  fill="#ffffff"
                >
                  {fmtYi(item.net5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function FlowRankings(props: {
  metrics: SectorMetrics[];
  asOfDate: string;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const byDay = [...props.metrics].sort((a, b) => b.dayNet - a.dayNet);
  const by5 = [...props.metrics].sort((a, b) => b.net5 - a.net5);
  const groups: { title: string; items: SectorMetrics[]; value: (x: SectorMetrics) => number }[] = [
    { title: `${props.asOfDate} 買超`, items: byDay.slice(0, 5), value: (x) => x.dayNet },
    { title: `${props.asOfDate} 賣超`, items: byDay.slice(-5).reverse(), value: (x) => x.dayNet },
    { title: "近5日累計買超", items: by5.slice(0, 5), value: (x) => x.net5 },
    { title: "近5日累計賣超", items: by5.slice(-5).reverse(), value: (x) => x.net5 },
  ];
  return (
    <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
      {groups.map((group) => (
        <div
          key={group.title}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3"
        >
          <h3 className="text-sm font-bold">{group.title}</h3>
          <ul className="mt-1 divide-y divide-[var(--border)]">
            {group.items.map((item) => (
              <li key={item.sector.key}>
                <button
                  type="button"
                  aria-label={`查看 ${item.sector.name} 資金流向明細`}
                  aria-pressed={props.selectedKey === item.sector.key}
                  onClick={() => props.onSelect(item.sector.key)}
                  className="flex w-full items-center gap-2 py-2 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {item.sector.starred ? "★ " : ""}
                      {item.sector.name}
                    </span>
                    <span className="block truncate text-xs text-[var(--dim)]">
                      成交比重 {item.tradeShare.toFixed(1)}% · 漲{item.breadth?.up ?? 0}/
                      跌{item.breadth?.down ?? 0}/平{item.breadth?.flat ?? 0}
                    </span>
                  </span>
                  <span
                    className="mono shrink-0 text-sm font-bold"
                    style={{ color: flowColor(group.value(item)) }}
                  >
                    {fmtYi(group.value(item))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function FlowSectorDetail(props: {
  metrics: SectorMetrics;
  dates: string[];
  asOfIdx: number;
  onOpenCompany: (code: string) => void;
  onOpenIndustry: (code: string, companyCode?: string) => void;
  onOpenTheme: (id: string) => void;
  onToggleStar: () => void;
}) {
  const { sector } = props.metrics;
  const [showAll, setShowAll] = useState(false);
  const detail = useQuery({
    queryKey: ["flow-detail", sector.kind, sector.id],
    queryFn: () => api.getFlowDetail({ kind: sector.kind, id: sector.id }),
  });
  const asOf = props.asOfIdx;
  const windowStart = Math.max(0, asOf - 19);
  const windowDaily = sector.daily.slice(windowStart, asOf + 1);
  const sumField = (field: "foreign" | "trust" | "dealer") =>
    sector.daily
      .slice(Math.max(0, asOf - 4), asOf + 1)
      .reduce((s, d) => s + d[field], 0);

  const members = (detail.data?.companies ?? [])
    .map((c) => {
      const upto = c.dailyNet.slice(0, asOf + 1);
      const dayNet = upto.at(-1) ?? 0;
      const net5 = upto.slice(-5).reduce((s, n) => s + n, 0);
      let streak = 0;
      if (dayNet !== 0) {
        const sign = Math.sign(dayNet);
        for (let i = upto.length - 1; i >= 0; i--) {
          if (Math.sign(upto[i] ?? 0) === sign) streak += sign;
          else break;
        }
      }
      return { ...c, dayNet, net5, streakAt: streak };
    })
    .sort((a, b) => Math.abs(b.net5) - Math.abs(a.net5));
  const shownMembers = showAll ? members : members.slice(0, 25);
  const isLatest = asOf === props.dates.length - 1;

  // cumulative line + daily bars. Scale and x-slots are fixed over every
  // replay frame (not just the current window), so the trajectory grows
  // into a stable frame instead of rescaling/stretching each frame.
  const W = 400;
  const H = 150;
  const pad = { l: 8, r: 8, t: 14, b: 20 };
  let cumulative = 0;
  const cumPoints = windowDaily.map((d) => (cumulative += d.net));
  const maxSlots = Math.max(1, Math.min(20, props.dates.length));
  let maxAbs = 1;
  for (let end = 0; end < sector.daily.length; end++) {
    let run = 0;
    for (let i = Math.max(0, end - 19); i <= end; i++) {
      const net = sector.daily[i]?.net ?? 0;
      run += net;
      maxAbs = Math.max(maxAbs, Math.abs(run), Math.abs(net));
    }
  }
  const px = (i: number) =>
    pad.l + (maxSlots <= 1 ? 0 : (i / (maxSlots - 1)) * (W - pad.l - pad.r));
  const py = (v: number) =>
    pad.t + (1 - (v / maxAbs + 1) / 2) * (H - pad.t - pad.b);
  const barW = Math.max(3, (W - pad.l - pad.r) / maxSlots - 3);

  const stats: { label: string; value: string; color?: string }[] = [
    { label: `${props.dates[asOf] ?? ""} 當日`, value: fmtYi(props.metrics.dayNet), color: flowColor(props.metrics.dayNet) },
    { label: "近5日累計", value: fmtYi(props.metrics.net5), color: flowColor(props.metrics.net5) },
    { label: "近20日累計", value: fmtYi(props.metrics.net20), color: flowColor(props.metrics.net20) },
    { label: "當日成交比重", value: `${props.metrics.tradeShare.toFixed(1)}%` },
    {
      label: "力道變化（日均）",
      value: `${fmtYi(props.metrics.momentum)}/日`,
      color: flowColor(props.metrics.momentum),
    },
    {
      label: "漲/跌/平家數",
      value: `${props.metrics.breadth?.up ?? 0}/${props.metrics.breadth?.down ?? 0}/${props.metrics.breadth?.flat ?? 0}`,
    },
  ];

  return (
    <section className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex flex-wrap items-center gap-2 text-xl font-bold">
            {sector.name}
            <span
              className="rounded-full border px-2 py-0.5 text-xs font-bold"
              style={{
                color: quadrantColor(quadrantOf(props.metrics)),
                borderColor: quadrantColor(quadrantOf(props.metrics)),
              }}
            >
              {quadrantOf(props.metrics)}
            </span>
          </h3>
          <p className="mt-0.5 text-sm text-[var(--dim)]">
            {sector.kind === "industry" ? "官方產業別" : "題材"} · {sector.sub} ·{" "}
            {sector.companyCount} 家
            {sector.origin && sector.origin !== "builtin"
              ? ` · ${originLabel(sector.origin)}`
              : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            aria-pressed={sector.starred}
            onClick={props.onToggleStar}
            className={`rounded-full px-4 py-1.5 text-sm font-medium ${
              sector.starred
                ? "bg-[var(--text)] text-[var(--bg)]"
                : "border border-[var(--border)] bg-[var(--surface2)]"
            }`}
          >
            {sector.starred ? "★ 觀察中" : "☆ 加入觀察"}
          </button>
          <button
            type="button"
            onClick={() =>
              sector.kind === "industry"
                ? props.onOpenIndustry(sector.id)
                : props.onOpenTheme(sector.id)
            }
            className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-4 py-1.5 text-sm font-medium"
          >
            {sector.kind === "industry" ? "產業詳情與筆記" : "題材詳情與筆記"}
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {stats.map((s) => (
          <div key={s.label} className="rounded-[var(--radius)] bg-[var(--surface2)] px-2 py-2.5">
            <div
              className="mono whitespace-nowrap text-sm font-bold sm:text-base"
              style={s.color ? { color: s.color } : undefined}
            >
              {s.value}
            </div>
            <div className="text-xs text-[var(--dim)]">{s.label}</div>
          </div>
        ))}
      </div>
      <p className="mt-3 line-clamp-2 min-h-[40px] text-sm text-[var(--dim)] sm:min-h-[20px]">
        近5日法人別：外資{" "}
        <span className="mono font-semibold" style={{ color: flowColor(sumField("foreign")) }}>
          {fmtYi(sumField("foreign"))}
        </span>{" "}
        · 投信{" "}
        <span className="mono font-semibold" style={{ color: flowColor(sumField("trust")) }}>
          {fmtYi(sumField("trust"))}
        </span>{" "}
        · 自營商{" "}
        <span className="mono font-semibold" style={{ color: flowColor(sumField("dealer")) }}>
          {fmtYi(sumField("dealer"))}
        </span>
      </p>

      <h4 className="mt-5 text-sm font-semibold">
        近 {windowDaily.length} 交易日資金軌跡（柱＝單日、線＝累計）
      </h4>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-1 block w-full" role="img" aria-label={`${sector.name} 資金軌跡`}>
        <line x1={pad.l} y1={py(0)} x2={W - pad.r} y2={py(0)} stroke="var(--dim)" strokeDasharray="3 3" />
        {windowDaily.map((d, i) => (
          <rect
            key={props.dates[windowStart + i] ?? i}
            x={px(i) - barW / 2}
            y={Math.min(py(0), py(d.net))}
            width={barW}
            height={Math.max(1, Math.abs(py(d.net) - py(0)))}
            fill={flowColor(d.net)}
            opacity={0.55}
          >
            <title>
              {props.dates[windowStart + i]}：{fmtYi(d.net)}
            </title>
          </rect>
        ))}
        <polyline
          points={cumPoints.map((v, i) => `${px(i)},${py(v)}`).join(" ")}
          fill="none"
          stroke="var(--text)"
          strokeWidth={2}
        />
        <text x={pad.l} y={H - 4} fontSize={9} fill="var(--dim)">
          {props.dates[windowStart]}
        </text>
        <text x={W - pad.r} y={H - 4} fontSize={9} fill="var(--dim)" textAnchor="end">
          {props.dates[asOf]} 累計 {fmtYi(cumPoints.at(-1) ?? 0)}
        </text>
      </svg>

      <h4 className="mt-5 text-sm font-semibold">
        {sector.kind === "theme"
          ? "成分股貢獻排行（法人買賣超，依近5日絕對值排序）"
          : "個股法人買賣超（依近5日絕對值排序）"}
      </h4>
      {detail.isPending && (
        <p className="mt-2 text-sm text-[var(--dim)]">載入個股明細中…</p>
      )}
      {detail.error && (
        <p className="mt-2 text-sm">個股明細載入失敗，請再點一次板塊。</p>
      )}
      <ul className="mt-1 divide-y divide-[var(--border)]">
        {shownMembers.map((c) => (
          <li key={c.code} className="flex items-center gap-2 py-2">
            <span className="mono w-12 shrink-0 text-sm text-[var(--dim)]">{c.code}</span>
            <span className="min-w-0 flex-1">
              <button
                type="button"
                aria-label={`查看 ${c.name} 基本財報`}
                onClick={() => props.onOpenCompany(c.code)}
                className="block max-w-full truncate text-left font-medium text-[var(--accent)]"
              >
                {c.name}
              </button>
              <span className="block truncate text-xs text-[var(--dim)]">
                {c.market}
                {isLatest && c.close > 0 && (
                  <>
                    {" "}· 收盤 <span className="mono">{c.close.toFixed(2)}</span>{" "}
                    <span style={{ color: flowColor(c.changePct) }}>
                      {c.changePct > 0 ? "+" : ""}
                      {c.changePct.toFixed(2)}%
                    </span>
                  </>
                )}
                {c.streakAt !== 0 && (
                  <>
                    {" "}·{" "}
                    <span style={{ color: flowColor(c.streakAt) }}>
                      {c.streakAt > 0 ? `連買 ${c.streakAt} 天` : `連賣 ${-c.streakAt} 天`}
                    </span>
                  </>
                )}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span
                className="mono block text-sm font-bold"
                style={{ color: flowColor(c.net5) }}
              >
                {fmtYi(c.net5)}
              </span>
              <span className="block text-xs text-[var(--dim)]">
                近5日 · 當日 {fmtYi(c.dayNet)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {members.length > 25 && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
          className="mt-3 rounded-full border border-[var(--border)] px-4 py-1.5 text-sm font-medium"
        >
          {showAll ? "收起" : `顯示全部 ${members.length} 家`}
        </button>
      )}
    </section>
  );
}

// --- 個股基本財報 ---
type CompanyFinData = ApiResponse<typeof api, "getCompanyFin">;

// Amounts from MOPS/OpenAPI are NT$ thousands; display in 億.
function fmtAmtYi(v: number | null | undefined): string {
  if (v === null || v === undefined) return "無資料";
  const yi = v / 1e5;
  const abs = Math.abs(yi);
  const text =
    abs >= 1000
      ? abs.toLocaleString("zh-TW", { maximumFractionDigits: 0 })
      : abs >= 100
        ? abs.toFixed(0)
        : abs >= 10
          ? abs.toFixed(1)
          : abs.toFixed(2);
  return `${yi < 0 ? "−" : ""}${text} 億`;
}

function fmtPct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined) return "無資料";
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}%`;
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined) return "無資料";
  return v.toFixed(digits);
}

function quarterLabel(period: string): string {
  const m = period.match(/^(\d{4})Q(\d)$/);
  return m ? `${m[1]} Q${m[2]}` : period;
}

function FinSection(props: {
  id: string;
  title: string;
  conclusion: string;
  caption: string;
  children: ReactNode;
}) {
  return (
    <section
      id={props.id}
      className="mt-5 scroll-mt-20 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
    >
      <h3 className="text-base font-bold">{props.title}</h3>
      {props.conclusion && (
        <p className="mt-1 text-sm font-medium leading-relaxed">
          {props.conclusion}
        </p>
      )}
      <div className="mt-3">{props.children}</div>
      <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
        {props.caption}
      </p>
    </section>
  );
}

function CompanyDetail(props: {
  code: string;
  onBack: () => void;
  onOpenIndustry: (code: string) => void;
  onOpenTheme: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const fin = useQuery({
    queryKey: ["company-fin", props.code],
    queryFn: () => api.getCompanyFin({ code: props.code }),
  });
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const startedFor = useRef<string | null>(null);

  const star = useMutation({
    mutationFn: () => api.toggleCompanyStar({ code: props.code }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["map"] });
      queryClient.invalidateQueries({ queryKey: ["company-fin", props.code] });
    },
  });

  // Progressive load: refresh stale snapshot parts first (key metrics +
  // peer data), then fetch missing MOPS history in batches, re-rendering
  // after each round so sections fill in as data lands. Everything is
  // cached server-side, so repeat visits are instant.
  const runLoad = async (initial: CompanyFinData) => {
    setLoading(true);
    setLoadError("");
    try {
      let data = initial;
      for (const part of data.staleParts) {
        await api.refreshFinSnapshot({
          part: part as "rev" | "val" | "is" | "bs",
        });
        data = await api.getCompanyFin({ code: props.code });
        queryClient.setQueryData(["company-fin", props.code], data);
      }
      let rounds = 0;
      while (data.progress.remaining > 0 && rounds < 10) {
        const result = await api.loadCompanyFin({ code: props.code });
        data = result;
        queryClient.setQueryData(["company-fin", props.code], data);
        rounds += 1;
        if (result.fetched === 0) break;
      }
      if (data.progress.remaining > 0) {
        setLoadError(
          "部分歷史財報暫時抓不到（公開資訊觀測站回應較慢），已載入的先顯示，可按「繼續載入」重試。",
        );
      }
    } catch {
      setLoadError("財報載入中斷，已載入的資料先顯示，可按「繼續載入」重試。");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (fin.data && startedFor.current !== props.code) {
      startedFor.current = props.code;
      if (fin.data.staleParts.length > 0 || fin.data.progress.remaining > 0) {
        void runLoad(fin.data);
      }
    }
    // runLoad is stable enough for this one-shot-per-company trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fin.data, props.code]);

  if (fin.isPending) {
    return <p className="py-16 text-center text-sm text-[var(--dim)]">載入個股財報中…</p>;
  }
  if (fin.error || !fin.data || !fin.data.found) {
    return (
      <div className="py-16 text-center">
        <p className="text-sm">找不到這家公司的資料。</p>
        <button
          type="button"
          onClick={props.onBack}
          className="mt-4 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium"
        >
          ← 返回
        </button>
      </div>
    );
  }

  const data = fin.data;
  const c = data.company;
  const snap = data.snapshot;
  const isFinancial = c.industryCode === "17";

  // Derived figures
  const quarters = data.quarters;
  const latestQ = quarters.at(-1);
  const sameQLastYear = quarters.at(-5);
  const ttmEps =
    quarters.length >= 4 &&
    quarters.slice(-4).every((q) => q.eps !== null)
      ? quarters.slice(-4).reduce((s, q) => s + (q.eps ?? 0), 0)
      : null;
  const prevTtmEps =
    quarters.length >= 8 &&
    quarters.slice(-8, -4).every((q) => q.eps !== null)
      ? quarters.slice(-8, -4).reduce((s, q) => s + (q.eps ?? 0), 0)
      : null;
  const margin = (
    q: (typeof quarters)[number] | undefined,
    field: "gross" | "op" | "net",
  ): number | null =>
    q && q.rev !== null && q.rev > 0 && q[field] !== null
      ? ((q[field] as number) / q.rev) * 100
      : null;
  const revSeries = data.revenue.filter((r) => r.amount !== null);
  const latestRev = revSeries.at(-1);
  const rev3 = revSeries.slice(-3);
  const rev3Prev = revSeries.slice(-15, -12);
  const rev3Yoy =
    rev3.length === 3 && rev3Prev.length === 3
      ? (() => {
          const cur = rev3.reduce((s, r) => s + (r.amount ?? 0), 0);
          const prev = rev3Prev.reduce((s, r) => s + (r.amount ?? 0), 0);
          return prev > 0 ? ((cur - prev) / prev) * 100 : null;
        })()
      : null;
  let revStreak = 0;
  for (let i = revSeries.length - 1; i >= 0; i--) {
    const yoy = revSeries[i]?.yoy;
    if (yoy === null || yoy === undefined || yoy === 0) break;
    if (revStreak === 0 || Math.sign(yoy) === Math.sign(revStreak)) {
      revStreak += Math.sign(yoy);
    } else break;
  }
  const peerByKey = new Map(data.peer.metrics.map((m) => [m.key, m]));
  const roe = peerByKey.get("roe")?.value ?? null;
  const grossMarginYtd = peerByKey.get("grossMargin")?.value ?? null;
  const flow5 = data.flow.dailyNet.slice(-5).reduce((s, n) => s + n, 0);
  const flow20 = data.flow.dailyNet.reduce((s, n) => s + n, 0);

  // One-line overall conclusion (rule-based, from the figures above).
  const overallClauses: string[] = [];
  if (rev3Yoy !== null) {
    overallClauses.push(
      `近3月營收年增 ${fmtPct(rev3Yoy)}${rev3Yoy >= 20 ? "，成長強勁" : rev3Yoy >= 0 ? "，維持成長" : "，處於衰退"}`,
    );
  }
  if (ttmEps !== null) {
    overallClauses.push(
      `近四季 EPS ${ttmEps.toFixed(2)} 元${
        prevTtmEps !== null && prevTtmEps !== 0
          ? `（較前四季 ${fmtPct(((ttmEps - prevTtmEps) / Math.abs(prevTtmEps)) * 100, 0)}）`
          : ""
      }`,
    );
  }
  if (roe !== null) {
    const p = peerByKey.get("roe")?.percentile;
    overallClauses.push(
      `ROE 年化 ${roe.toFixed(1)}%${p !== null && p !== undefined ? `，高於同業 ${p}% 的公司` : ""}`,
    );
  }
  if (snap?.pe !== null && snap?.pe !== undefined) {
    const median = peerByKey.get("pe")?.median;
    overallClauses.push(
      `本益比 ${snap.pe.toFixed(1)} 倍${median ? `（同業中位數 ${median.toFixed(1)} 倍）` : ""}`,
    );
  }
  if (data.flow.dailyNet.length > 0) {
    overallClauses.push(
      `法人近5日${flow5 >= 0 ? "買超" : "賣超"} ${fmtYiAbs(flow5)}`,
    );
  }

  const navItems: [string, string][] = [
    ["fin-overview", "總覽"],
    ["fin-revenue", "月營收"],
    ["fin-profit", "獲利能力"],
    ["fin-health", "財報體檢"],
    ["fin-dividend", "股利"],
    ["fin-peer", "同業對照"],
    ["fin-flow", "法人籌碼"],
  ];

  const keyMetrics: { label: string; value: string; sub: string; color?: string }[] = [
    {
      label: "收盤價",
      value: snap?.close !== null && snap?.close !== undefined ? snap.close.toFixed(2) : "無資料",
      sub:
        data.flow.changePct !== null
          ? `${fmtPct(data.flow.changePct, 2)} · ${data.flow.dates.at(-1) ?? ""}`
          : snap?.valDate
            ? fmtDate(snap.valDate)
            : "",
      color:
        data.flow.changePct !== null ? flowColor(data.flow.changePct) : undefined,
    },
    {
      label: "本益比",
      value:
        snap?.pe !== null && snap?.pe !== undefined
          ? `${snap.pe.toFixed(1)} 倍`
          : snap && snap.epsYtd !== null && snap.epsYtd < 0
            ? "虧損"
            : "無資料",
      sub: peerByKey.get("pe")?.median
        ? `同業中位數 ${peerByKey.get("pe")?.median?.toFixed(1)} 倍`
        : "",
    },
    {
      label: "股價淨值比",
      value:
        snap?.pb !== null && snap?.pb !== undefined
          ? `${snap.pb.toFixed(2)} 倍`
          : "無資料",
      sub: snap?.bvps ? `每股淨值 ${snap.bvps.toFixed(2)} 元` : "",
    },
    {
      label: "現金殖利率",
      value:
        snap?.yieldPct !== null && snap?.yieldPct !== undefined
          ? `${snap.yieldPct.toFixed(2)}%`
          : "無資料",
      sub: peerByKey.get("yieldPct")?.median
        ? `同業中位數 ${peerByKey.get("yieldPct")?.median?.toFixed(2)}%`
        : "",
    },
    {
      label: ttmEps !== null ? "近四季 EPS" : "累計 EPS",
      value:
        ttmEps !== null
          ? `${ttmEps.toFixed(2)} 元`
          : snap?.epsYtd !== null && snap?.epsYtd !== undefined
            ? `${snap.epsYtd.toFixed(2)} 元`
            : "無資料",
      sub:
        ttmEps !== null
          ? `至 ${quarterLabel(latestQ?.period ?? data.latestQuarter)}`
          : snap?.isPeriod
            ? `${quarterLabel(snap.isPeriod)} 累計`
            : "",
    },
    {
      label: "ROE（年化）",
      value: roe !== null ? `${roe.toFixed(1)}%` : "無資料",
      sub:
        peerByKey.get("roe")?.percentile !== null &&
        peerByKey.get("roe")?.percentile !== undefined
          ? `高於同業 ${peerByKey.get("roe")?.percentile}%`
          : "",
    },
    {
      label: "毛利率（累計）",
      value: grossMarginYtd !== null ? `${grossMarginYtd.toFixed(1)}%` : "無資料",
      sub: snap?.isPeriod ? `至 ${quarterLabel(snap.isPeriod)}` : "",
    },
    {
      label: "實收資本額",
      value: fmtCapital(c.capital),
      sub: c.listedDate ? `${fmtDate(c.listedDate)} 掛牌` : "",
    },
  ];

  // Health checks
  type Light = "green" | "yellow" | "red" | "none";
  const bsLatest = data.bsSeries.at(-1);
  const debtRatio =
    bsLatest?.assets && bsLatest.liabilities !== null
      ? (bsLatest.liabilities / bsLatest.assets) * 100
      : snap?.assets && snap.liabilities !== null
        ? (snap.liabilities / snap.assets) * 100
        : null;
  const currentRatio =
    bsLatest?.currentAssets !== null &&
    bsLatest?.currentAssets !== undefined &&
    bsLatest.currentLiabilities
      ? (bsLatest.currentAssets / bsLatest.currentLiabilities) * 100
      : snap?.currentAssets !== null &&
          snap?.currentAssets !== undefined &&
          snap.currentLiabilities
        ? (snap.currentAssets / snap.currentLiabilities) * 100
        : null;
  const ocfRatio =
    data.cf?.ocf !== null &&
    data.cf?.ocf !== undefined &&
    snap?.netYtd !== null &&
    snap?.netYtd !== undefined &&
    snap.netYtd > 0
      ? data.cf.ocf / snap.netYtd
      : null;
  const ttmOp =
    quarters.length >= 4 && quarters.slice(-4).every((q) => q.op !== null)
      ? quarters.slice(-4).reduce((s, q) => s + (q.op ?? 0), 0)
      : null;
  const ttmInterest =
    quarters.length >= 4 && quarters.slice(-4).every((q) => q.interest !== null)
      ? quarters.slice(-4).reduce((s, q) => s + (q.interest ?? 0), 0)
      : null;
  const interestCover =
    ttmOp !== null && ttmInterest !== null && ttmInterest > 0
      ? ttmOp / ttmInterest
      : null;
  const health: { name: string; value: string; light: Light; note: string }[] = [
    isFinancial
      ? {
          name: "權益比（權益／資產）",
          value: debtRatio !== null ? `${(100 - debtRatio).toFixed(1)}%` : "無資料",
          light:
            debtRatio === null
              ? "none"
              : 100 - debtRatio >= 8
                ? "green"
                : 100 - debtRatio >= 5
                  ? "yellow"
                  : "red",
          note: "金融業負債結構與一般產業不同，改看權益比，僅供參考",
        }
      : {
          name: "負債比（負債／資產）",
          value: debtRatio !== null ? `${debtRatio.toFixed(1)}%` : "無資料",
          light:
            debtRatio === null
              ? "none"
              : debtRatio < 40
                ? "green"
                : debtRatio <= 60
                  ? "yellow"
                  : "red",
          note:
            debtRatio === null
              ? "來源未提供"
              : debtRatio < 40
                ? "財務槓桿低"
                : debtRatio <= 60
                  ? "槓桿中等"
                  : "槓桿偏高，留意償債壓力",
        },
    {
      name: "流動比（流動資產／流動負債）",
      value: currentRatio !== null ? `${currentRatio.toFixed(0)}%` : "無資料",
      light:
        currentRatio === null
          ? "none"
          : currentRatio > 150
            ? "green"
            : currentRatio >= 100
              ? "yellow"
              : "red",
      note:
        currentRatio === null
          ? isFinancial
            ? "金融業財報無流動資產分類"
            : "來源未提供"
          : currentRatio > 150
            ? "短期償債能力充足"
            : currentRatio >= 100
              ? "短期償債能力尚可"
              : "流動負債高於流動資產，留意短期資金壓力",
    },
    {
      name: "營業現金流／累計淨利",
      value:
        ocfRatio !== null
          ? `${ocfRatio.toFixed(2)} 倍`
          : data.cf?.ocf !== null && data.cf?.ocf !== undefined
            ? fmtAmtYi(data.cf.ocf)
            : "無資料",
      light:
        data.cf?.ocf === null || data.cf?.ocf === undefined
          ? "none"
          : ocfRatio !== null
            ? ocfRatio > 1
              ? "green"
              : ocfRatio >= 0.5
                ? "yellow"
                : "red"
            : data.cf.ocf > 0
              ? "yellow"
              : "red",
      note:
        data.cf?.ocf === null || data.cf?.ocf === undefined
          ? "現金流量表尚未載入或來源未提供"
          : ocfRatio !== null
            ? ocfRatio > 1
              ? "獲利有現金支撐，含金量高"
              : ocfRatio >= 0.5
                ? "獲利現金轉換普通"
                : "獲利未轉成現金，留意應收帳款／存貨"
            : snap?.netYtd !== null && (snap?.netYtd ?? 0) <= 0
              ? "累計淨利為負，改看營業現金流正負"
              : "無法計算比值",
    },
    {
      name: "利息保障倍數（近四季）",
      value:
        interestCover !== null
          ? `${interestCover.toFixed(1)} 倍`
          : ttmInterest !== null && ttmInterest <= 0
            ? "利息淨收入"
            : "無資料",
      light:
        interestCover !== null
          ? interestCover > 5
            ? "green"
            : interestCover >= 2
              ? "yellow"
              : "red"
          : ttmInterest !== null && ttmInterest <= 0
            ? "green"
            : "none",
      note:
        interestCover !== null
          ? interestCover > 5
            ? "營業利益足以支應利息"
            : interestCover >= 2
              ? "利息負擔中等"
              : "利息負擔沉重"
          : ttmInterest !== null && ttmInterest <= 0
            ? "財務成本為淨收入，無利息壓力"
            : isFinancial
              ? "金融業不適用此指標"
              : "季財報尚未載入或來源未提供",
    },
  ];
  const greenCount = health.filter((h) => h.light === "green").length;
  const redNames = health.filter((h) => h.light === "red").map((h) => h.name);

  const divYears = data.dividends;
  const divAvg =
    divYears.length > 0
      ? divYears.reduce((s, d) => s + d.cash, 0) / divYears.length
      : null;
  let divStreak = 0;
  for (let i = divYears.length - 1; i >= 0; i--) {
    if ((divYears[i]?.cash ?? 0) > 0 || (divYears[i]?.stock ?? 0) > 0) {
      divStreak += 1;
    } else break;
  }

  return (
    <section className="mt-5" aria-label={`${c.name} 基本財報`}>
      <button
        type="button"
        onClick={props.onBack}
        className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-medium"
      >
        ← 返回
      </button>

      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-2xl font-bold leading-tight">
            {c.name}
            <span className="mono ml-2 text-base font-normal text-[var(--dim)]">
              {c.code}
            </span>
          </h2>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {c.fullName} · {c.market} ·{" "}
            <button
              type="button"
              onClick={() => props.onOpenIndustry(c.industryCode)}
              className="font-medium text-[var(--accent)]"
            >
              {c.industryName}
            </button>
            {c.website && (
              <>
                {" "}·{" "}
                <a
                  href={c.website}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[var(--accent)]"
                >
                  官方網站 ↗
                </a>
              </>
            )}
          </p>
          {data.themes.length > 0 && (
            <p className="mt-2 flex flex-wrap gap-1.5">
              {data.themes.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => props.onOpenTheme(t.id)}
                  className="rounded-full px-2.5 py-1 text-xs font-medium text-[var(--tile-text)]"
                  style={{ background: categoryColor(t.category) }}
                  title={t.role}
                >
                  {t.name}
                  {t.role ? ` · ${t.role}` : ""}
                </button>
              ))}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-pressed={c.starred}
          onClick={() => star.mutate()}
          className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium ${
            c.starred
              ? "bg-[var(--text)] text-[var(--bg)]"
              : "border border-[var(--border)] bg-[var(--surface)]"
          }`}
        >
          {c.starred ? "★ 觀察中" : "☆ 加入觀察"}
        </button>
      </div>

      {(loading || loadError) && (
        <div className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-3 text-sm text-[var(--dim)]">
          {loading ? (
            <>
              正在從證交所／櫃買中心／公開資訊觀測站載入財報…
              {data.progress.total > 0 &&
                `歷史資料 ${data.progress.done}/${data.progress.total}，區塊會逐步補齊。`}
            </>
          ) : (
            <>
              {loadError}{" "}
              <button
                type="button"
                onClick={() => void runLoad(data)}
                className="font-semibold text-[var(--accent)]"
              >
                繼續載入
              </button>
            </>
          )}
        </div>
      )}

      {/* Section nav */}
      <nav
        aria-label="個股財報區塊導覽"
        className="sticky top-2 z-10 mt-4 flex gap-1.5 overflow-x-auto rounded-full border border-[var(--border)] bg-[var(--surface)] p-1"
      >
        {navItems.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() =>
              document
                .getElementById(id)
                ?.scrollIntoView({ behavior: "smooth", block: "start" })
            }
            className="shrink-0 rounded-full px-3 py-1.5 text-sm font-medium text-[var(--dim)] hover:bg-[var(--surface2)] hover:text-[var(--text)]"
          >
            {label}
          </button>
        ))}
      </nav>

      <FinSection
        id="fin-overview"
        title="基本面總覽"
        conclusion={
          overallClauses.length > 0
            ? `${overallClauses.join("；")}。`
            : "財報資料載入中，載入後這裡會有一句話結論。"
        }
        caption={`一句話結論為規則式計算（營收年增、EPS、ROE、本益比、法人買賣超），非投資建議。估值資料期別：${snap?.valDate ? fmtDate(snap.valDate) : "無資料"}；財報期別：${snap?.isPeriod ? quarterLabel(snap.isPeriod) : "無資料"}；月營收期別：${snap?.revYm || data.latestRevYm}。來源：證交所／櫃買中心公開資料。`}
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {keyMetrics.map((m) => (
            <div
              key={m.label}
              className="rounded-[var(--radius)] bg-[var(--surface2)] px-3 py-2.5"
            >
              <div
                className="mono truncate text-base font-bold"
                style={m.color ? { color: m.color } : undefined}
              >
                {m.value}
              </div>
              <div className="text-xs text-[var(--dim)]">{m.label}</div>
              {m.sub && (
                <div className="truncate text-xs text-[var(--dim)]">{m.sub}</div>
              )}
            </div>
          ))}
        </div>
        {snap && (
          <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
            {quarterLabel(snap.isPeriod)} 累計營收 {fmtAmtYi(snap.revenueYtd)}、累計淨利{" "}
            {fmtAmtYi(snap.netYtd)}、累計 EPS {fmtNum(snap.epsYtd)} 元；最新月營收（
            {snap.revYm}）{fmtAmtYi(snap.revAmount)}，年增 {fmtPct(snap.revYoy)}，累計年增{" "}
            {fmtPct(snap.revCumYoy)}。
          </p>
        )}
      </FinSection>

      <FinSection
        id="fin-revenue"
        title="月營收（近 24 個月）"
        conclusion={
          latestRev
            ? `最新月營收（${latestRev.ym}）${fmtAmtYi(latestRev.amount)}，年增 ${fmtPct(latestRev.yoy)}${
                rev3Yoy !== null ? `；近3月累計年增 ${fmtPct(rev3Yoy)}` : ""
              }${
                revStreak > 1
                  ? `，已連續 ${revStreak} 個月年增為正`
                  : revStreak < -1
                    ? `，已連續 ${-revStreak} 個月年增為負`
                    : ""
              }。`
            : loading
              ? "月營收載入中…"
              : "查無月營收資料。"
        }
        caption="長條＝單月營收（近 12 個月以實色顯示），折線＝年增率（僅近 12 個月有去年同期可比）。來源：公開資訊觀測站每月營業收入彙總。"
      >
        {revSeries.length > 0 ? (
          <RevenueChart series={data.revenue} />
        ) : (
          <p className="text-sm text-[var(--dim)]">
            {loading ? "載入中…" : "無資料：公開資訊觀測站查無此公司月營收。"}
          </p>
        )}
      </FinSection>

      <FinSection
        id="fin-profit"
        title="獲利能力（近 8 季）"
        conclusion={
          latestQ
            ? `最新季（${quarterLabel(latestQ.period)}）EPS ${fmtNum(latestQ.eps)} 元${
                sameQLastYear?.eps !== null && sameQLastYear?.eps !== undefined
                  ? `（去年同季 ${sameQLastYear.eps.toFixed(2)} 元）`
                  : ""
              }，毛利率 ${margin(latestQ, "gross")?.toFixed(1) ?? "無資料"}%、營益率 ${margin(latestQ, "op")?.toFixed(1) ?? "無資料"}%、淨利率 ${margin(latestQ, "net")?.toFixed(1) ?? "無資料"}%${
                margin(latestQ, "gross") !== null &&
                margin(sameQLastYear, "gross") !== null
                  ? `，毛利率較去年同季 ${fmtPct(
                      (margin(latestQ, "gross") as number) -
                        (margin(sameQLastYear, "gross") as number),
                    ).replace("%", " 個百分點")}`
                  : ""
              }。`
            : loading
              ? "季財報載入中…"
              : "查無季財報資料。"
        }
        caption="單季 EPS 與三率（毛利率／營益率／淨利率）由合併綜合損益表計算，Q4 單季為全年減前三季累計推算。來源：公開資訊觀測站。"
      >
        {quarters.length > 0 ? (
          <>
            <EpsChart quarters={quarters} />
            <MarginChart quarters={quarters} margin={margin} />
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="text-left text-xs text-[var(--dim)]">
                    <th className="py-1 pr-2 font-medium">季別</th>
                    <th className="py-1 pr-2 text-right font-medium">營收</th>
                    <th className="py-1 pr-2 text-right font-medium">淨利</th>
                    <th className="py-1 pr-2 text-right font-medium">EPS</th>
                    <th className="py-1 pr-2 text-right font-medium">毛利率</th>
                    <th className="py-1 pr-2 text-right font-medium">營益率</th>
                    <th className="py-1 text-right font-medium">淨利率</th>
                  </tr>
                </thead>
                <tbody className="mono">
                  {[...quarters].reverse().map((q) => (
                    <tr key={q.period} className="border-t border-[var(--border)]">
                      <td className="py-1.5 pr-2">{quarterLabel(q.period)}</td>
                      <td className="py-1.5 pr-2 text-right">{fmtAmtYi(q.rev)}</td>
                      <td className="py-1.5 pr-2 text-right">{fmtAmtYi(q.net)}</td>
                      <td className="py-1.5 pr-2 text-right">{fmtNum(q.eps)}</td>
                      <td className="py-1.5 pr-2 text-right">
                        {margin(q, "gross")?.toFixed(1) ?? "—"}%
                      </td>
                      <td className="py-1.5 pr-2 text-right">
                        {margin(q, "op")?.toFixed(1) ?? "—"}%
                      </td>
                      <td className="py-1.5 text-right">
                        {margin(q, "net")?.toFixed(1) ?? "—"}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="text-sm text-[var(--dim)]">
            {loading
              ? "載入中…"
              : isFinancial
                ? "金融業合併損益表明細需至公開資訊觀測站查詢，此處僅顯示總覽的累計 EPS 與淨利。"
                : "無資料：公開資訊觀測站查無此公司季財報。"}
          </p>
        )}
      </FinSection>

      <FinSection
        id="fin-health"
        title="財報體檢"
        conclusion={`四項檢查 ${greenCount} 項綠燈${
          redNames.length > 0 ? `，紅燈：${redNames.join("、")}` : "，無紅燈"
        }。`}
        caption={`燈號門檻為一般判讀參考（負債比 <40% 綠、流動比 >150% 綠、營業現金流／淨利 >1 綠、利息保障 >5 倍綠），不同產業標準不同。資產負債期別：${bsLatest?.period ?? snap?.bsPeriod ?? "無資料"}；現金流量為 ${data.cf ? `${quarterLabel(data.cf.period)} 累計` : "無資料"}。來源：公開資訊觀測站／證交所／櫃買中心。`}
      >
        <ul className="divide-y divide-[var(--border)]">
          {health.map((h) => (
            <li key={h.name} className="flex items-center gap-3 py-2.5">
              <span
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 rounded-full"
                style={{
                  background:
                    h.light === "green"
                      ? "var(--c-down)"
                      : h.light === "yellow"
                        ? "var(--c-mfg)"
                        : h.light === "red"
                          ? "var(--c-up)"
                          : "var(--border)",
                }}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{h.name}</span>
                <span className="block text-xs text-[var(--dim)]">{h.note}</span>
              </span>
              <span className="mono shrink-0 text-sm font-bold">{h.value}</span>
            </li>
          ))}
        </ul>
        {data.cf && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            {quarterLabel(data.cf.period)} 累計營業現金流 {fmtAmtYi(data.cf.ocf)}
            {data.cf.capex !== null && (
              <>，資本支出 {fmtAmtYi(Math.abs(data.cf.capex))}</>
            )}
            {data.cf.ocf !== null && data.cf.capex !== null && (
              <>，自由現金流約 {fmtAmtYi(data.cf.ocf + data.cf.capex)}</>
            )}
            。
          </p>
        )}
      </FinSection>

      <FinSection
        id="fin-dividend"
        title="股利（近 5 年）"
        conclusion={
          divYears.length > 0
            ? `近 ${divYears.length} 個股利年度平均現金股利 ${divAvg?.toFixed(2)} 元，連續 ${divStreak} 年有配發；最新股利年度（${divYears.at(-1)?.year}）現金 ${divYears.at(-1)?.cash.toFixed(2)} 元${
                (divYears.at(-1)?.stock ?? 0) > 0
                  ? `、股票 ${divYears.at(-1)?.stock.toFixed(2)} 元`
                  : ""
              }。`
            : loading
              ? "股利資料載入中…"
              : "查無股利分派資料。"
        }
        caption="依股利所屬年度彙總董事會決議分派（季配息公司一年多次已加總），現金股利含法定盈餘公積／資本公積發放。來源：公開資訊觀測站股利分派情形。"
      >
        {divYears.length > 0 ? (
          <DividendChart dividends={divYears} />
        ) : (
          <p className="text-sm text-[var(--dim)]">
            {loading ? "載入中…" : "無資料：近五年查無股利分派決議。"}
          </p>
        )}
      </FinSection>

      <FinSection
        id="fin-peer"
        title={`同業對照（${c.industryName}）`}
        conclusion={(() => {
          const pe = peerByKey.get("pe");
          const roeM = peerByKey.get("roe");
          const parts: string[] = [];
          if (pe?.value !== null && pe?.value !== undefined && pe.percentile !== null) {
            parts.push(
              `本益比 ${pe.value.toFixed(1)} 倍，高於同業 ${pe.percentile}% 的公司（中位數 ${pe.median?.toFixed(1)} 倍）`,
            );
          }
          if (roeM?.value !== null && roeM?.value !== undefined && roeM.percentile !== null) {
            parts.push(`ROE 高於同業 ${roeM.percentile}% 的公司`);
          }
          return parts.length > 0
            ? `${parts.join("；")}。`
            : "同業資料載入中或樣本不足。";
        })()}
        caption={`同業為官方產業別「${c.industryName}」共 ${data.peer.count} 家上市公司與上櫃公司；百分位＝高於多少比例的同業（本益比愈低通常愈便宜，百分位高代表相對貴）。ROE 為累計淨利年化／權益，毛利率為累計值，期別至 ${snap?.isPeriod ? quarterLabel(snap.isPeriod) : "無資料"}。來源：證交所／櫃買中心公開資料。`}
      >
        <ul className="space-y-3">
          {data.peer.metrics.map((m) => (
            <li key={m.key}>
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="shrink-0 whitespace-nowrap font-medium">{m.label}</span>
                <span className="mono text-right">
                  {m.value !== null ? `${m.value.toFixed(m.key === "pe" ? 1 : 2)} ${m.unit}` : "無資料"}
                  <span className="ml-2 text-xs text-[var(--dim)]">
                    中位數 {m.median !== null ? `${m.median.toFixed(m.key === "pe" ? 1 : 2)} ${m.unit}` : "無資料"}
                    {m.percentile !== null && ` · 高於同業 ${m.percentile}%`}
                    {`（n=${m.n}）`}
                  </span>
                </span>
              </div>
              <div
                className="relative mt-1 h-2 rounded-full bg-[var(--surface2)]"
                aria-hidden="true"
              >
                <span className="absolute left-1/2 top-[-2px] h-[12px] w-px bg-[var(--dim)]" />
                {m.percentile !== null && (
                  <span
                    className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--surface)]"
                    style={{
                      left: `${Math.min(98, Math.max(2, m.percentile))}%`,
                      background: "var(--accent)",
                    }}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-[var(--dim)]">
          圓點位置＝百分位（左低右高），中線＝同業中位數位置（第 50 百分位）。
        </p>
      </FinSection>

      <FinSection
        id="fin-flow"
        title="法人籌碼（近 20 交易日）"
        conclusion={
          data.flow.dailyNet.length > 0
            ? `三大法人近5日${flow5 >= 0 ? "買超" : "賣超"} ${fmtYiAbs(flow5)}（外資 ${fmtYi(data.flow.foreign5)}、投信 ${fmtYi(data.flow.trust5)}、自營商 ${fmtYi(data.flow.dealer5)}），近20日累計${flow20 >= 0 ? "買超" : "賣超"} ${fmtYiAbs(flow20)}${
                data.flow.streak > 1
                  ? `，連買 ${data.flow.streak} 天`
                  : data.flow.streak < -1
                    ? `，連賣 ${-data.flow.streak} 天`
                    : ""
              }。`
            : "尚無法人買賣超資料，先到「資金流向」分頁更新盤後資料。"
        }
        caption={`金額為三大法人買賣超股數乘收盤價的估算，與「資金流向」分頁同一份資料。資料至 ${data.flow.dates.at(-1) ?? "無資料"}，來源：證交所／櫃買中心盤後資料。`}
      >
        {data.flow.dailyNet.length > 0 ? (
          <FlowChart dates={data.flow.dates} dailyNet={data.flow.dailyNet} />
        ) : (
          <p className="text-sm text-[var(--dim)]">無資料。</p>
        )}
      </FinSection>

      <p className="mt-5 text-xs leading-relaxed text-[var(--dim)]">
        本頁財報為公開資訊整理：月營收、季財報、現金流量、股利來自公開資訊觀測站；估值與同業快照來自證交所／櫃買中心公開資料，盤後更新。查不到的指標會標示「無資料」，不做推估。內容僅供分類研究，非投資建議。
      </p>
    </section>
  );
}

function RevenueChart(props: {
  series: { ym: string; amount: number | null; yoy: number | null }[];
}) {
  const data = props.series.filter((r) => r.amount !== null);
  if (data.length === 0) return null;
  const W = 400;
  const H = 170;
  const pad = { l: 6, r: 34, t: 16, b: 22 };
  const maxAmt = Math.max(...data.map((r) => r.amount ?? 0), 1);
  const yoys = data.map((r) => r.yoy).filter((v): v is number => v !== null);
  const maxYoy = Math.max(10, ...yoys.map((v) => Math.abs(v)));
  const slot = (W - pad.l - pad.r) / data.length;
  const barW = Math.max(3, slot - 3);
  const yAmt = (v: number) => pad.t + (1 - v / maxAmt) * (H - pad.t - pad.b);
  const yYoy = (v: number) =>
    pad.t + (1 - (v / maxYoy + 1) / 2) * (H - pad.t - pad.b);
  const linePoints = data
    .map((r, i) =>
      r.yoy !== null
        ? `${pad.l + slot * i + slot / 2},${yYoy(r.yoy)}`
        : null,
    )
    .filter((p): p is string => p !== null)
    .join(" ");
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block w-full"
      role="img"
      aria-label="近24個月營收長條與年增率折線"
    >
      <line
        x1={pad.l}
        y1={yYoy(0)}
        x2={W - pad.r}
        y2={yYoy(0)}
        stroke="var(--border)"
        strokeDasharray="3 3"
      />
      {data.map((r, i) => {
        const recent = i >= data.length - 12;
        return (
          <rect
            key={r.ym}
            x={pad.l + slot * i + (slot - barW) / 2}
            y={yAmt(r.amount ?? 0)}
            width={barW}
            height={Math.max(1, H - pad.b - yAmt(r.amount ?? 0))}
            fill="var(--accent)"
            opacity={recent ? 0.9 : 0.35}
          >
            <title>
              {r.ym}：{fmtAmtYi(r.amount)}
              {r.yoy !== null ? `，年增 ${fmtPct(r.yoy)}` : ""}
            </title>
          </rect>
        );
      })}
      {linePoints && (
        <polyline
          points={linePoints}
          fill="none"
          stroke="var(--c-mfg)"
          strokeWidth={2}
        />
      )}
      <text x={pad.l} y={12} fontSize={9} fill="var(--dim)">
        最高 {fmtAmtYi(maxAmt)}
      </text>
      <text x={W - pad.r + 4} y={yYoy(maxYoy) + 3} fontSize={9} fill="var(--c-mfg)">
        +{maxYoy.toFixed(0)}%
      </text>
      <text x={W - pad.r + 4} y={yYoy(0) + 3} fontSize={9} fill="var(--dim)">
        0%
      </text>
      <text x={pad.l} y={H - 6} fontSize={9} fill="var(--dim)">
        {data[0]?.ym}
      </text>
      <text
        x={W - pad.r}
        y={H - 6}
        fontSize={9}
        fill="var(--dim)"
        textAnchor="end"
      >
        {data.at(-1)?.ym}
      </text>
    </svg>
  );
}

function EpsChart(props: {
  quarters: CompanyFinData["quarters"];
}) {
  const data = props.quarters;
  const W = 400;
  const H = 140;
  const pad = { l: 6, r: 6, t: 18, b: 22 };
  const values = data.map((q) => q.eps ?? 0);
  const maxAbs = Math.max(1, ...values.map((v) => Math.abs(v)));
  const hasNegative = values.some((v) => v < 0);
  const slot = (W - pad.l - pad.r) / data.length;
  const barW = Math.min(34, slot - 8);
  // All-positive EPS sits on a bottom baseline; with losses the zero line
  // moves to the middle.
  const y = (v: number) =>
    hasNegative
      ? pad.t + (1 - (v / maxAbs + 1) / 2) * (H - pad.t - pad.b)
      : pad.t + (1 - v / maxAbs) * (H - pad.t - pad.b);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block w-full"
      role="img"
      aria-label="近8季單季EPS長條圖"
    >
      <line
        x1={pad.l}
        y1={y(0)}
        x2={W - pad.r}
        y2={y(0)}
        stroke="var(--dim)"
        strokeDasharray="3 3"
      />
      {data.map((q, i) => {
        const v = q.eps ?? 0;
        const cx = pad.l + slot * i + slot / 2;
        return (
          <g key={q.period}>
            <rect
              x={cx - barW / 2}
              y={Math.min(y(0), y(v))}
              width={barW}
              height={Math.max(1, Math.abs(y(v) - y(0)))}
              fill={v >= 0 ? "var(--accent)" : "var(--c-down)"}
              opacity={0.9}
            >
              <title>
                {quarterLabel(q.period)} EPS {fmtNum(q.eps)} 元
              </title>
            </rect>
            <text
              x={cx}
              y={v >= 0 ? y(v) - 4 : y(v) + 12}
              fontSize={9}
              fill="var(--text)"
              textAnchor="middle"
            >
              {q.eps !== null ? q.eps.toFixed(1) : "—"}
            </text>
            <text
              x={cx}
              y={H - 6}
              fontSize={9}
              fill="var(--dim)"
              textAnchor="middle"
            >
              {q.period.slice(2).replace("Q", "Q")}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function MarginChart(props: {
  quarters: CompanyFinData["quarters"];
  margin: (
    q: CompanyFinData["quarters"][number] | undefined,
    field: "gross" | "op" | "net",
  ) => number | null;
}) {
  const series = [
    { field: "gross" as const, label: "毛利率", color: "var(--c-tech)" },
    { field: "op" as const, label: "營益率", color: "var(--c-mfg)" },
    { field: "net" as const, label: "淨利率", color: "var(--c-life)" },
  ];
  const all = series.flatMap((s) =>
    props.quarters
      .map((q) => props.margin(q, s.field))
      .filter((v): v is number => v !== null),
  );
  if (all.length === 0) return null;
  const W = 400;
  const H = 150;
  const pad = { l: 34, r: 8, t: 14, b: 22 };
  const min = Math.min(0, ...all);
  const max = Math.max(10, ...all);
  const x = (i: number) =>
    pad.l +
    (props.quarters.length <= 1
      ? 0
      : (i / (props.quarters.length - 1)) * (W - pad.l - pad.r));
  const y = (v: number) =>
    pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  return (
    <div className="mt-3">
      <p className="flex flex-wrap gap-3 text-xs text-[var(--dim)]">
        {series.map((s) => {
          const latest = props.margin(props.quarters.at(-1), s.field);
          return (
            <span key={s.field} className="flex items-center gap-1">
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ background: s.color }}
              />
              {s.label}
              {latest !== null && (
                <span className="mono font-semibold text-[var(--text)]">
                  {latest.toFixed(1)}%
                </span>
              )}
            </span>
          );
        })}
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-1 block w-full"
        role="img"
        aria-label="近8季毛利率、營益率、淨利率折線"
      >
        <line
          x1={pad.l}
          y1={y(0)}
          x2={W - pad.r}
          y2={y(0)}
          stroke="var(--border)"
          strokeDasharray="3 3"
        />
        <text x={2} y={y(max) + 3} fontSize={9} fill="var(--dim)">
          {max.toFixed(0)}%
        </text>
        <text x={2} y={y(0) + 3} fontSize={9} fill="var(--dim)">
          0%
        </text>
        {series.map((s) => {
          const points = props.quarters
            .map((q, i) => {
              const v = props.margin(q, s.field);
              return v !== null ? `${x(i)},${y(v)}` : null;
            })
            .filter((p): p is string => p !== null)
            .join(" ");
          return (
            <polyline
              key={s.field}
              points={points}
              fill="none"
              stroke={s.color}
              strokeWidth={2}
            />
          );
        })}
        <text x={pad.l} y={H - 6} fontSize={9} fill="var(--dim)">
          {props.quarters[0]?.period}
        </text>
        <text
          x={W - pad.r}
          y={H - 6}
          fontSize={9}
          fill="var(--dim)"
          textAnchor="end"
        >
          {props.quarters.at(-1)?.period}
        </text>
      </svg>
    </div>
  );
}

function DividendChart(props: {
  dividends: CompanyFinData["dividends"];
}) {
  const data = props.dividends;
  const W = 400;
  const H = 150;
  const pad = { l: 6, r: 6, t: 20, b: 24 };
  const max = Math.max(1, ...data.map((d) => d.cash + d.stock));
  const slot = (W - pad.l - pad.r) / data.length;
  const barW = Math.min(44, slot - 12);
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block w-full"
      role="img"
      aria-label="近五年現金與股票股利長條圖"
    >
      {data.map((d, i) => {
        const cx = pad.l + slot * i + slot / 2;
        const total = d.cash + d.stock;
        return (
          <g key={d.year}>
            <rect
              x={cx - barW / 2}
              y={y(d.cash)}
              width={barW}
              height={Math.max(0, H - pad.b - y(d.cash))}
              fill="var(--accent)"
              opacity={0.9}
            >
              <title>
                {d.year} 年度現金股利 {d.cash.toFixed(2)} 元
              </title>
            </rect>
            {d.stock > 0 && (
              <rect
                x={cx - barW / 2}
                y={y(total)}
                width={barW}
                height={Math.max(0, y(d.cash) - y(total))}
                fill="var(--c-mfg)"
                opacity={0.85}
              >
                <title>
                  {d.year} 年度股票股利 {d.stock.toFixed(2)} 元
                </title>
              </rect>
            )}
            <text
              x={cx}
              y={y(total) - 4}
              fontSize={10}
              fill="var(--text)"
              textAnchor="middle"
            >
              {total > 0 ? total.toFixed(1) : "0"}
            </text>
            <text
              x={cx}
              y={H - 8}
              fontSize={10}
              fill="var(--dim)"
              textAnchor="middle"
            >
              {d.year} 年
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function FlowChart(props: { dates: string[]; dailyNet: number[] }) {
  const W = 400;
  const H = 150;
  const pad = { l: 8, r: 8, t: 14, b: 20 };
  let cumulative = 0;
  const cumPoints = props.dailyNet.map((n) => (cumulative += n));
  // Bars and the cumulative line use independent scales (labelled in the
  // chart): a 20-day cumulative dwarfs single days for large caps and
  // would flatten the bars to invisibility on a shared scale.
  const maxDaily = Math.max(1, ...props.dailyNet.map((n) => Math.abs(n)));
  const maxCum = Math.max(1, ...cumPoints.map((n) => Math.abs(n)));
  const slot = (W - pad.l - pad.r) / Math.max(1, props.dailyNet.length);
  const barW = Math.max(3, slot - 3);
  const x = (i: number) => pad.l + slot * i + slot / 2;
  const y = (v: number) =>
    pad.t + (1 - (v / maxDaily + 1) / 2) * (H - pad.t - pad.b);
  const yCum = (v: number) =>
    pad.t + (1 - (v / maxCum + 1) / 2) * (H - pad.t - pad.b);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block w-full"
      role="img"
      aria-label="近20交易日法人買賣超與累計走勢"
    >
      <line
        x1={pad.l}
        y1={y(0)}
        x2={W - pad.r}
        y2={y(0)}
        stroke="var(--dim)"
        strokeDasharray="3 3"
      />
      {props.dailyNet.map((n, i) => (
        <rect
          key={props.dates[i] ?? i}
          x={x(i) - barW / 2}
          y={Math.min(y(0), y(n))}
          width={barW}
          height={Math.max(1, Math.abs(y(n) - y(0)))}
          fill={flowColor(n)}
          opacity={0.55}
        >
          <title>
            {props.dates[i]}：{fmtYi(n)}
          </title>
        </rect>
      ))}
      <polyline
        points={cumPoints.map((v, i) => `${x(i)},${yCum(v)}`).join(" ")}
        fill="none"
        stroke="var(--text)"
        strokeWidth={2}
      />
      <text x={pad.l} y={10} fontSize={9} fill="var(--dim)">
        柱＝單日（最大 {fmtYiAbs(maxDaily)}）· 線＝累計（獨立縮放）
      </text>
      <text x={pad.l} y={H - 4} fontSize={9} fill="var(--dim)">
        {props.dates[0]}
      </text>
      <text
        x={W - pad.r}
        y={H - 4}
        fontSize={9}
        fill="var(--dim)"
        textAnchor="end"
      >
        {props.dates.at(-1)} 累計 {fmtYi(cumPoints.at(-1) ?? 0)}
      </text>
    </svg>
  );
}
