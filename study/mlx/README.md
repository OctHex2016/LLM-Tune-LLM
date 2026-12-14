# 在本機重做輸出層微調

[English](README.en.md)

只想核對論文中的數字，請在儲存庫根目錄執行 `node study/replay.mjs`。這條命令只用 Node.js 22 和公開的逐題輸出。以下步驟則會從本機模型重新提取特徵、訓練權重和作答。兩種方式都沿用 [Astra 寫好的指引](../astra.json)，毋須再次向老師模型發出請求。

## 先核對輸入

```sh
node study/mlx/dataset.mjs info
python3 -B study/mlx/run.py --check
```

這兩步只需 Node.js 22 及 Python 3.11 標準庫。[分題程式](dataset.mjs)從前兩批 560 題中剔除兩條與示範重複的題目，按類別及題目 SHA-256 排序，每類取首 10 題做驗證。輸出應為 418 條訓練題、140 條驗證題和 280 條新題。把 `info` 換成 `dev` 可查看訓練及驗證資料，換成 `infer` 可查看兩份提示詞下的逐題輸入。B 和 C 共用同一輸入。

`--check` 會核對 [實驗的輸入指紋](../fingerprints.json)。當中的原始程式指紋來自當時的實驗環境。這裏是整理過的獨立版本，另將本次執行的程式指紋寫入新目錄的 `replication.json`。

## 用已備妥的模型重新訓練

原實驗在 Apple Silicon 上執行，使用相容的 oMLX Python 環境，當中包含 MLX、MLX-VLM、Transformers 及 oMLX 的 Qwen4 相容層。[執行程式](worker.py)用到 `configure_qwen4_exp_runtime` 與 `_force_qwen4_exp_sanitize_on_load` 兩個特定介面。請選用提供這兩個介面的 Python 解譯器。單裝 MLX 未必有這些介面。

先備妥 `mlx-community/Qwen4-35B-A3B-4bit` 的完整本機目錄。以下路徑為示例，請按環境替換。若 Python 環境已啟用，可將 `PY` 設成 `python3`。工作目錄須在儲存庫及模型目錄以外，並且尚未建立。

```sh
PY="/path/to/compatible/python3"
MODEL="/path/to/Qwen4-35B-A3B-4bit"
OUT="$HOME/qwen4-head-run-01"

"$PY" -B study/mlx/run.py --check --model "$MODEL"
"$PY" -B study/mlx/run.py --model "$MODEL" --out "$OUT"
node study/replay.mjs --run "$OUT" --mistakes
```

第一行檢查命令只核對模型設定、權重索引、分詞器、對話模板及七個分片是否齊備，沒有逐一雜湊大型權重分片。第二行執行命令直接讀取本機檔案並使用統一記憶體，無須另啟模型伺服器。請在記憶體充裕時執行。第三行可再次核對這次新跑的結果，包括每一條錯題。

## 每個階段留下甚麼

| 階段 | 新目錄內的檔案 | 用途 |
|---|---|---|
| 提取特徵 | `dev-features.safetensors` | 保存每個答案 token 及終止符號之前的隱藏向量，共 925 個訓練位置及 310 個驗證位置。 |
| 訓練 | `astra-head-r4.safetensors`、`fit.json` | 凍結 4-bit 輸出層，依照[訓練設定](../plan.json)學習兩個矩陣，以六輪中驗證集平均 token 交叉熵最低的一輪作準。 |
| 個案檢查 | `rain.json` | 舊驗證集第 42 題的首個 token。記錄 B、C 對 `weather` 和 `defer` 的分數及全詞表最高分的 token。 |
| 盲測 | `raw-results.jsonl` | A、B、C 的逐題輸出及輸入指紋。所有未知標籤及超出長度限制的結果都計錯。 |

原實驗在驗證集第 42 題中，`weather` 的分數由 25.50 升至 32.25，`defer` 由 26.00 升至 30.25。這些是原始分數，並非機率。新訓練的結果會受模型版本、運算核心及數值精度影響。請以新目錄的紀錄為準。所有新權重獨立保存，原本的模型分片維持不變。
