# 股市產業分類研究（Taiwan Stock Industry Research）

台股產業分類研究空間：把上市＋上櫃約 2,000 家公司依官方產業別整理成產業地圖，
再疊上新題材（光通訊、低軌衛星、機器人、量子、資安…）、資金流向（盤中／盤後）
與個股基本財報，方便做產業研究與觀察清單管理。

> 本 repo 是 [Muse](https://muse.ai) TypeScript Space 的原始碼快照。
> 它依賴 Muse 提供的 `@hatch/space-sdk` runtime（server actions、SQLite 資料庫、
> inference 與 web search 工具），該 SDK 不在公開 npm 上，因此無法在一般環境
> 直接 `bun install` 後獨立執行；請在 Muse Space 環境中建置與執行。
> 本 repo 不含任何個人資料：使用者的研究筆記、星號收藏與資料庫（`app.db`）
> 都沒有上傳，clone 後會從空白資料庫開始，首次開啟時由程式向官方來源抓資料。

## 功能

- **產業地圖**：35 個官方產業別分組為電子科技／傳產製造／金融消費／生活服務
  四大群，依公司家數呈現；可搜尋代號／名稱、篩選上市／上櫃、星號收藏產業與公司、
  寫研究筆記。
- **新題材**：15 個內建題材（光通訊、矽光子·CPO、AI 伺服器、先進封裝·CoWoS、
  液冷散熱、ASIC·矽智財 IP、記憶體·HBM、低軌衛星、無人機·軍工、機器人·實體 AI、
  邊緣 AI、重電·電網儲能、車用電子·電動車、量子·後量子密碼、資安），
  含產業鏈角色與成分股；可自動搜尋財經新聞分類出新題材並對應台股公司，
  附來源新聞連結；題材與成分股皆可自行增刪、加筆記。
- **資金流向（盤後）**：三大法人買賣超依產業別／題材彙總，板塊輪動泡泡圖
  （近 5 日淨買賣超 × 力道變化，泡泡大小為近 20 日規模；漲潮／輪動／觀望／退潮象限）、
  20 日回放、排行與成分股貢獻明細。金額以淨買賣超股數 × 收盤價估算。
- **資金流向（盤中）**：以 TWSE MIS 即時報價估算各產業／題材成交金額、成交比重、
  加權漲跌幅與漲跌家數（盤中無三大法人資料，此為成交活動代理指標，介面上有標註）。
- **個股基本財報**：點任一公司進入個股頁——估值（本益比／股價淨值比／殖利率）、
  近四季 EPS、ROE、毛利率、24 個月營收與年增、8 季損益與三率、財務健康檢查、
  近 5 年股利、同產業同業比較、近 20 日法人買賣超。查無資料的指標顯示「無資料」，不估算。

## 資料來源

皆為公開官方來源，程式執行時即時抓取，本 repo 不內含抓下來的資料：

| 資料 | 來源 |
| --- | --- |
| 上市公司基本資料、產業別 | TWSE OpenAPI `t187ap03_L` |
| 上櫃公司基本資料、產業別 | TPEx OpenAPI `mopsfin_t187ap03_O` |
| 三大法人買賣超（上市） | TWSE `T86` 日報 |
| 每日收盤行情（上市） | TWSE `MI_INDEX` |
| 三大法人買賣明細（上櫃） | TPEx `insti/dailyTrade` |
| 上櫃股票行情 | TPEx `afterTrading/dailyQuotes` |
| 盤中報價 | TWSE MIS `getStockInfo`（約 5 秒延遲） |
| 月營收／損益／資產負債／估值快照 | TWSE／TPEx OpenAPI（`t187ap05`、`t187ap06`、`t187ap07`、`BWIBBU_d` 等） |
| 個股歷史財報、股利 | 公開資訊觀測站（MOPS） |
| 題材新聞探索 | 公開財經新聞搜尋後由模型分類，成分股代號經官方名冊驗證 |

題材成分股為編輯整理（來源文章連結存在程式的種子資料中），非營收占比，
也不構成投資建議。

## 專案結構

```text
client/src/     React 前端（App.tsx 為主畫面，api.ts 為型別化 RPC client）
server/src/     Server actions（actions.ts）、財報抓取（financials.ts）、
                題材種子資料（themes.ts）、資料庫 schema（schema.ts）
drizzle/        SQLite migrations
space.json      Muse Space 設定
package.json    套件與建置指令（bun）
```

## 如何執行

在 Muse 環境中，將本 repo 內容放回一個 TypeScript Space 目錄後，
由 Muse 的建置流程打包（client 以 `@hatch/space-sdk/build` 打包，
server actions 以 bun 打包），資料庫依 `drizzle/` migrations 建立。
`package.json` 中的 `@hatch/space-sdk` 指向 Muse 執行環境內的路徑，
在 Muse 之外無法解析，這是預期行為。

排程（題材新聞每日探索、盤後資金流向更新、盤中快照）由 Muse 的
排程系統呼叫對應的 server actions，不在本 repo 內。

## 免責聲明

本專案為個人研究工具，資料來自上述公開來源，可能延遲或有誤；
所有內容僅供研究參考，不構成投資建議。
