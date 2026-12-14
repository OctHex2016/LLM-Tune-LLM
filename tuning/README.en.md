# Did Qwen4 improve its own routing instructions?

[Project overview](../README.en.md) · [Original article](../ORIGINAL.en.md) · [First 140 questions](../REPRODUCE.en.md) · [Ranking demo](../GUIDE.en.md) · [廣東話](README.md)

We used `Qwen4-35B-A3B-4bit` twice. As the teacher, it read past mistakes and wrote new classification instructions. As the student, it received those instructions in a separate request and picked a label. Both calls ran on the same Mac, so we only needed one large model in memory. The revisions lived in text files. The model weights stayed fixed.

These are the two earlier Cantonese tests. The **270/280** in the second test came from Qwen4's own rewrite with three examples. Astra's rewrite in the [later study](../README.en.md) happened to score 270/280 on different questions.

## Run the experiments

Use Node.js 22 and run the following commands from the repository root. No additional packages are required.

```sh
node tune.mjs
node confirm.mjs
node --test
```

- `node tune.mjs` replays development on the original 140 questions, then scores four versions of the router on the first 280 Cantonese questions.
- `node confirm.mjs` checks how 30 previous mistakes were used to select new instructions, then replays the second 280 questions. Add `--mistakes` to either program to list the questions missed by its primary version.
- Both programs default to offline replay. The first reuses recorded vectors and model labels while rerunning the rules, ranking and decision to request a review. The second performs classification only. It rebuilds the prompts, checks their input fingerprints, retrieves the recorded labels and scores them against the answer key.

For fresh inference, follow the [Mac and oMLX setup](../REPRODUCE.en.md). Load both `bge-m3-mlx-fp16` and `Qwen4-35B-A3B-4bit`. The two programs share a readiness check that requires both models to be loaded, even though only Qwen4 classifies requests in the second test.

```sh
node tune.mjs --local
node confirm.mjs --local
```

`--local` asks the local models for fresh predictions using the frozen prompts. To have Qwen4 write new instructions, run the following commands separately.

```sh
node tune.mjs --learn
node confirm.mjs --learn
```

`--learn` prints the proposed instructions. It leaves the published files untouched and never automatically runs the new draft on held-out questions. Even at temperature 0, a run may produce a different draft or invalid JSON. A format error stops the run. In development we also saw the teacher copy the English definitions verbatim. We rejected those attempts as unsuccessful rewrites.

Local runs use memory and oMLX's own cache. The three versions in the second test require 840 inference calls in total, so wait until your Mac is idle. Offline replay never contacts the model service. All programs classify synthetic requests. They have no Agent runtime, approval permissions or access to real conversations.

## First test | Separate the effects of the rules and the prompt

The original router scored 134/140. Once we used those questions to improve the router, all 140 became development data.

1. The [teacher](teacher.mjs) studied the six original mistakes and drafted two sets of instructions. The early drafts had contradictions, including how to handle sources that required a login. We gave Qwen4 more specific revision requests. It produced [Cantonese](hk-v2.json) and [English](en-v2.json) versions. We kept the first drafts, [hk.json](hk.json) and [en.json](en.json), to document the changes.
2. We made two code changes by hand. The [first change](policy.mjs) allowed Qwen4 to review certain spreadsheet layout requests flagged as possible actions. Checks for explicit actions and private information stayed in place. The [second change](../repro/decision.mjs) restored the `link` option when a request to summarize a specific page was missing that choice and the capability was available.
3. With only the first code change and the Cantonese instructions, the router got 138/140 right. We gave the teacher the score and the two remaining mistakes, questions 10 and 105, and asked it to revise the tool and skill instructions. We compared the [revised Cantonese draft](hk-v3.json) with [another draft](en-v3.json) and added the second code change. The selected version got 140/140 on the old questions.
4. We [froze the code, prompts and question fingerprints](lock.json) before running [set A](hk-blind-a.json) and [set B](hk-blind-b.json). Identical inputs to the same model shared a response across versions. A changed prompt triggered a new call.

![Out of 280 questions, the original router got 243 right. Changing only the rules gave 246, changing only the prompt gave 253, and changing both gave 256.](../media/blind-280.en.svg)

| Version | Correct out of 280 | Mistakes fixed | New mistakes |
| --- | ---: | ---: | ---: |
| Original | 243 | 0 | 0 |
| Two rule changes only | 246 | 3 | 0 |
| Review prompt only | 253 | 12 | 2 |
| Both changes | 256 | 15 | 2 |

The review prompt included Qwen4's wording plus fixed reminders about output format and when to hand a request back. The prompt comparison measures that whole package. All four versions used the same model.

## Second test | Show Qwen4 all 14 choices

We opened the answer key for the first 280 questions only after that test finished. From then on we could use those questions for development. They were no longer unseen.

- We combined the six original mistakes with the 24 misses from the first test. [Qwen4's first rewrite](guide.json) got 23 of those 30 right. We supplied the remaining mistakes and some edge cases identified by hand. The [revised draft](revised.json) got 25 right. A [final attempt in English](distilled.json) got 21. We kept [the results for every question](corrections.json) for all three drafts.
- The [selection code](confirmation.mjs) chose the second draft because it had the highest score. Of its five remaining misses, we took the first one for each distinct correct label. That gave us three examples, one each for `both`, `defer` and `editxlsx`. All three came from earlier questions.
- We [designated the version with three examples as the primary comparison](confirmation-lock.json) before running fresh [set A](hk-confirm-a.json) and [set B](hk-confirm-b.json). Qwen4 answered each question under three conditions, rotating the order of the calls. The first used short English definitions written by hand. The second used Qwen4's rewritten Cantonese definitions. The third added the three examples. All versions used the same questions, labels, order of choices and decoding settings.
- Qwen4 saw all 14 choices on every question. This separate classification experiment omitted the first test's filtering and ranking. It left the product's permission checks unchanged. Both the questions and procedure differed between the tests, so subtracting their totals would not isolate the effect of tuning.

![The second test yielded 248 correct with short English definitions, 258 after Qwen4's rewrite and 270 after adding three examples.](../media/confirmation-280.en.svg)

| Prompt | Correct out of 280 | Accuracy | Mistakes fixed vs. English | New mistakes vs. English | Invalid labels |
| --- | ---: | ---: | ---: | ---: | ---: |
| Short English definitions | 248 | 88.57% | 0 | 0 | 9 |
| Qwen4's rewritten definitions | 258 | 92.14% | 21 | 11 | 0 |
| Rewrite plus three examples | 270 | 96.43% | 27 | 5 | 0 |

The English baseline here is [`basic`](second.mjs). The first test used a different baseline, `original`. Each answer had an eight-token limit. The English baseline failed to return a valid label nine times, and all nine counted as misses. On the 271 questions where all three versions returned valid labels, they got 248, 249 and 261 right, respectively. That means nine of the ten extra correct answers from the rewrite alone came from questions where the English baseline had returned an invalid label.

**When did the router miss a required handoff?** In the first test, both the original and the fully revised router missed two. The original missed questions 242 and 253, the revised version 62 and 242. In the second test, the three versions missed two, one and zero required handoffs, respectively. The last version also handed back five requests that should have gone to the current-weather tool.

[Scores and file fingerprints](results.json) · [First test model outputs](blind.json.gz) · [Second test labels by call](confirmation-outputs.json)

## How we scored the tests

Each test had 280 synthetic requests, 20 per category. Separate assistants wrote sets A and B using the same category definitions. They had no access to previous questions, code or results. We normalized case, character width and punctuation and found no exact duplicates of earlier questions. This check cannot rule out paraphrases. A balanced mix of categories may also differ from real usage.

- **266/280 reaches 95%.** Each question has a single label assigned in advance. The model cannot change the answer key.
- `defer` is a valid decision to hand the request back. `missedHandoffs` counts questions that required this label but got another answer. `skip` includes invalid labels and always counts as wrong. If the connection fails and the run cannot finish, the program reports no partial score.
- `gained` counts mistakes fixed and `lost` counts previously correct answers that became wrong. Compare each version against the baseline for its own test.
- Replaying a development set, rerunning a public test and evaluating unseen questions give different kinds of evidence. All scores here measure the choice of route. They say nothing about successful delivery or live Chat accuracy.
