# Reproducing 134/140 (95.7%)

[Project overview](README.en.md) · [Original article](ORIGINAL.en.md) · [Results by question](repro/reference.json) · [Questions](repro/questions.json) · [廣東話](REPRODUCE.md)

Given a request, which route should handle it? Each question has one label assigned in advance. There are 10 questions in each of 14 categories. Half the questions are in English and the other half are in Cantonese or a mix of Cantonese and English. All 140 are synthetic. The benchmark uses no real conversations, makes no connection to Octopus and runs no tools.

The original router got **134/140** right, including **69/70** in English and **65/70** in Cantonese and mixed-language requests.

![Routing accuracy reached 98.6% in English and 92.9% in Cantonese or mixed requests, for 95.7% overall.](media/score.en.svg)

## Start with an offline replay

We tested with Node.js 22.23.4. You don't need any npm packages. Clone the whole repository so you have the `repro/` directory. If you already have a copy, run the last two commands from the project root.

```sh
git clone https://github.com/OctHex2016/LLM-Tune-LLM.git
cd LLM-Tune-LLM
node reproduce.mjs
node --test
```

Look for the `all` row and the line `Changed label or path vs original`. The first tells you how many predictions match the answer key. The second counts changes to either the predicted label or the route taken to reach it. **134 correct and 0 changes** means the replay reproduced all six original mistakes too.

| How the router decided | Correct | Total | Wrong |
| --- | ---: | ---: | ---: |
| Rules, example ranking and combined ranking agreed | 68 | 68 | 0 |
| Qwen4 reviewed the request | 58 | 61 | 3 |
| An early check handed the request back to the existing workflow | 8 | 11 | 3 |
| Skipped or timed out | 0 | 0 | 0 |
| **All** | **134** | **140** | **6** |

### How does replay keep the answers out of the decision?

1. The [benchmark](repro/benchmark.mjs) checks SHA-256 hashes for the questions and examples. The decision function receives only the question text and the same simulated inventory of tools and skills for every case. The expected label `y` stays with the scorer.
2. The [router](repro/decision.mjs) splits the request into instructions, checks for actions, masks URLs and recomputes [similarities and rankings](repro/catalog.mjs). It then decides whether to request a review.
3. Whenever the router needs a model, replay checks the call order, method, model name and a hash of the actual input. It returns a recorded vector or review label only on a match. Editing a question or prompt, reordering the choices or skipping a call can stop the replay.
4. After all 140 predictions, the scorer compares them with the answer key and the [original record](repro/reference.json). It computes accuracy from `got === expected`. The stored total never enters the calculation. `defer` is a valid label. `skip` always counts as wrong. An incomplete run gets no score.

We [recorded the model outputs](repro/model-outputs.json.gz) during a fresh run on the same Mac after extracting the router from Octopus. The recording covers 145 embedding requests and 372 vectors of 1,024 dimensions each. These represent 28 descriptions, 215 examples and 129 questions that passed the initial checks. It also contains 61 labels returned by Qwen4. The file stores input fingerprints and model outputs only.

**Replay checks whether the router can recompute the result from those outputs. To see what the models would answer today, run fresh inference.**

## Run the models locally

The original machine was an Apple M5 Max with 128 GiB of unified memory, macOS 26.6.2 and oMLX app 0.8.6rc1. You can run the offline replay on other hardware.

| Role | Model ID | Settings |
| --- | --- | --- |
| Text embeddings | `bge-m3-mlx-fp16` | 1,024 dimensions, up to 16 texts per indexing batch, one query at a time |
| Review | `Qwen4-35B-A3B-4bit` | Temperature 0, up to 16 tokens, thinking disabled, stop at newline |

1. Load both models in oMLX on your Mac using the exact IDs above. The program connects only to `http://127.0.0.1:6543` and uses `/v1/models/status`, `/v1/embeddings` and `/v1/chat/completions`. It has no commands to download, switch or unload models.
2. If your service requires authentication, set `OMLX_API_KEY` privately in your local shell environment. Keep it out of the repository and command-line arguments. The program does not read your oMLX configuration file.
3. Wait until the Mac is idle and run the following command from the project root. The standalone program cannot tell what other applications are working on.

```sh
node reproduce.mjs --local
```

`--local` bypasses the recorded outputs. It checks memory pressure on the Mac and verifies that both models are loaded, then processes one question at a time. Each question has a 12-second budget, with a 300 ms timeout for the query embedding and a 4-second timeout for review. The program waits about 150 ms between questions. Model versions, quantization, prompt templates, service load and timeouts can all affect the result. To save your run, add `--record my-run.json.gz`. The program refuses to overwrite an existing file.

In our fresh run, the standalone router reproduced the original label and decision path for all 140 questions. These questions are now public. If you use them to refine the rules, set aside a fresh batch for evaluation.

<details>
<summary>Check local file versions with SHA-256</summary>

These fingerprints identify the configuration and tokenizer files used in the experiment. They can help diagnose version differences but do not cover all model weights. Model files are excluded from the repository.

| Model | File | SHA-256 |
| --- | --- | --- |
| BGE-M3 | config.json | `2f0b6a5c00cf8653f67d93dd611b119f57e9199f876e137de63090dab4dfb426` |
| BGE-M3 | tokenizer.json | `5df1f55d60c9705a501ab9a75550728625740741fe4be308dac4806c16b7d51d` |
| Qwen4 | config.json | `437067504388d4462cf21df0ca2f9efea7109512146956791e0e3feeab4f50db` |
| Qwen4 | tokenizer.json | `acfb8b5f1aefe5b6705cb33f4bd82e0525efcd6c26658f26a15397696983262e` |
| Qwen4 | tokenizer_config.json | `316eca8075beddb07a7b31357de252d0a208b9e550d44ec723459e46c8dafda9` |

</details>

## Inspect the six mistakes

```sh
node reproduce.mjs --case 42
node reproduce.mjs --all
```

`--case` runs the whole batch and displays the selected question. Numbers start at 1 and follow the order in [questions.json](repro/questions.json). The default output lists mistakes and changes. Use `--all` to see every prediction.

The descriptions below summarize the original requests in English. Replay always uses the original wording.

| Case | Request | Expected | Predicted | Decision point |
| ---: | --- | --- | --- | --- |
| 10 | Summarize only the supplied URL, without searching the news | link | defer | Review |
| 24 | Create a spreadsheet with an automatic total | xlsx | defer | Possible action |
| 42 | Make a utility bill sheet with one row per month | xlsx | defer | Possible action |
| 100 | Explain tool parameters and skill triggers | both | skills | Review |
| 105 | Find both the MCP and skills menus | both | tools | Review |
| 125 | Create a blank spreadsheet for a three-day workshop | xlsx | defer | Possible action |

For case 42, start with `assessRouteAction` in the [action check](repro/intent.mjs). When it detects `possible_action`, the router hands the request back to the existing workflow. The check aims to prevent automatic execution. Here it mistook a description of the spreadsheet layout for a recurring task.

## Which program should I use?

- **To reproduce 95.7%**, use [reproduce.mjs](reproduce.mjs). It preserves the original synthetic questions, examples, candidate order, prompts and scoring weights. Only the classification functions were extracted. The release excludes the Agent runtime, production workspace, database and approval permissions.
- **To try new weights or questions**, use [demo.mjs](demo.mjs) and the [simplified guide](GUIDE.en.md). That version scored 127/140. Its vocabulary and rules differ from the original, so the score gap cannot be attributed to any one change.
- **To follow the next experiments**, see [the two Cantonese evaluations](tuning/README.en.md).

For `reproduce.mjs`, exit code `0` means all labels and paths matched the original run with no skips. Code `1` indicates a difference or a skipped question. Code `2` means the environment, files, input or service prevented the run from finishing.
