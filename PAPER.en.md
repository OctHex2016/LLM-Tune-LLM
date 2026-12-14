# Prompt Rewriting and Output-Layer Adaptation for Cantonese Task Routing

**A paired comparison of three Qwen4 configurations on 280 synthetic requests**

OctHex2016 · LLM Tune LLM · 14 December 2026 · Technical report v1.0 · English edition · Not peer reviewed

[Download PDF](output/pdf/cantonese-routing.en.pdf) · [Data and code](study/README.en.md) · [Tutorial](README.en.md) · [繁體中文](PAPER.md)

## Abstract

How much does rewriting a routing guide improve a local language model’s decisions? How much more does it gain from training its output layer? We asked Qwen4-35B-A3B-4bit to assign one of 14 labels to each of 280 new Cantonese requests. With its own guide, Qwen4 classified 260 correctly (92.86%). A guide rewritten by GPT-6.3 Astra raised that count to 270 (96.43%). Current weather observations in Hong Kong accounted for nine of the ten net gains. With the revised guide and a low-rank adapter trained on 418 earlier requests, Qwen4 classified 275 correctly (98.21%).

The adapter corrected six errors and introduced one (two-sided exact McNemar test, *p* = 0.125). Two corrections affected only the formatting of the label. Both configurations using Astra’s guide met the 95% target. Whether the adapter consistently improves on that guide alone remains an open question.

**Keywords**  Cantonese NLP, task routing, prompt optimization, low-rank adaptation, paired evaluation

![Routing accuracy and 95% Wilson intervals for the three configurations at 92.86%, 96.43% and 98.21%.](media/routing-accuracy.en.svg)

*Figure 1. Each point shows accuracy on the same 280 requests. Bars show 95% Wilson intervals. The dashed line marks the prespecified target. The axis starts at 88%. Table 3 compares outcomes on individual requests.*

## 1. Research question

“How much rain fell in Tuen Mun in the past hour?” and “How windy will it be on Tap Mun over the next three days?” both concern weather. The local observations tool can answer the first. The second requires a forecast, so the router should return it to the general workflow. A router that selects the weather tool more often could make more correct assignments and more mistakes. We examine both, with particular attention to requests outside the tool’s scope. All examples here are translated from Cantonese.

<!-- page -->

## 2. Related work and study design

### 2.1. Who wrote the guide and who updated the weights?

In Optimization by PROmpting (OPRO), Yang et al. give a language model a goal in plain language, earlier proposals and their scores. The model proposes candidates for the next round [1]. We borrowed the idea of using past errors to improve instructions. Qwen4 drafted several sets of label descriptions from earlier mistakes. A script selected the best draft on development data. GPT-6.3 Astra then read the existing guide and published errors and wrote a new description for each of the 14 labels. We defined the labels, tool capabilities, output format and scoring rules.

Fan et al. study how models can reason about and directly rewrite their own weights [2]. In our experiment, Astra supplied text. The labels for training came from earlier answer keys. MLX used gradients to update two small matrices locally. This division of work lets us measure what training adds once the guide is fixed.

### 2.2. Three paired conditions

| Run | Source of label descriptions | Examples | Output layer |
|:---|:---|:---|:---|
| A | [Qwen4’s own guide](tuning/revised.json) | Three fixed examples | Original quantized weights |
| B | [Astra’s rewrite](study/astra.json) | Same as A | Same as A |
| C | Same as B | Same as A | Original weights + rank-4 adapter |

*Table 1. The same local Qwen4 model classified every request. The examples covered a joint tools and skills query, returning a request to the general workflow, and editing a spreadsheet. Astra played no role at inference time.*

Guide A left an overlap between “current weather” and “queries requiring live data.” Guide B explicitly included recent rainfall, UV readings and other local measurements across Hong Kong. It assigned forecasts to `defer`. The cached prompt prefix was 431 tokens in A and 516 in B. The guides differed in wording, length and the errors available to each author. This comparison tells us how these two guides performed, without isolating the effect of the author. B and C used identical inputs.

### 2.3. Data split and scope of the blind test

We started with 560 requests from two earlier sets. Two duplicated prompt examples. After removing them, we sorted the remaining requests within each class by the SHA-256 hash of the original text. The first ten per class formed the validation set (140). The other 418 formed the training set. Both sets had informed prompt development, so we used validation only to select the training epoch.

Two AI assistants working separately each wrote 140 new Cantonese requests and their expected labels, ten per class. Both received the same class definitions. Neither was given the new guide. We checked for duplicates after normalizing Unicode, letter case and URLs and removing punctuation and spaces. We recorded hashes of the questions and settings before testing. The model saw only the guide, fixed examples and request. We held the new questions out of prompt revision, training and epoch selection.

<!-- page -->

## 3. Low-rank adaptation of a frozen model

### 3.1. Updating the vocabulary projection

We applied low-rank adaptation (LoRA) [3] to the output layer (`lm_head`) of a 4-bit model [4]. The base model uses affine quantization in groups of 64 values. We trained two additional matrices at the output and kept every original parameter fixed, including the attention layers. The original QLoRA method uses NF4 quantization and adapts multiple layers.

Let *h* be the 2,048-dimensional row vector immediately before the next token prediction and *z₀* the original vector of vocabulary scores. The adapter adjusts the scores as follows.

**z = z₀ + (α / r) hUV**　　　 (1)

The matrices *U* and *V* have dimensions 2,048 × 4 and 4 × 248,320, respectively. We set rank *r* = 4 and α = 8. We initialized *U* with random normal values and *V* with zeros, so the initial correction was zero. The two matrices contain 1,001,472 FP32 parameters. The adapter file occupies 4,006,237 bytes (3.82 MiB) including the header. Inference still requires the base Qwen4 model.

The adapter can raise the score of a weather label for one request and lower it for another. The direction and size of the change depend on the hidden vector. Section 6 shows the calculation for a rainfall query.

### 3.2. Training and epoch selection

With the base model frozen, we cached each hidden vector once, immediately before each answer token and the end-of-sequence token. For multi-token labels we supplied the correct preceding tokens during training. We minimized mean cross-entropy over the full vocabulary. The 418 training requests yielded 925 target tokens and the 140 validation requests yielded 310. We used Adam with a learning rate of 0.0003, batches of up to 32 target tokens and random seed 140280.

![Training and validation cross-entropy across six epochs. Validation loss was lowest at epoch four.](media/head-loss.en.svg)

*Figure 2. Mean cross-entropy per target token. The solid line shows the weighted average across training batches. The dashed line shows validation loss at the end of each epoch.*

The [training log](study/fit.json) shows validation loss falling from 0.03604 before training to 0.00256 at epoch four, then rising to 0.00748 by epoch six. Our prespecified rule selected the lowest validation loss, so we used epoch four for the blind test. Loss measures the probability assigned to the correct tokens. It does not translate directly into accuracy per request.

<!-- page -->

## 4. Paired results

### 4.1. Scoring

We disabled thinking and multi-token prediction. At each step the model chose the highest-scoring token in the full vocabulary. Decoding stopped at an end-of-sequence token or newline. An answer that failed to terminate within eight tokens was invalid. After trimming surrounding whitespace, we required an exact match to the expected lowercase label. Invalid answers counted as errors. All classes had the same number of requests, so overall accuracy equals mean recall across the 14 classes.

| Run | Set 1 / 140 | Set 2 / 140 | Total / 280 | Accuracy | 95% Wilson interval |
|:---|---:|---:|---:|---:|---:|
| A | 130 | 130 | 260 | 92.86% | 89.23% – 95.33% |
| B | 133 | 137 | 270 | 96.43% | 93.55% – 98.05% |
| C | 137 | 138 | 275 | 98.21% | 95.89% – 99.23% |

*Table 2. The prespecified target was 266 correct answers out of 280. The intervals assume binomial sampling [5]. They are descriptive here because both sets are synthetic.*

### 4.2. Which answers changed?

For each request, we checked whether the later configuration corrected an error or turned a correct answer into a mistake. The two-sided exact McNemar test [6] uses only requests for which one answer was right and the other wrong. Under the null hypothesis, either direction is equally likely. The exploratory *p* values below are unadjusted for multiple comparisons.

| Comparison | Fixed | Newly wrong | Net gain | Accuracy change | Two-sided *p* |
|:---|---:|---:|---:|---:|---:|
| A → B | 13 | 3 | +10 | +3.57 pp | 0.02127 |
| B → C | 6 | 1 | +5 | +1.79 pp | 0.12500 |
| A → C | 16 | 1 | +15 | +5.36 pp | 0.00027 |

*Table 3. Changes in accuracy are in percentage points (pp). A and C differ in both guide and parameters. Only the comparison between B and C isolates the adapter’s contribution with the guide held fixed.*

Current Hong Kong weather accounted for nine of the ten net gains from A to B. On the other 260 requests, correct answers rose from 250 to 251. From B to C, the model gained four correct answers on joint tools and skills queries, one on tools alone and one on current weather. It lost one on requests that should have returned to the general workflow.

### 4.3. Sensitivity to formatting

On questions 20 and 29, B returned `**both**` and `**tools**`. Both labels were correct apart from the Markdown bold markers. In a post hoc check, we allowed these markers for all three runs. B rose to 272/280 (97.14%). A and C stayed unchanged. Under this rule, C corrected four of B’s errors and introduced one, a net gain of three (*p* = 0.375). Tables 2 and 3 retain the original strict scoring rule.

<!-- page -->

## 5. Errors and limitations

### 5.1. What did better weather recall cost?

| Expected class | Requests | A correct | B correct | C correct |
|:---|---:|---:|---:|---:|
| Current Hong Kong weather (`weather`) | 20 | 10 | 19 | 20 |
| Tools and skills (`both`) | 20 | 14 | 15 | 19 |
| Tools only (`tools`) | 20 | 19 | 19 | 20 |
| General workflow (`defer`) | 20 | 17 | 17 | 16 |
| Other ten classes combined | 200 | 200 | 200 | 200 |

*Table 4. All three runs scored perfectly on direct answers, skills, web summaries, news documents, table extraction, spreadsheet creation and editing, Word documents, and PDF creation and editing.*

C found all 20 requests for current Hong Kong weather but selected `weather` 23 times. Recall reached 100% while precision fell from 90.48% in B (19/21) to 86.96% in C (20/23). The extra correct assignment came with an extra false positive.

| Item | Request, translated and abridged | Expected | A | B | C |
|:---|:---|:---|:---|:---|:---|
| 43 | Latest UV index in Hong Kong | weather | defer | weather | weather |
| 44 | Rain in Tuen Mun over the past hour | weather | defer | defer | weather |
| 140 | Three-day wind forecast for Tap Mun | defer | defer | defer | weather |

*Table 5. The rewrite fixed item 43. The adapter fixed item 44 and introduced an error on item 140.*

Item 140 was C’s only new error. All three runs missed the other four. Item 17 asked how to set a skill trigger and use an existing tool. The model selected skills alone. Items 132 and 179 asked about current conditions in Taipa and Shenzhen, both outside the Hong Kong tool’s coverage. Item 248 asked for a short news summary in the chat. The model chose a route that creates a Word document.

### 5.2. Limits on interpretation

The question writers and the guide rewriter belonged to the same model family and may favor similar wording. Text deduplication cannot rule out semantic overlap. An earlier question asked about rainfall in Sai Kung and a new one asked about rainfall in Tuen Mun. With 20 questions per class, a single answer shifts class recall by five percentage points. The test also has little power to distinguish performance in the ten classes where all three runs scored perfectly.

We used one data split and one training seed. The test measured label selection. It did not exercise tools, check permissions or measure completion of multi-turn tasks. A deployment study should use authorized, de-identified requests from real users, split by user or semantic cluster. It should measure the costs of an incorrect assignment and an unnecessary return to the general workflow separately.

<!-- page -->

## 6. Direct weight edits and low-rank training

**We used Qwen4-35B-A3B-4bit** for all three blind runs and both numerical examples in this section.

| Study | Model | Method |
|:---|:---|:---|
| This study, run C | Qwen4-35B-A3B-4bit | Adam trained a low-rank output adapter |
| Takehi et al., experiment 8 [7] | Qwen3.5-0.8B | Astra directly edited intermediate layers without gradients |

*Table 6. The two studies used different models and update methods. Section 6.2 gives a separate demonstration of a direct edit to two rows in Qwen4.*

Takehi et al. report that Astra inspected weights in Python, ran a few forward passes and removed directions associated with repetition from layers 15 and 19. We did not reuse those layer numbers or edits for Cantonese routing.

### 6.1. How did the adapter change Qwen4’s scores?

> I went cycling in Sai Kung this morning. How many millimetres of rain did the gauge there record in the last hour?

This is **item 42 from the old validation set**, translated from Cantonese. Holding the hidden vector shared by B and C fixed, we recomputed the first-token scores across the full vocabulary. Table 7 shows the raw scores (logits) of two candidates.

| Candidate token | Original score (B) | Adapter correction | New score (C) |
|:---|---:|---:|---:|
| weather | 25.50 | +6.75 | 32.25 |
| defer | 26.00 | +4.25 | 30.25 |

*Table 7. The trained adapter shifted the margin of weather over defer from −0.50 to +2.00. The correction depends on the input.*

### 6.2. A separate two-row edit after the experiment

For the same example, we dequantized the two token rows *w* and *d* from the original output layer. Given the hidden vector *h*, the original margin is *m* = (*w* − *d*) · *h*. To set the margin to exactly +1 on this request, we chose the following update.

**δ = (1 − m) h / (2 ‖h‖²),　 w′ = w + δ,　 d′ = d − δ**　　　 (2)

The [demonstration](study/mlx/edit_rows.py) computes the two dot products at higher precision, giving a margin of −0.50338 before the edit and +1.00000 afterward. Precision explains the small difference from Table 7. We edited copies in memory. The original files and the results in Table 2 were unaffected.

We chose the answer in advance, so the algebra guarantees the target margin. Whether a model can identify the problem on its own remains open. For any other input *x*, the margin shifts by 2δ · *x*. Future tests should check for side effects on forecasts and weather outside Hong Kong.

<!-- page -->

## 7. Conclusions and reproducibility

Astra’s rewritten guide alone met the 95% target on these synthetic Cantonese requests. Training the output layer added 1.79 percentage points and introduced one new false assignment. If a deployment depends on respecting a tool’s limits, requests outside its coverage deserve a separate acceptance test. Whether the adapter’s advantage carries over to other settings remains uncertain.

### 7.1. Reproducing the scores offline

The [public repository](https://github.com/OctHex2016/LLM-Tune-LLM) contains both test sets, the fixed guides, raw outputs for every request, training records and scoring code. Run the following commands with Node.js 22 from the repository root. They require no model.

```sh
node study/replay.mjs
node study/replay.mjs --mistakes
node study/analysis.mjs
```

The first command verifies hashes for question order, prompts and outputs, then recomputes Tables 2 and 3. The second lists errors. The third checks formatting sensitivity and weather classification. Replaying saved outputs verifies the scoring. It cannot independently confirm how the model produced the answers.

### 7.2. Repeating the training run

The original experiment used an Apple M5 Max with 128 GiB of unified memory, MLX 0.32.5, MLX-VLM 0.8.1 and the Qwen4 compatibility layer from oMLX. We ran [mlx-community/Qwen4-35B-A3B-4bit](https://huggingface.co/mlx-community/Qwen4-35B-A3B-4bit) locally. The [MLX guide](study/mlx/README.en.md) covers feature extraction, training, validation and fresh inference. The public code reuses the saved guide without calling Astra. We excluded model weights, hidden vectors and production application code.

Before publication we repeated training from saved hidden vectors. Validation loss and the adapter’s SHA-256 hash matched the original run. This check did not regenerate the full set of blind-test answers. The [two-row walkthrough](study/WEIGHT-EDIT.en.md) explains how to reproduce the separate numerical example in Section 6.

### References

1. Yang, C. et al. (2023). [Large Language Models as Optimizers](https://arxiv.org/abs/2309.03409). arXiv:2309.03409.
2. Fan, J. et al. (2026). [Language Models Can Rewrite Their Own Weights](https://arxiv.org/abs/2611.21885). arXiv:2611.21885.
3. Hu, E. J. et al. (2021). [LoRA: Low-Rank Adaptation of Large Language Models](https://arxiv.org/abs/2106.09685). arXiv:2106.09685.
4. Dettmers, T. et al. (2023). [QLoRA: Efficient Finetuning of Quantized LLMs](https://arxiv.org/abs/2305.14314). arXiv:2305.14314.
5. Wilson, E. B. (1927). [Probable Inference, the Law of Succession, and Statistical Inference](https://www.jstor.org/stable/2276774). *Journal of the American Statistical Association*, 22(158), 209–212.
6. Fagerland, M. W., Lydersen, S. & Laake, P. (2013). [The McNemar test for binary matched-pairs data: mid-p and asymptotic are better than exact conditional](https://doi.org/10.1186/1471-2288-13-91). *BMC Medical Research Methodology*, 13, 91.
7. Takehi, R., Teoh, J., Zhang, A. & Khattab, O. (2026). [Sparks of Weight-Space Programming: LLMs can natively read & write neural network weights](https://rikiyat.github.io/blog/weight-space-programming/). MIT CSAIL, research blog, 2 November.
