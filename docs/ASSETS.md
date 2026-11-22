# 資產來源與授權

專案中沒有任何來源或授權不明的資產。

## 第三方貼圖（Poly Haven，CC0）

CC0 為公眾領域授權：可重新散布，不需署名。下表仍列出作者以示尊重。

| 檔案 | 來源 | 作者 | 授權 | 可重新散布 | 需署名 |
|---|---|---|---|---|---|
| `sand_albedo`、`sand_normal` | https://polyhaven.com/a/coast_sand_01 | Rob Tuytel | CC0 1.0 | 是 | 否 |
| `rock_albedo`、`rock_normal` | https://polyhaven.com/a/cliff_side | James Ray Cock、Jenelle van Heerden、Dario Barresi | CC0 1.0 | 是 | 否 |
| `grass_albedo`、`grass_normal` | https://polyhaven.com/a/aerial_grass_rock | Rob Tuytel | CC0 1.0 | 是 | 否 |
| `wood_albedo`、`wood_normal` | https://polyhaven.com/a/brown_planks_05 | Rob Tuytel | CC0 1.0 | 是 | 否 |

檔案位於 `public/assets/textures/`，由 `tools/fetch-textures.mjs` 下載，每張的原始網址記錄在同資料夾的 `manifest.json`。
每張貼圖有兩個版本：WebP（相容備援）和 KTX2（Basis Universal，由 `tools/encode-ktx2.mjs` 產生）。

## 第三方字體

| 檔案 | 來源 | 作者 | 授權 | 可重新散布 | 需署名 |
|---|---|---|---|---|---|
| `public/assets/fonts/tideline-hand-{500,700}.woff2` | 清松手寫體 1（https://github.com/max32002/JasonHandWritingFonts），依遊戲實際用字裁切 | 余清松；Max 補字版 | SIL OFL 1.1，全文在同資料夾 `OFL.txt` | 是 | 需保留授權檔 |

新增介面文字後要重新裁切，否則新字會退回系統字體：

```bash
python tools/subset-font.py JasonHandwriting1-Medium.ttf JasonHandwriting1-SemiBold.ttf
```

TIDELINE 標誌不是字體，是 `src/ui/Logo.tsx` 手繪的向量筆畫。

## 專案原創資產

以下全部由本專案的程式碼生成，沒有使用外部模型或素材。

| 資產 | 生成方式 | 位置 |
|---|---|---|
| 手臂、捲線器、船、燈塔、釣具店、NPC、鬼魂、碼頭、燈柱、救生圈、木箱、木桶、繩圈、浮標、海鷗 | Blender 5.2 headless 腳本 | `tools/blender/build_assets.py` → `public/assets/models/hero.glb` |
| 岩石、棕櫚、松樹、灌木、草、珊瑚（5 種）、海帶、海草，含 LOD | 同上 | 同上 → `public/assets/models/nature.glb` |
| 34 種魚的網格與花紋 | 執行時參數化放樣與 Canvas 繪製 | `src/rendering/fishModel.ts` |
| 釣竿、魚線、浮標 | 執行時生成 | `src/player/RodRig.ts` |
| 海洋、天空、雲、遠山、雨、水花、光束 | GLSL 著色器與程式化幾何 | `src/ocean/`、`src/weather/`、`src/rendering/Effects.ts` |
| 全部音效與環境音 | Web Audio API 即時合成，沒有音訊檔 | `src/audio/AudioEngine.ts` |
| 應用程式圖示 | 手寫 SVG | `public/icons/` |

重新產生模型：

```bash
npm run assets:models
```

Blender 路徑可用環境變數 `BLENDER` 指定。

## 內附的函式庫檔案

| 檔案 | 來源 | 授權 |
|---|---|---|
| `public/assets/basis/basis_transcoder.{js,wasm}` | three.js 內附的 Basis Universal 轉碼器 | Apache-2.0 |

## 魚種名稱

真實魚種使用通用的中英文名稱。月鱗魣、幽光鰩、潮汐之王與燈籠魚的設定為本作原創，其中前三者在遊戲內標示為原創魚種。

## 已知的資產缺口

- NPC 是固定姿勢的網格，只有呼吸、重心晃動和轉身，沒有走路與手勢動畫。
- 手臂是兩組固定姿勢的網格，沒有骨架。不同釣魚動作靠整隻手臂移動與旋轉表現，手指不會獨立動作。
- 展示魚類時，魚吊在魚線上，手沒有實際抓著魚。
- 魚類使用程式化紋理，遠看與近看都自然，但特寫的鱗片細節不如手繪貼圖或掃描模型。
- 燈塔與屋舍以頂點色為主；碼頭和釣具店牆板使用實際的木紋 PBR 貼圖。
