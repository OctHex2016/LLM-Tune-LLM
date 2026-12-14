# 同一批 280 題，三種做法

[English](README.en.md) · [論文](../PAPER.md) · [PDF](../output/pdf/cantonese-routing.pdf) · [訓練程式](mlx/README.md) · [直接修改權重示範](WEIGHT-EDIT.md)

三組均由 **Qwen4-35B-A3B-4bit** 分類。每條問題只揀一個標籤，冇執行任何工具。Qwen3.5-0.8B 只出現喺論文引用嘅另一項研究。

| 組別 | 分類指引 | 輸出層 | 答啱 |
|---|---|---|---:|
| A | [Qwen4](../tuning/revised.json) | 固定 | 260 / 280 |
| B | [GPT-6.3 Astra](astra.json) | 固定 | 270 / 280 |
| C | 同 B | 加入 rank 4 LoRA | 275 / 280 |

### 唔使下載模型，點樣核對？

用 Node.js 22，喺儲存庫根目錄執行。唔需要安裝 npm 套件。

```sh
node study/replay.mjs
node study/replay.mjs --mistakes
node study/analysis.mjs
node --test --test-concurrency=1
```

第一行用[甲卷](fresh-a.json)、[乙卷](fresh-b.json)同[逐題輸出](raw-results.jsonl)重算三組成績。第二行列出至少有一組答錯嘅題目。第三行計算格式放寬後嘅差異、天氣精確率所需嘅分子分母，以及各組完全答啱嘅類別。最後一行跑測試。要輸出同[原有分數](scores.json)相同嘅 JSON，用 `node study/replay.mjs --json`。兩張圖表可用 `node study/figures.mjs` 重新產生。

每行紀錄有一個題號同三份預測。程式會由舊題重建資料分割、固定示範同提示詞，核對 [SHA-256 指紋](fingerprints.json)，再由 `prediction` 欄重新判斷對錯。欄位 `qhash` 係同一題兩份輸入（A、B）嘅雜湊，C 沿用 B。兩個結果都係 `skip` 嘅無效標籤出自 B 組第 20 及 29 題，原文分別係 `**both**` 同 `**tools**`。評分採用嚴格規則，另報忽略外層粗體嘅敏感度分析。

### 要由頭訓練，仲差啲咩？

跟 [MLX 說明](mlx/README.md) 準備相容嘅本機模型同 Python 環境。程式會重新抽取特徵，根據 [設定](plan.json) 用 418 條舊題訓練，140 條舊題揀版本，再跑新卷。Astra 改好嘅指引已經收錄，毋須再發送問題畀 Astra。原有權重、適配器同隱藏向量均未隨儲存庫發佈。

原實驗嘅 [fit.json](fit.json) 保留驗證誤差、選中嘅輪次同當次適配器指紋。發佈前用同一份已儲存特徵重跑訓練，六輪數值同適配器 SHA-256 完全相同。由頭抽取特徵及重新生成全部答案嗰次核對因本機資源檢查中止，未完成第二次端到端推理。公開版已移除原本工作環境嘅路徑同狀態檢查，因此原始程式指紋只用作歷史紀錄。重播使用嘅題目、提示詞同輸出資料保留原來嘅指紋。

### 點解上一批都係 96.43%？

[上一篇](../README.md)嘅 270 / 280 來自 `node confirm.mjs`，用嘅係另一批題。今次 `node study/replay.mjs` 用兩份新卷，B 組剛好亦係 270 / 280。兩者唔可以當成同一輪成績。今次新卷公開之後可以用嚟做回歸測試。若按呢批錯例再改模型，就要用另一批未見過嘅問題衡量改善。
