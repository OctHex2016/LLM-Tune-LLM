import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCases } from '../repro/benchmark.mjs';
import { createLocalDecision } from '../repro/decision.mjs';
import { PLANS } from '../repro/catalog.mjs';
import { checkLock, develop, exam, select } from '../tuning/pipeline.mjs';
import { includePage, reviewLayout } from '../tuning/policy.mjs';
import { paired, read, grade } from '../tuning/experiment.mjs';
import { trainingErrors, validate, teacherTask } from '../tuning/teacher.mjs';

test('only old errors are sent for prompt optimization', async () => {
  const errors = await trainingErrors();
  assert.equal(errors.length, 6);
  const messages = teacherTask(errors, 'hk');
  assert.deepEqual(JSON.parse(messages[1].content), errors);
  assert.throws(() => validate({ help:'x',page:'line\nbreak',sheet:'x' }));
  assert.throws(() => validate({ help:'x',page:'valid',sheet:'x',extra:'x' }));
  assert.throws(() => validate({ help:'x',page:'https://example.org',sheet:'x' }));
});

test('paired arms share a response only for identical model input', async () => {
  let calls = 0;
  const provider = paired({ review:async () => ++calls });
  const input = [{ role:'system',content:'List exactly one label.' }];
  assert.equal(await provider.review(input),1);
  assert.equal(await provider.review(structuredClone(input)),1);
  assert.equal(await provider.review([...input,{role:'user',content:'another'}]),2);
  await assert.rejects(provider.review(input, {signal:AbortSignal.abort()}));
});

test('soft layout flag cannot authorize actions, no private access or missing capability', async () => {
  assert.equal(reviewLayout('整張試算表，每個月一行。'), true);
  assert.equal(reviewLayout('Excel 最尾自動加總'), true);
  assert.equal(includePage('淨係摘要 https://example.org/a，唔需要新聞'),true);
  assert.equal(includePage('其他即時新聞摘要'),false);
  for (const s of ['整個 Excel 每月一行，寄畀我。','每日自動更新 Excel','每月幫我查天氣']) {
    assert.equal(reviewLayout(s),false);
  }
  const inventory = Object.fromEntries(['tools','skills'].map(k =>
    [k,[...new Set(Object.values(PLANS).flatMap(plan => plan[k]))].map(name => ({name}))]));
  const decide = createLocalDecision({}, { reviewLayout, includePage });
  for (const question of ['整個 Excel 自動加總，寄畀我。','每日提醒我整張空白試算表，每月一行。','check my inbox']) {
    const r = await decide({question,inventory}, AbortSignal.timeout(1000));
    assert.equal(r.kind,'pass');
  }
  const missing = await decide({question:'用 Excel，自動加總',inventory:{tools:[],skills:[]}},AbortSignal.timeout(1000));
  assert.equal(missing.reason,'unavailable');
});

test('reject a proposal that loses handoffs, has skips, or only ties', () => {
  const row = {correct:12,deferMiss:0,skip:0};
  const options = {original:row,routing:row,tie:row,
    unsafe:{...row,correct:14,deferMiss:1},skip:{...row,correct:13,skip:1},better:{...row,correct:13}};
  assert.equal(select(options,['tie','unsafe','skip']),'routing');
  assert.equal(select(options,['better']),'better');
});

test('replay all development comparisons, feedback and prompt selection', async () => {
  const lock = await checkLock();
  const run = await develop();
  assert.deepEqual(run.first.hkFull.misses,[10,105]);
  assert.equal(run.feedback.remaining.length,2);
  assert.deepEqual(run.second.routing.fixed,[10,24,42,125]);
  assert.deepEqual(run.second.hkPrompt.fixed,[100,105]);
  assert.deepEqual(run.second.hkFull.misses,[]);
  assert.deepEqual(run.selected,await read(lock.selected));
  assert.equal(run.winner,lock.primary);
});

test('Cantonese exam is disjoint, balanced and scored on every row', async () => {
  const {inputs,rows,summary,pass} = await exam();
  const corpus = await read('../repro/examples.json');
  const old = [...await loadCases(), ...await read('../data/dev.json'), ...await read('../data/test.json')];
  const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const previous = new Set([...old.map(r => r.q),...Object.values(corpus).flatMap(r =>
    [...r.descriptions,...r.examples])].map(normalize));
  assert.equal(new Set(inputs.map(r => normalize(r.q))).size,280);
  assert.ok(inputs.every(r => r.lang==='hk' && !previous.has(normalize(r.q))));
  for (const id of Object.keys(PLANS)) {
    assert.equal(inputs.filter(r => r.y===id).length,20);
  }
  assert.equal(pass, summary.hkFull.correct>=266);
  for (const group of Object.values(summary)) {
    assert.equal(group.total,280);
    assert.equal(group.correct,summary.original.correct + group.fixed.length - group.lost.length);
  }
  assert.throws(() => grade(inputs,rows.slice(1),{original:{}}));
});
