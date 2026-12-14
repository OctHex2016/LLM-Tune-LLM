import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sha } from '../tuning/experiment.mjs';
import { replay, exactP, wilson95 } from '../study/replay.mjs';

const load = name => readFile(new URL('../study/' + name, import.meta.url), 'utf8');

test('Cantonese study reproduces the published file and strict label counts', async () => {
  const { scores, cases, tape } = await replay();
  assert.equal(JSON.stringify(scores, null, 2) + '\n', await load('scores.json'));
  assert.equal(cases.length, 280);
  for (const [key, correct, invalid, missedDefer, weather] of [
    ['A', 260, 0, 3, 10], ['B', 270, 2, 3, 19], ['C', 275, 0, 4, 20],
  ]) {
    const result = scores[key];
    assert.deepEqual([result.correct, result.invalid, result.missedDefer, result.by_label.weather],
      [correct, invalid, missedDefer, weather]);
    assert.equal(result.pass, correct >= 266);
    assert.equal(Object.values(result.by_label).reduce((a,b) => a+b), correct);
  }
  assert.deepEqual(tape.filter(r => r.B.got === 'skip').map(r => r.B.prediction), ['**both**','**tools**']);
  assert.deepEqual(scores.C.errors, [17,132,140,179,248]);
  assert.deepEqual(scores.BtoC, { gains:[16,18,20,29,44,163], losses:[140], net:5, exact_p:0.125 });
});

test('two-sided exact paired test counts only discordant outcomes', () => {
  assert.equal(exactP(0,0), 1);
  assert.equal(exactP(1,1), 1);
  assert.equal(exactP(6,1), 0.125);
  assert.equal(exactP(1,6), 0.125);
  assert.equal(exactP(13,3), 2 * (1+16+120+560) / 65536);
  assert.deepEqual(wilson95(275,280), ['95.89','99.23']);
});

test('changed questions, model identity, prompt order, raw labels or missing rows fail offline', async () => {
  const raw = await load('raw-results.jsonl');
  const rows = raw.trimEnd().split('\n');
  const first = JSON.parse(rows[0]);
  const edit = fields => [JSON.stringify({ ...first, ...fields }), ...rows.slice(1)].join('\n') + '\n';
  const replace = (file, text) => replay({ load:name => name === file ? text : load(name) });
  await assert.rejects(replace('fresh-b.json','[]'), /Changed file/);
  for (const [text, error] of [
    [edit({ id:2 }), /row order/],
    [edit({ lock:'x' }), /Wrong experiment/],
    [edit({ adapter:'x' }), /Wrong adapter/],
    [edit({ qhash:'x' }), /Wrong prompt/],
    [edit({ B:{ ...first.B, prediction:'not a label' } }), /Wrong stored label/],
    [raw + '\n', /Changed prediction file/],
    [rows.slice(1).join('\n'), /Incomplete recording/],
  ]) await assert.rejects(replace('raw-results.jsonl', text), error);
});

test('a separate run may change predictions but must bind its own adapter', async () => {
  const bytes = Buffer.from('test adapter');
  const adapter = sha(bytes);
  const fit = JSON.parse(await load('fit.json'));
  const tape = (await load('raw-results.jsonl')).trimEnd().split('\n').map(line => JSON.parse(line));
  for (const row of tape) row.adapter = adapter;
  tape[0].C = { prediction:'unknown', got:'skip', end:'eos' };
  const files = {
    'fit.json': JSON.stringify({ ...fit, adapter }),
    'astra-head-r4.safetensors': bytes,
    'raw-results.jsonl': tape.map(row => JSON.stringify(row)).join('\n'),
  };
  const readRun = name => files[name];
  const { scores } = await replay({ readRun });
  assert.equal(scores.C.correct, 274);
  assert.equal(scores.C.invalid, 1);
  files['astra-head-r4.safetensors'] = Buffer.from('changed');
  await assert.rejects(replay({ readRun }), /Wrong adapter file/);
});

test('paper sensitivity analysis isolates markup-only output changes', async () => {
  const { analyse } = await import('../study/analysis.mjs');
  const { matched, allowBoldBC, perfectInAll } = analyse(await replay());
  assert.deepEqual(matched.B.formatOnly, [20,29]);
  assert.equal(matched.B.relaxed, 272);
  assert.deepEqual(allowBoldBC, { gains:4, losses:1, p:0.375 });
  assert.equal(perfectInAll.length, 10);
  assert.deepEqual(['A','B','C'].map(k=>matched[k].nonWeather), [250,251,255]);
  assert.deepEqual(['A','B','C'].map(k=>matched[k].weatherPredicted), [12,21,23]);
});

test('the paper charts derive from the published predictions and training log', async () => {
  const { figures } = await import('../study/figures.mjs');
  for (const [name, body] of Object.entries(await figures())) {
    assert.equal(body, await load('../media/' + name));
  }
});
