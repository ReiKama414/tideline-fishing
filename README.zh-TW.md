# TIDELINE

[English](./README.md) · **繁體中文**

> **沉浸式第一人稱 3D 海釣模擬**：桌面瀏覽器、手機瀏覽器與 PWA，拋竿、搏魚、收集、開船，在海邊待下來

**This project is released under the MIT License** — 本專案以 MIT 授權釋出，是全權保留預設之外的明確例外，全文見 [LICENSE](./LICENSE)

<p align="center">
  <img src="./docs/preview.png" alt="黃昏碼頭第一人稱視角，手持釣竿面向風格化海面" width="720" />
</p>

<p align="center">
  <a href="https://reikama414.github.io/tideline-fishing/">遊玩</a>
  ·
  <a href="https://github.com/ReiKama414/tideline-fishing">Star</a>
  ·
  <a href="https://reikama414.vercel.app/">個人網站</a>
  ·
  <a href="#快速開始">快速開始</a>
  ·
  <a href="#license--權限">授權</a>
</p>

---

## 為什麼做

海應該是願意多待一會兒的地方：風、浪、日落，以及等魚上鉤的時間。釣魚是完整迴圈，魚真的在世界裡游，不是平面海面後面的隨機計時器

---

## 亮點

- **五個相連區域** — 蔚藍灣、燈塔岬、珊瑚潟湖、深海水道、月影灣，同一片群島
- **完整拋竿到上岸** — 蓄力、飛餌、看魚影與漣漪、揚竿、管張力，釣上或脫鉤
- **三十四種魚** — 從礁岩小魚到遠洋大型魚；裝備升級會改到真正參與計算的數值
- **船與潛水攝影機** — 碼頭渡船、自己開小船，解鎖後還能潛看海底
- **桌面、手機與 PWA** — 鍵鼠、觸控、IndexedDB 存檔，以及已建置遊戲的離線快取

---

## 技術棧

| 層級 | 選用 |
| --- | --- |
| 應用 | React · TypeScript · Vite · PWA |
| 3D | Three.js · React Three Fiber · Drei |
| 物理 | Rapier |
| 狀態 | Zustand |
| 存檔 | IndexedDB（`idb`） |
| 音訊 | Web Audio API（程式化） |
| 測試 | Vitest · Playwright |

---

## 快速開始

開發環境以 Node.js 24 為目標

```bash
npm install
npm run dev
```

開啟 Vite 印出的本機網址。遊戲需要支援 WebGL2 的瀏覽器

| 指令 | 用途 |
| --- | --- |
| `npm run dev` | 開發伺服器 |
| `npm run build` | 型別檢查與正式建置 |
| `npm run preview` | 預覽正式版 |
| `npm run typecheck` | 只做型別檢查 |
| `npm test` | Vitest 單元與模擬遊玩 |
| `npm run test:e2e` | Playwright（需先 build `dist/`） |

`dist/` 是相對路徑的靜態檔，可放到任何靜態主機或子路徑

首次跑 E2E 還要安裝 Chromium：

```bash
npx playwright install chromium
```

Playwright 綁定 Windows 的 D3D11 GPU 後端。其他系統請改 `playwright.config.ts` 的 `launchOptions.args`

---

## 操作

| 動作 | 桌面 | 手機 |
| --- | --- | --- |
| 移動／奔跑 | WASD／Shift | 左側搖桿，推到底奔跑 |
| 視角 | 滑鼠或方向鍵左右 | 在空白處滑動 |
| 拋竿 | 按住左鍵蓄力，放開拋出 | 按住「拋竿」 |
| 收線 | 按住左鍵或 Space | 按住「收線」 |
| 揚竿 | 右鍵或 Space | 「揚竿」 |
| 搏魚壓竿 | A／D | 左側搖桿 |
| 調整洩力 | Q／E | 「洩力−」「洩力＋」 |
| 互動 | F | 畫面提示按鈕 |
| 蹲下／跳躍／收竿 | C／Space／H | 尚無 |
| 起身釣魚／回駕駛座 | R | 畫面提示按鈕 |
| 開船 | W／S 油門，A／D 轉向 | 左側搖桿 |
| 水下攝影／拍照 | U／P | 畫面按鈕 |
| 圖鑑／地圖／暫停 | J／M／Esc | 右上選單 |

滑鼠沒鎖定也能轉向：移動滑鼠就會轉，移到畫面邊緣會持續轉。轉向速度可在 Esc 畫面調整

### 夜裡的碼頭

入夜後別一個人待太久。月影灣每晚都會發生，其他碼頭偶爾會。不想被嚇，可在設定關閉「夜間恐怖事件」。事件含突發畫面與尖銳音效

### 跨島

每座碼頭都有船夫老周，一趟 30 金幣；海圖（M）也能搭渡船。想自己開船，走近船按 F。小地圖上的白色三角形就是你的船

### 看懂水面

- 魚影在水面下移動，朝浮標聚集時會出現一圈圈漣漪
- 浮標輕輕抽動是試探，這時揚竿會把魚嚇跑
- 浮標被整個拖下去、畫面出現「揚竿！」才是真的咬鉤

### 搏魚要領

- 魚衝刺時不要硬收。洩力會放線保護魚線，硬收會讓鉤鬆，也可能斷線
- 魚停下或沒力時才收線
- 把竿壓向魚游動的反方向，魚會更快耗盡體力
- 魚跳出水面時要鬆開收線，否則容易脫鉤
- 線完全鬆掉太久，魚也會脫鉤

---

## 專案結構

```
tideline-fishing/
├── src/
│   ├── core/         # 數學、亂數、事件匯流排
│   ├── data/         # 魚類、裝備、任務、區域
│   ├── world/        # 地形、佈局、Rapier、船、場景物件
│   ├── ocean/        # 共用 Gerstner 參數、海洋著色器、平面反射
│   ├── weather/      # 時間、天氣、天空
│   ├── player/       # 輸入、第一人稱釣竿與手臂
│   ├── fishing/      # 拋投、咬餌、搏魚狀態機
│   ├── fishai/       # Steering、魚類狀態機、魚群
│   ├── equipment/    # 裝備數值
│   ├── economy/      # 交易、維修、消耗
│   ├── progression/  # 經驗、任務、每日挑戰、成就
│   ├── persistence/  # IndexedDB、遷移、匯出入
│   ├── audio/        # 程式化 Web Audio
│   ├── rendering/    # R3F 場景、魚模型、特效、畫質
│   ├── game/         # 主控、啟動、UI 狀態
│   └── ui/           # HUD、觸控、選單
├── tests/unit/       # Vitest 規則與世界測試
├── tests/e2e/        # Playwright 實際遊玩
├── tools/            # 資產與開發工具
├── docs/             # 資產說明、QA 報告、預覽圖
├── LICENSE
├── README.md
└── README.zh-TW.md
```

設計重點：

- 遊戲規則是可單獨測試的純函式或明確狀態機，不依賴渲染
- 同一份 1025×1025 高度場驅動地形網格、Rapier、水深與魚類 AI
- 每影格 HUD 數值透過 ref 直接更新 DOM，不經過 React 狀態

---

## 重新產生資產

```bash
npm run assets:models
npm run assets:textures
node tools/encode-ktx2.mjs
```

若 Blender 不在 `PATH`，可用環境變數 `BLENDER` 指定

---

## 文件

| | |
| --- | --- |
| 資產來源與授權 | [docs/ASSETS.md](./docs/ASSETS.md) |
| QA 報告 | [docs/QA_REPORT.md](./docs/QA_REPORT.md) |

---

## 第三方程式

應用程式原始碼是 MIT。`package.json` 依賴、Poly Haven CC0 貼圖、SIL OFL 手寫字體，以及內附 Basis 轉碼器，維持各自授權。細節見 [docs/ASSETS.md](./docs/ASSETS.md)

---

## 連結

| | |
| --- | --- |
| 遊玩 | [GitHub Pages](https://reikama414.github.io/tideline-fishing/) |
| 倉庫 | [tideline-fishing](https://github.com/ReiKama414/tideline-fishing) |
| 作者 | [ReiKama414](https://github.com/ReiKama414) |
| 作品集 | [個人網站](https://reikama414.vercel.app/) |
| 授權全文 | [LICENSE](./LICENSE) |

---

## License / 權限

**This project is released under the MIT License** — 本專案以 MIT 授權釋出，是全權保留預設之外的明確例外

Copyright (c) 2026 ReiKama414

第三方函式庫與素材維持各自授權。見 [docs/ASSETS.md](./docs/ASSETS.md)

- [GitHub](https://github.com/ReiKama414/tideline-fishing)
- [個人網站](https://reikama414.vercel.app/)
- [授權全文](./LICENSE)

---

<sub>TIDELINE · ReiKama414 · MIT License</sub>
