# I asked for a utility bill spreadsheet. Octopus got stuck on “every month.”

[Project overview](README.en.md) · [Replay the experiment](REPRODUCE.en.md) · [Try the simplified demo](GUIDE.en.md) · [廣東話原文](ORIGINAL.md)

Octopus has a lot of tools and skills. I wanted to see whether the models already on my Mac could pick the right one 95% of the time.

Of the 140 requests I tried, this was the one that caught me off guard.

> Make me a blank spreadsheet where I can enter my water and electricity bills for each month, one row per month.

That's question 42, translated from Cantonese. I thought it was a sure thing. One Excel sheet, twelve rows. Done.

Then I checked the log. The request never even reached Qwen4.

An early rule looks for `每個月` (“every month”) in case someone wants Octopus to do something on a schedule. The rule fired and handed the request back to the existing workflow. I'd told it how to lay out the rows. It took that as a clue about when to run a job.

These three examples follow different paths through the router. Question 42 stops at that first check. Question 3 goes straight to Excel. Question 6 needs Qwen4 to decide how to get tables out of a PDF and into a workbook.

![Three routes. An early rule stopped question 42, the rankings agreed on question 3, and Qwen4 reviewed question 6. Requests are abridged.](media/decision-paths.en.gif)

## Six mistakes in 140 questions

I'd been wondering whether to fine-tune the model. Then I found that three of the six misses were requests for new spreadsheets, and the rules had intercepted all three before Qwen4 could see them.

Question 24 was even easier to pin down. The last few words, `最尾自動加總`, mean “add up the total automatically at the end.” I removed just `自動` (“automatically”) and left everything else alone. The request got through.

Qwen4 made the other three mistakes. Twice, someone asked about both tools and skills and the model picked just one. In the third case, the request was to summarize a single link. Qwen4 handed it back to the existing workflow.

| How the decision was made | Correct |
| --- | ---: |
| Rules and rankings agreed | 68/68 |
| Qwen4 reviewed the request | 58/61 |
| An early check handed the request back | 8/11 |

![All 68 decisions where the rules and rankings agreed were correct. Qwen4 made three mistakes in 61 reviews, and the early checks made three in 11 handoffs.](media/routes.en.svg)

That came to **134/140, or 95.7%**. English scored 69/70. Cantonese and mixed Cantonese-English requests scored 65/70, still short of 95%.

I was scoring the choice of route. I didn't check whether anyone got a working Excel file or whether the formulas added up. We wrote all 140 requests for the experiment. I don't have a figure for real users.

## What did I actually tune?

I left the model weights alone. I used BGE-M3 to compare each request with descriptions of the available routes and with examples of requests they handle. I had 14 categories, 28 descriptions in English and Cantonese, and 215 examples.

The description and the examples each get half the final score. Within the example half, the closest match gets 50%, the next one 30% and the third 20%.

![The description contributes 50% of the final score. The three closest examples contribute 25%, 15% and 10%, in that order.](media/weights.en.svg)

Say the description for “create a new spreadsheet” scores 0.80. The three closest examples score 0.90, 0.80 and 0.70.

```text
Example score = 0.90 × 0.5 + 0.80 × 0.3 + 0.70 × 0.2 = 0.83
Final score   = (0.80 + 0.83) ÷ 2                     = 0.815
```

I use 0.815 to rank that option against the others. It doesn't tell me there's an 81.5% chance of being right.

When the rules, the example ranking and the combined ranking all picked the same route, I recorded that choice as long as the request showed no signs of a correction or negation. Disputed cases went to `Qwen4-35B-A3B-4bit` for review. The big model saw 61 of the 140 questions.

So the first thing I'd work on is telling “one row per month” from “remind me on the first of every month.” Retraining Qwen4 alone wouldn't help with those three spreadsheet requests. It never saw them.

## Try question 42 yourself

I pulled the routing code out of Octopus. You can run it with Node.js 22, without installing Octopus.

```sh
git clone https://github.com/OctHex2016/LLM-Tune-LLM.git
cd LLM-Tune-LLM
node reproduce.mjs --case 42
```

The last command replays all 140 questions using recorded model outputs, then shows you question 42. Drop `--case 42` to see all six mistakes.

Each square below is a question. The six orange crosses are the misses.

![Replaying 140 decisions. The router missed questions 10, 24, 42, 100, 105 and 125.](media/replay.en.gif)

I also ran both models again on the same Mac and got the same six questions wrong. If you have the same models, follow the [reproduction guide](REPRODUCE.en.md) and run `node reproduce.mjs --local`.

To see what happens when you move from 50/50 to 20/80, try the [simplified demo](GUIDE.en.md). It uses slightly different rules and prompts. I got 127/140 with that version.

The paper [Language Models Can Rewrite Their Own Weights](https://arxiv.org/abs/2611.21885) got me thinking about changing the model's weights in the first place. At this point in the project I'd only changed how Octopus picked a route. I hadn't tried the method in the paper yet.

[What happened next when Qwen4 rewrote its own routing instructions](tuning/README.en.md)
