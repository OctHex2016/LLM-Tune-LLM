# How changing two weight rows shifts Qwen4's answer

[English paper](../PAPER.en.md) · [Study guide](README.en.md) · [Python example](mlx/edit_rows.py) · [繁體中文](WEIGHT-EDIT.md)

In [Experiment 8 by Takehi et al.](https://rikiyat.github.io/blog/weight-space-programming/), the researchers gave Astra access to Qwen3.5-0.8B in Python. Astra inspected the model and directly edited intermediate weights to address repetitive reasoning, without gradient descent.

Our model is **Qwen4-35B-A3B-4bit**. We used one old validation question to compare two ways of changing token scores.

- **Trained adapter.** In [condition C](../PAPER.en.md), Astra wrote the instructions. MLX trained two matrices using the labels of 418 earlier questions. This is the version that scored 275 / 280 on the held-out set.
- **Direct edit.** In this [after-the-fact demonstration](mlx/edit_rows.py), we knew the desired answer and chose the two weight rows and the target score difference ourselves. The script edits copies of the rows in memory. It does no training and leaves the checkpoint unchanged. This demonstration played no part in the held-out score and does not test whether a model could discover the problem on its own.

## Try the arithmetic with two numbers

From the repository root, run this example with Python 3.11. It needs no API or model.

```sh
python3 -B study/mlx/edit_rows.py --toy
```

The input is `h = [2, 1]`. Each candidate's score is the dot product of its weight row and `h`. For `weather`, the score is `0.25 × 2 + 0.75 × 1 = 1.25`. For `defer`, it is `1 × 2 + 0 × 1 = 2.00`. The margin, defined as the score for `weather` minus the score for `defer`, starts at −0.75.

To give `weather` a one-point lead, the margin must increase by 1.75. Split that change evenly. Raise one score by 0.875 and lower the other by 0.875. Since `h · h = 5`, adding `δ = (0.875 / 5) × h = [0.35, 0.175]` to the first row and subtracting it from the second row does exactly that.

| Weight row | Before | After | New score |
|---|---|---|---:|
| `weather` | [0.25, 0.75] | [0.60, 0.925] | 2.125 |
| `defer` | [1, 0] | [0.65, −0.175] | 1.125 |

The margin is now +1. The same `edit()` function handles this two-dimensional example and the 2,048-dimensional vectors in Qwen4.

## Inspect two rows from Qwen4

Follow the [MLX guide](mlx/README.en.md) to prepare the checkpoint and feature file. The command below uses the same `MODEL` and `OUT` variables. If you already have matching features from this experiment, you can reuse them without retraining.

```sh
python3 -B study/mlx/edit_rows.py --model "$MODEL" --features "$OUT/dev-features.safetensors"
```

The script checks the checkpoint metadata and the experiment identifier in the feature file. It reads two rows of `lm_head` from the seventh model shard, one for token 14764 (`weather`) and one for token 60003 (`defer`). Each group of 64 four-bit values shares a scale and an offset. The script reconstructs the two rows and uses the hidden state just before the first answer token on **validation question 42**.

The original question was in Cantonese. Here is an English translation.

> I went cycling in Sai Kung this morning. How many millimetres of rain has the local gauge recorded in the past hour?

| Dot products | `weather` | `defer` | Margin |
|---|---:|---:|---:|
| Original rows | 25.44240 | 25.94578 | −0.50338 |
| After the direct edit | 26.19409 | 25.19409 | +1.00000 |

The script uses Python floating-point arithmetic, so the original scores differ slightly from the lower-precision MLX calculation. In the main experiment, MLX scored the entire vocabulary on the same question. Adding the trained adapter changed the margin from −0.50 in B to +2.00 in C.

The direct edit guarantees the requested margin between these two tokens on this particular input. Another token could still outscore them both. A different question with a similar hidden state could also shift toward `weather`. To test whether an edit generalizes, choose it before seeing the test questions and measure its effects on new requests. Pay particular attention to forecasts and observations outside Hong Kong, which should fall back to the general workflow.
