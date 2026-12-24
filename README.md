# Dominion Battle（Hex Dominion）

20 社團即時六角格領地戰網頁遊戲，附管理員地圖編輯器。

## 功能
- 20 社團即時領地爭奪（建築物、道路、社團大廳、英靈殿）
- 外交關係：本社團 / 盟友 / 中立 / 敵對（4×4 攻擊矩陣）
- 戰術指令：獵影 / 破陣 / 鐵壁 / 成員 / 集中 進攻與回防
- 英靈殿路線指令：以建築物總量最少 / 總血量最低的路線進攻
- AI 玩家：路線截斷時突圍回出生點、戰力差距 >40% 撤退、血清與重生
- 管理員編輯器、AI 觀戰 / 單人模式

## 技術
React 19 · TypeScript · Vite · Tailwind CSS v4 · Zustand · Canvas 2D · Vitest  
遊戲引擎（`src/engine/`）為純 TypeScript，不依賴 DOM。

## 開發
```bash
npm install
npm run dev     # 開發伺服器
npm test        # 單元測試
npm run build   # 正式建置
```
