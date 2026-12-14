# LLM Tune LLM | How Qwen4 routes Cantonese requests

[繁體中文](README.md) · [Research paper](PAPER.en.md) · [Seven-page PDF](output/pdf/cantonese-routing.en.pdf) · [Replay the study](study/README.en.md) · [Edit two rows of weights](study/WEIGHT-EDIT.en.md)

> How many millimetres of rain fell in Tuen Mun over the past hour?

We wanted Qwen4 to send this request to the tool for current Hong Kong weather observations. With its own instructions, Qwen4 handed the request back to the general workflow. It did the same with instructions rewritten by GPT-6.3 Astra. Only after we added a 3.82 MiB adapter to the output layer did it pick the weather tool.

There was a catch. Asked for a three-day wind forecast for Tap Mun, the adapted model picked the same tool. That tool only reports measurements.

**Qwen4-35B-A3B-4bit** classified the same 280 new requests in all three runs. Astra wrote the revised instructions. We trained the adapter locally with MLX. The requests were in Cantonese throughout. We translated the examples here for English readers.

![Of 280 Cantonese requests, Qwen4 correctly routed 260 with its own instructions, 270 with Astra’s instructions and 275 with Astra’s instructions plus the adapter.](media/routing-accuracy.en.svg)

Rewriting the instructions raised accuracy from 92.86% to 96.43%. The adapter then fixed six errors and introduced one. Two of the six fixes simply removed Markdown bold formatting from otherwise correct labels. **98.21% is the share of synthetic requests that received the expected label.** We did not execute any tools or measure completion rates in live chat.

## Check the results

Run these commands with Node.js 22. They score the recorded outputs offline and need no additional packages.

```sh
git clone https://github.com/OctHex2016/LLM-Tune-LLM.git
cd LLM-Tune-LLM
node study/replay.mjs
node study/replay.mjs --mistakes
```

The [MLX instructions](study/mlx/README.en.md) explain how to train the adapter and run inference with a compatible local model. To see how a direct weight edit works without gradient descent, try `python3 -B study/mlx/edit_rows.py --toy`. We added that demonstration after the study. It played no part in the three scores above.

---

## Earlier notebook | Asking Qwen4 to learn from its own mistakes

In our first test of tool selection in Octopus, the router got 134 of 140 requests right. That came to 95.7% overall, but only 65 of the 70 Cantonese and mixed-language requests were correct.

What would Qwen4 change if we showed it the mistakes? Could it reach 95% on a fresh test entirely in Cantonese?

### One question, two different mistakes

> Show me two menu paths, one for listing MCP services and another for viewing the contents of a skill.

Qwen4 chose `tools`, missing the part about skills. We sent it the question, its answer and the expected label, then asked it to write instructions for the next classification attempt.

This time it chose `skills`. Now it had missed the tools.

We showed Qwen4 the new error. It replaced [the earlier rule](tuning/hk-v2.json) with two separate checks. First, does the user ask about MCP, tools or parameters? Second, do they ask about skills, `SKILL.md` or trigger words? [The next draft](tuning/hk-v3.json) also added an example. Qwen4 finally chose `both`.

![Question 105. Qwen4 chose tools, then skills, then both after two revisions to its guide.](media/teacher.en.gif)

The teacher and student were the same Qwen4 model, called separately. We defined the labels and scoring rules and pointed out contradictions. Qwen4 wrote each revision, and a script scored it. In these early experiments the model weights stayed fixed.

### First Cantonese test | 256 of 280

Four of the original six mistakes needed code changes. The router had mistaken three spreadsheet requests for possible scheduling tasks and handed them back too early. A fourth request asked for a web page summary, but that option was missing from the menu. Qwen4’s revised instructions fixed the other two.

That brought the score to 140 out of 140 on questions we had already used for development. Here is what happened on the first 280 unseen requests.

![The original router got 243 right. Changing only the rules gave 246, changing only the review prompt gave 253, and changing both gave 256.](media/blind-280.en.svg)

Changing the review prompt alone fixed 12 mistakes but cost two previously correct answers. With both the new rules and prompt, the router reached **91.4%**, ten answers short of the 95% target.

We had set out to improve requests that mentioned both tools and skills. That category stayed at 17 out of 20. The biggest surprise was current Hong Kong weather, which went from 14 to 20. One example was a request for the rainfall recorded in Sai Kung over the previous hour.

### Second Cantonese test | 270 of 280

We combined the 24 errors from the first test with the six original mistakes. We asked Qwen4 to rewrite the descriptions of all 14 labels. Its three drafts scored 23, 25 and 21 out of 30 on those old questions, so we kept the second.

For each category the second draft still got wrong, we took the first missed question as a worked example. That gave us three examples. We fixed the prompt before opening another 280-question test. This time, Qwen4 saw all 14 options on every question.

![On the second set, the original English descriptions yielded 248 correct answers, Qwen4’s rewrite yielded 258, and adding three examples yielded 270.](media/confirmation-280.en.svg)

The rewrite alone scored 258 out of 280 (92.1%). Adding the three examples fixed 16 errors and introduced four. That net gain of 12 put us over the target at **96.4%**, with 135 correct answers on each half of the test.

For requests about both tools and skills, the original English descriptions scored 9 out of 20. Qwen4’s rewrite brought that to 10, and the examples brought it to 17. Weather went the other way, falling from 18 to 15. Qwen4 even handed back a request for Hong Kong’s current UV index. Five of the ten remaining errors involved weather.

Each test used 20 synthetic requests per category. The questions and routing procedure changed between tests, so compare variants within each test. The 270 correct answers here came from Qwen4’s own rewrite with three examples. Astra’s rewrite in the later study happened to score 270 on a different set of questions.

### Replay the earlier experiments

From the same repository directory, run the following commands with Node.js 22.

```sh
node tune.mjs
node confirm.mjs
```

These replay the first and second tests offline. Add `--mistakes` to see the errors. Once you have the [local models set up](REPRODUCE.en.md), use `node tune.mjs --learn` or `node confirm.mjs --learn` to have Qwen4 write fresh drafts on the development examples. Use `--local` instead to rerun inference with the fixed instructions.

[Earlier experiment settings and records](tuning/README.en.md) · [Why “one row per month” tripped up the router](ORIGINAL.en.md) · [Reproduce the original 134/140](REPRODUCE.en.md) · [Adjust the ranking weights](GUIDE.en.md)
