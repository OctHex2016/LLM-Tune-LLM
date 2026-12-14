# Let Qwen4 suggest ranking weights, then test its choice

[Project overview](README.en.md) · [Original article](ORIGINAL.en.md) · [Scoring formula](rank.mjs) · [Review options](router.mjs) · [Local model client](local-model.mjs) · [廣東話](GUIDE.md)

> This guide uses the simplified `demo.mjs`, which scored 127/140. To run the original router that scored 134/140, follow the [reproduction guide](REPRODUCE.en.md).

The same local model has two jobs. During tuning, it sees a summary of earlier mistakes and suggests how much weight to give descriptions and examples. During classification, it chooses from a short list of labels when the rules and rankings disagree.

The only weights you change here are numbers in the ranking formula. The model parameters stay fixed. The program prints labels and scores. It cannot open a web page, schedule a reminder, create a file or approve an action.

## 1. Try the scoring formula offline

You need Node.js 22. There are no npm packages to install.

```sh
git clone https://github.com/OctHex2016/LLM-Tune-LLM.git
cd LLM-Tune-LLM
node --test
node demo.mjs
node demo.mjs --question "幫我整張 Excel 表，每個月一行。"
```

The last request translates to “Make me an Excel sheet, one row per month.” Keep the Cantonese wording to reproduce the example. You should see `{ path: 'guard', label: 'defer' }`. The router makes the same mistake as in the opening story of the article. Even with `--weight 0.8`, the action check intervenes before the ranking can decide. This rule is a teaching example. It cannot enforce production permissions.

Without `--local`, the demo works entirely offline. It estimates similarity by comparing pairs of adjacent characters. Try changing the weights while keeping the synthetic questions fixed.

```sh
node demo.mjs --weight 0.2
node demo.mjs --weight 0.5
node demo.mjs --weight 0.8
node demo.mjs --tune
```

`--weight` sets the share of the score that comes from the description. A value of 0.2 gives descriptions 20% and examples 80%. Within the example score, the three closest matches get 50%, 30% and 20%, in that order. In offline mode, `--tune` compares three settings directly without consulting a model.

## 2. Use models already loaded on your Mac

We used oMLX on a Mac. The client connects only to `http://127.0.0.1:6543/v1`. The `/models/status` endpoint must report both models as loaded, and the service must support `/embeddings` and `/chat/completions`.

| Task | Model ID used in this run |
| --- | --- |
| Embed text for similarity scoring | `bge-m3-mlx-fp16` |
| Suggest weights and review disputed cases | `Qwen4-35B-A3B-4bit` |

If the local service requires authentication, set `OMLX_API_KEY` in your shell environment. Keep it out of source files, Git and command-line arguments. The program never downloads models or falls back to a cloud service. It stops if a model is missing, the connection fails or the response is incomplete. Wait until your Mac is idle. The standalone demo cannot see how busy your other applications are.

```sh
node demo.mjs --local --tune
node demo.mjs --local --tune --wide
node demo.mjs --local --mistakes
node demo.mjs --local --question "工具同埋技能喺邊度睇？"
```

The last request translates to “Where can I find the tools and skills?”

- `--tune` selects weights using [28 development questions](data/dev.json). The default is 50/50. To set the weight by hand, use `--weight` instead. The two options are mutually exclusive.
- `--wide` gives the reviewer more choices and full bilingual descriptions. Explicit requests for tool or skill help still have a limited menu. The default groups related categories and uses short descriptions.
- `--mistakes` prints each missed question's number, language, decision path, prediction and expected label. Numbers start at 1 and follow the [140 test questions](data/test.json) in file order.
- `--question` tries a single request. Use fictional details. In local mode the model service receives the request and may keep logs.

## 3. How does the program check Qwen4's suggestion?

The [ranker](rank.mjs) starts with a 50/50 split and counts the development questions it gets wrong. Among those misses, it counts how many it could recover with examples alone and how many with descriptions alone.

Qwen4 receives just those counts. It picks one of three settings. The program then scores all three independently on the development set.

| Setting | Description weight | Example weight | Correct in this run |
| --- | ---: | ---: | ---: |
| `examples` | 20% | 80% | 28/28 |
| `balanced` | 50% | 50% | 28/28 |
| `descriptions` | 80% | 20% | 26/28 |

**The program accepts a proposed change only if it beats the current setting. Ties keep the default.** Qwen4 suggested `balanced`, so the split stayed at 50/50.

The test file opens only after the weights are fixed. The model never sees the answer key. If the rule, the example ranking and the combined ranking agree, with no tie or sign that the user changed their mind, the router records the choice directly. Qwen4 gets one chance to review each remaining eligible question. An invalid label counts as a miss without a retry. A connection failure stops the run without a partial score.

## 4. What did we measure?

| Public demo | English | Cantonese or mixed | Overall |
| --- | ---: | ---: | ---: |
| Offline character pairs | 37/70 | 53/70 | 90/140 (64.3%) |
| BGE-M3 + Qwen4, wider menu | 64/70 | 59/70 | 123/140 (87.9%) |
| BGE-M3 + Qwen4, narrower menu and shorter descriptions | 66/70 | 61/70 | 127/140 (90.7%) |

In the last run, the rules and rankings agreed on 72 questions. The model reviewed 63, and the action check handed 5 back to the existing workflow. The wider menu produced two invalid responses, both scored as misses. The two model runs reused the same questions and changed both the menu and the descriptions. They count as a comparison on one set of questions. Model versions and service settings can affect your results.

The 134/140 in the [original article](ORIGINAL.en.md) came from a separate evaluation of the Octopus prototype. You can [replay that router](REPRODUCE.en.md) too. The `demo.mjs` results above use simpler rules, generic tool names and synthetic requests. The demo excludes the Agent, its permissions system and production conversations.

## 5. Use your own questions

1. Inspect the 14 categories, 28 descriptions and 215 sample requests in [catalog.json](data/catalog.json). Keep at least four distinct examples per category so the ranker can exclude an exact match and still select three neighbors.
2. Replace the development and test sets with your own synthetic requests. Store the question in `q`, the correct label in `y` and, for test questions, the language in `lang`. The [data tests](test/routing.test.mjs) check counts, categories and duplicates. Update these checks if you change the size of the dataset.
3. Select the weights using the development set. Evaluate the final choice on questions you have never inspected. If you look at mistakes and adjust the rules, keep the old questions for regression tests and prepare another fresh set for evaluation.

For an example of how to set aside fresh questions, see [the two Cantonese evaluations](tuning/README.en.md).
