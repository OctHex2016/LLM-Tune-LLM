import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { CHAT_MODEL, EMBED_MODEL } from '../local-model.mjs';
import { compare, instrument, loadCases, predict, score } from '../repro/benchmark.mjs';
import { CORPUS_TEXTS } from '../repro/catalog.mjs';
import { createLocalDecision } from '../repro/decision.mjs';

test('offline replay reproduces every original decision and the six misses', async () => {
  const cases = await loadCases();
  const questions = cases.map(c => c.q);
  const normalize = text => text.trim().toLowerCase();
  const heldOut = new Set(questions.map(normalize));
  assert.equal(heldOut.size, 140);
  assert.ok(CORPUS_TEXTS.every(text => !heldOut.has(normalize(text))));

  const predictions = await predict(questions);
  for (const row of predictions) assert.deepEqual(Object.keys(row).sort(), ['got', 'id', 'method']);
  const { groups, differences, rows } = await compare(cases, predictions);
  assert.equal(differences.length, 0);
  assert.deepEqual(rows.filter(row => !row.matched).map(row => row.id), [10, 24, 42, 100, 105, 125]);
  assert.deepEqual(groups, {
    all: { correct: 134, total: 140, accuracy: '95.7%' },
    en: { correct: 69, total: 70, accuracy: '98.6%' },
    hk: { correct: 65, total: 70, accuracy: '92.9%' },
    agreement: { correct: 68, total: 68, accuracy: '100.0%' },
    review: { correct: 58, total: 61, accuracy: '95.1%' },
    guard: { correct: 8, total: 11, accuracy: '72.7%' },
    skip: { correct: 0, total: 0, accuracy: '—' },
  });

  // Relabel one miss after inference. Only the independent scorer sees the new key.
  const changed = cases.with(9, { ...cases[9], y: predictions[9].got });
  assert.equal(score(changed, predictions).groups.all.correct, 135);
  await assert.rejects(compare(changed, predictions), /Reference labels inconsistent/);
});

test('replay binds each answer to the method, model and exact input in sequence', async () => {
  const key = (...args) => createHash('sha256').update(JSON.stringify(args)).digest('hex');
  const texts = ['example'];
  const entry = { key: key('embed', EMBED_MODEL, texts), value: [[1, 0]] };
  const replay = instrument(null, [entry]);
  assert.throws(() => replay.verify(), /Unused replay entries/);
  assert.deepEqual(await replay.embed(texts), entry.value);
  replay.verify();
  await assert.rejects(replay.embed(texts), /Replay input mismatch/);
  await assert.rejects(instrument(null, [entry]).embed(['changed']), /Replay input mismatch/);
  for (const stale of [key('review', EMBED_MODEL, texts), key('embed', CHAT_MODEL, texts), '0'.repeat(64)]) {
    await assert.rejects(instrument(null, [{ ...entry, key: stale }]).embed(texts), /Replay input mismatch/);
  }
});

test('action guard, missing capability and excluded input bypass inference', async () => {
  const decide = createLocalDecision({});
  const inventory = { tools: [], skills: [] };
  const check = question => decide({ question, inventory }, new AbortController().signal);
  assert.deepEqual(await check('每日朝早七點半自動幫我查香港天氣再發到手機。'), { kind: 'pass', reason: 'action' });
  assert.deepEqual(await check('Create an Excel workbook for two rows.'), { kind: 'pass', reason: 'unavailable' });
  assert.deepEqual(await check(''), { kind: 'skip', reason: 'excluded' });
});

const cases = [{ lang: 'en', y: 'defer' }, { lang: 'hk', y: 'defer' }];
const skip = { id: 1, got: 'skip', method: 'timeout' };
const defer = { id: 2, got: 'defer', method: 'action' };

test('a skip always counts in the denominator and cannot earn credit for defer', () => {
  const { groups } = score(cases, [skip, defer]);
  assert.deepEqual(groups.all, { correct: 1, total: 2, accuracy: '50.0%' });
  assert.equal(groups.guard.total, 1);
  assert.equal(groups.skip.total, 1);
  assert.equal(groups.skip.correct, 0);
});

test('rejects missing, out-of-order, sparse and incomplete predictions', () => {
  for (const rows of [[skip], [defer, skip], [, defer], [{ id: 1 }, defer], [skip, { id: 2, got: 'defer' }]]) {
    assert.throws(() => score(cases, rows), /Incomplete or reordered predictions/);
  }
});
