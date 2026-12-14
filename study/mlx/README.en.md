# Reproduce output-layer fine-tuning with MLX

[Study guide](../README.en.md) · [English paper](../../PAPER.en.md) · [Two-row weight edit](../WEIGHT-EDIT.en.md) · [繁體中文](README.md)

To check the paper's arithmetic, run `node study/replay.mjs` from the repository root. This uses Node.js 22 and the published predictions. To extract features from a local model, train a new adapter and generate predictions, follow the steps below. Both paths use [Astra's saved instructions](../astra.json) without contacting the teacher model.

## Verify the inputs

Run all commands from the repository root. These first two checks need only Node.js 22 and the Python 3.11 standard library.

```sh
node study/mlx/dataset.mjs info
python3 -B study/mlx/run.py --check
```

The [dataset script](dataset.mjs) begins with 560 earlier questions. It excludes two that overlap with the examples in the prompt, groups the rest by class, then sorts each group by the SHA-256 hash of the original question. The first ten questions per class go to validation. Expect **418 training questions, 140 validation questions and 280 held-out questions**.

Replace `info` with `dev` to see the training and validation prompts with labels, or with `infer` to inspect the two prompts for each held-out question. B and C share a prompt. The original prompts remain in Cantonese.

The `--check` command verifies the [input hashes](../fingerprints.json). The script hashes in that manifest document the original experiment. When you start a new run, the standalone runner records the hashes of its own scripts in `replication.json` in the new output directory.

## Run the experiment with a local checkpoint

The original experiment ran on Apple silicon in an oMLX Python environment with MLX, MLX-VLM, Transformers and the oMLX compatibility layer for Qwen4. The [worker](worker.py) relies on two specific interfaces, `configure_qwen4_exp_runtime` and `_force_qwen4_exp_sanitize_on_load`. Use a Python interpreter that provides both. Installing MLX alone does not supply the oMLX compatibility layer.

Prepare a complete local copy of `mlx-community/Qwen4-35B-A3B-4bit`. Replace the example paths below with your own. If you have already activated the compatible environment, you can set `PY=python3`. Choose a **new directory** outside both the repository and the checkpoint directory. The runner creates it and refuses to reuse an existing one.

```sh
PY="/path/to/compatible/python3"
MODEL="/path/to/Qwen4-35B-A3B-4bit"
OUT="$HOME/qwen4-head-run-01"

"$PY" -B study/mlx/run.py --check --model "$MODEL"
"$PY" -B study/mlx/run.py --model "$MODEL" --out "$OUT"
node study/replay.mjs --run "$OUT" --mistakes
```

1. The checkpoint check verifies the hashes of the model configuration, weight index, tokenizer and chat template. It checks that all seven weight shards exist without hashing the large shards individually.
2. The full run reads local files directly and uses unified memory. Choose a time when enough memory is available. No separate model server is needed. The runner launches feature extraction, training and inference in separate processes, then scores the predictions.
3. The final command scores the new run again and shows every question missed by at least one condition.

## Files in the new run directory

| Stage | File | Contents |
|---|---|---|
| Setup | `replication.json` | Original experiment identifier and hashes of the scripts used for this run. |
| Feature extraction | `dev-features.safetensors` | Hidden states preceding each answer token and end marker, covering 925 training positions and 310 validation positions. |
| Training | `astra-head-r4.safetensors`, `fit.json` | The two learned matrices and the training log. The 4-bit output layer stays frozen. The [training plan](../plan.json) selects the epoch with the lowest mean validation cross-entropy per answer token across six epochs. |
| Case study | `rain.json` | Scores for `weather` and `defer` and the top token across the full vocabulary for B and C at the first output position of validation question 42. |
| Held-out evaluation | `raw-results.jsonl` | Predictions for A, B and C and a hash of each question's paired inputs. Unknown labels and generations that hit the token limit count as errors. |

On validation question 42, the trained adapter raised the `weather` score from 25.50 to 32.25 and the `defer` score from 26.00 to 30.25. These are raw token scores (logits). See the [weight-editing example](../WEIGHT-EDIT.en.md) for an English translation of the Cantonese question and a separate direct edit on the same input.

Model versions, numerical precision and compute kernels can affect the result. Use your own run directory for comparisons. The adapter is saved separately, and the original model shards stay unchanged.
