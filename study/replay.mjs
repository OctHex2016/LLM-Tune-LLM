// Offline verification of recorded model outputs. No model, API or packages required.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { grade, sha } from '../tuning/experiment.mjs';
import { labelOf } from '../tuning/second.mjs';
import { buildDataset } from './mlx/dataset.mjs';

// Pin the original input manifest and the two published result files.
// Only the adapter digest is needed to score the recorded outputs.
const experiment = 'a4259f053b672878db21cb3f6d00212eac6e5509e9372ec2f9bb34f5562f0cb5';
const fitHash = '43e390e2287ec1f6c56594a77eb265d48b7b638a3e7b9e2f81610f9b2f0d8d6e';
const scoresHash = 'd5997f800f6897a638a4e5959f296315bd6afed60449cf2f25ac7245efe02f33';
const digest = x => sha(JSON.stringify(x)); // compact UTF-8 JSON, original key order
const arms = ['A','B','C'];
const readStudy = name => readFile(new URL(name, import.meta.url), 'utf8');

// Two-sided exact McNemar test. Conditional on discordant pairs, the null
// distribution of gains is Binomial(gains + losses, 1/2).
export function exactP(gains, losses) {
  const n = gains + losses;
  let coefficient = 1, tail = 1;
  for (let i = 1; i <= Math.min(gains, losses); i++) {
    coefficient *= (n - i + 1) / i;
    tail += coefficient;
  }
  return Math.min(1, 2 * tail / 2 ** n);
}

export function wilson95(correct, n) {
  const z = 1.959963984540054, p = correct / n, d = 1 + z*z/n;
  const center = (p + z*z/(2*n)) / d;
  const half = z * Math.sqrt((p*(1-p) + z*z/(4*n)) / n) / d;
  return [center-half, center+half].map(v => (100*v).toFixed(2));
}

// readRun is only set when scoring a separate MLX rerun. Its outputs may differ
// from the paper, but its evaluation questions and prompts must be identical.
export async function replay({ load = readStudy, readRun } = {}) {
  async function checked(name, expected) {
    const text = await load(name);
    assert.equal(sha(text), expected, 'Changed file: ' + name);
    return JSON.parse(text);
  }
  const lock = await checked('fingerprints.json', experiment);
  const fit = readRun ? JSON.parse(await readRun('fit.json')) : await checked('fit.json', fitHash);
  const published = readRun ? null : await checked('scores.json', scoresHash);
  assert.equal(fit.experiment, experiment);
  if (readRun) {
    const adapter = await readRun('astra-head-r4.safetensors');
    assert.equal(sha(adapter), fit.adapter, 'Wrong adapter file');
  }
  const plan = await checked('plan.json', lock['plan.json']);
  assert.equal(fit.training.length, plan.epochs);
  const losses = fit.training.map(r => r.val);
  assert.ok(losses.every(Number.isFinite));
  assert.equal(fit.epoch, 1 + losses.indexOf(Math.min(...losses)), 'Wrong validation selection');
  await checked('astra.json', lock['astra.json']);
  const cases = [];
  for (const name of ['fresh-a.json','fresh-b.json']) {
    cases.push(...await checked(name, lock[name]));
  }
  const { dev, info, infer } = await buildDataset();
  for (const [key, value] of Object.entries({ dev, info, infer })) {
    assert.equal(digest(value), lock[key], 'Changed dataset: ' + key);
  }

  const raw = readRun ? (await readRun('raw-results.jsonl')).toString('utf8') : await load('raw-results.jsonl');
  const tape = raw.trimEnd().split('\n').map(line => JSON.parse(line));
  assert.equal(tape.length, cases.length, 'Incomplete recording');
  const rows = tape.map((entry, i) => {
    const id = i + 1;
    assert.equal(entry.id, id, 'Wrong row order');
    assert.equal(entry.lock, experiment, 'Wrong experiment at ' + id);
    assert.equal(entry.adapter, fit.adapter, 'Wrong adapter at ' + id);
    assert.equal(entry.qhash, digest(infer[i]), 'Wrong prompt pair at ' + id);
    const row = { id };
    for (const arm of arms) {
      const { prediction, got, end } = entry[arm];
      assert.equal(typeof prediction, 'string');
      assert.ok(['eos', 'newline', 'limit'].includes(end), 'Unknown end reason');
      if (end === 'limit') assert.equal(prediction, '');
      const label = labelOf(prediction); // Markdown and unknown outputs are misses.
      assert.equal(got, label, 'Wrong stored label at ' + id + arm);
      row[arm] = { got: label, method: 'review' };
    }
    return row;
  });
  const predictionsHash = sha(raw);
  if (published) assert.equal(predictionsHash, published.predictions_sha256, 'Changed prediction file');

  const scores = {};
  for (const arm of arms) {
    const hits = cases.filter(({ y }, i) => rows[i][arm].got === y);
    const misses = cases.flatMap(({ y }, i) => rows[i][arm].got === y ? [] : [i+1]);
    const papers = [0, 140].map(start => cases.slice(start, start+140)
      .filter(({ y }, i) => rows[start+i][arm].got === y).length);
    scores[arm] = {
      correct: hits.length, total: cases.length, pct: +(100 * hits.length / cases.length).toFixed(2),
      pass: hits.length >= 266, papers,
      invalid: rows.filter(r => r[arm].got === 'skip').length,
      missedDefer: misses.filter(id => cases[id-1].y === 'defer').length,
      by_label: Object.fromEntries(info.classes.map(k => [k, hits.filter(q => q.y === k).length])),
      errors: misses,
    };
  }
  for (const [from, to] of ['AB','BC','AC']) {
    const paired = rows.map(r => ({ id:r.id, original:r[from], later:r[to] }));
    const { later } = grade(cases, paired, { original:true, later:true });
    const { fixed:gains, lost:losses } = later;
    scores[from + 'to' + to] = {
      gains, losses, net: gains.length - losses.length,
      exact_p: +exactP(gains.length, losses.length).toFixed(5),
    };
  }
  scores.predictions_sha256 = predictionsHash;
  if (published) assert.deepEqual(scores, published, 'Recomputed scores differ from scores.json');
  return { scores, cases, tape };
}

async function main() {
  const {values} = parseArgs({ options:{ json:{type:'boolean'}, mistakes:{type:'boolean'}, run:{type:'string'} } });
  if (values.json && values.mistakes) throw Error('Choose --json or --mistakes');
  const readRun = values.run ? name => readFile(join(values.run, name)) : undefined;
  const { scores, cases, tape } = await replay({ readRun });
  if (values.json) return console.log(JSON.stringify(scores, null, 2));
  console.log(readRun ? 'Scoring MLX rerun' : 'Offline replay of published predictions');
  console.log('A Qwen4 guide · B Astra guide · C Astra guide + output-layer LoRA');
  console.table(Object.fromEntries(arms.map(k => {
    const r = scores[k];
    return [k, { correct:r.correct, total:r.total, pct:r.pct.toFixed(2),
      'Wilson 95%':wilson95(r.correct,r.total).join('–'), invalid:r.invalid, missedDefer:r.missedDefer }];
  })));
  console.table(Object.fromEntries(['AtoB','BtoC','AtoC'].map(key => {
    const r = scores[key];
    return [key, { gains:r.gains.length, losses:r.losses.length, net:r.net, exact_p:r.exact_p }];
  })));
  if (values.mistakes) {
    for (const [i, {q,y}] of cases.entries()) {
      if (arms.every(k => tape[i][k].got === y)) continue;
      console.log(i+1, q, 'expected=' + y, ...arms.map(k => k + '=' + tape[i][k].prediction));
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exitCode = 1; });
}
