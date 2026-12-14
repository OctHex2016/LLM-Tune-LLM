# Three ways to route the same 280 Cantonese requests

[Paper](../PAPER.en.md) · [PDF](../output/pdf/cantonese-routing.en.pdf) · [Run the MLX experiment](mlx/README.en.md) · [Edit two weight rows](WEIGHT-EDIT.en.md) · [繁體中文](README.md)

**Qwen4-35B-A3B-4bit** classified the same 280 synthetic Cantonese requests in all three conditions. It chose one of 14 labels per request. No tools ran. Qwen3.5-0.8B appears only in a separate study cited in the paper.

| Condition | Who wrote the routing instructions? | Output layer | Correct |
|---|---|---|---:|
| A | [Qwen4](../tuning/revised.json) | Frozen | 260 / 280 |
| B | [GPT-6.3 Astra](astra.json) | Frozen | 270 / 280 |
| C | Same instructions as B | Frozen base with a rank-4 LoRA adapter | 275 / 280 |

Both versions with Astra’s instructions passed the 95% target on these questions. Adding the adapter corrected six errors and introduced one. The [paper](../PAPER.en.md) explains why that difference is too small to establish an advantage on new questions.

All three conditions used the same three examples. The questions and instructions in the data files remain in Cantonese so that replay can verify the original prompts.

## Check the scores without downloading a model

Run these commands from the repository root with Node.js 22. No npm packages are required.

```sh
node study/replay.mjs
node study/replay.mjs --mistakes
node study/analysis.mjs
node --test --test-concurrency=1
```

1. Recalculate all three scores from [test set A](fresh-a.json), [test set B](fresh-b.json) and the [recorded outputs](raw-results.jsonl). Each condition answered both sets.
2. List every question that at least one condition missed.
3. Check how scores change if the scorer accepts bold labels. The analysis also reports the counts used to calculate weather precision and lists the categories with perfect scores in all three conditions.
4. Run the test suite.

Use `node study/replay.mjs --json` to reproduce [scores.json](scores.json). Run `node study/figures.mjs` to regenerate both paper figures in English and Chinese and the two English charts for the earlier 280-question tests.

### What replay verifies

Each line of the recording contains a question ID and three predictions. The script rebuilds the data split, examples and prompts from the source questions, checks the [SHA-256 hashes](fingerprints.json), then scores the text in each `prediction` field. The `qhash` field covers the two prompts for that question. C receives the same prompt as B.

B returned `**both**` on question 20 and `**tools**` on question 29. Both labels were correct inside the Markdown, but the primary scorer requires an exact match. It recorded both as `skip` and counted them as errors. Removing only the outer bold markers in a separate analysis raises B to 272 / 280. C still scores 275 / 280.

## Train a new adapter and generate predictions

Follow the [MLX instructions](mlx/README.en.md) to supply a local checkpoint and compatible Python environment. The runner extracts features, trains on 418 earlier questions, selects a checkpoint using 140 validation questions, and evaluates all three conditions on the 280 held-out questions. The [experiment settings](plan.json) and [Astra's instructions](astra.json) are included. There is no need to contact Astra. The repository excludes the model weights, hidden states and trained adapter. You supply the base model, and the run generates the hidden states and adapter locally.

The original [training log](fit.json) records the validation losses, selected epoch and adapter hash. Before publication, we repeated training from the saved features. The metrics for all six epochs and the adapter's SHA-256 hash matched exactly. A local resource check stopped a separate attempt to extract features and regenerate all predictions, so we did not complete a second end-to-end run. Offline replay verifies the scoring of the recorded answers.

The public runner omits paths and checks specific to the original workspace. The original script hashes remain in the manifest for provenance. The questions, prompts and recorded outputs retain their original hashes.

## Why does the earlier study also report 96.43%?

The [earlier experiment](../README.en.md) scored 270 / 280 on a different set of questions. Run `node confirm.mjs` to replay that study. Condition B in the present study happened to get the same score on the two new sets. Run `node study/replay.mjs` to check this result.

These public questions can now serve as regression tests. If you use the errors to revise the model or its instructions, evaluate the revision on fresh questions.
