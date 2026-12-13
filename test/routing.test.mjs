import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { combine, makeIndex, rank, tune } from '../rank.mjs';
import { decide, maskLinks, plan, summary } from '../router.mjs';
import { InvalidLabel } from '../local-model.mjs';

const read = async id => JSON.parse(await readFile(new URL('../data/' + id + '.json', import.meta.url)));
const catalog = await read('catalog');
const row = (label, description, value) => ({ label, description, nearest: [value, value, value] });
const examplesWin = [row('skills', .1, .7), row('both', .9, .2)];

test('bilingual splits are disjoint and the test set is balanced', async () => {
  const dev = await read('dev');
  const cases = await read('test');
  const references = Object.values(catalog).flatMap(c => [...c.examples, ...c.descriptions]);
  assert.equal(Object.keys(catalog).length, 14);
  assert.equal(references.length, 243);
  assert.equal(dev.length, 28);
  assert.equal(cases.length, 140);
  const all = [...references, ...dev.concat(cases).map(r => r.q)];
  assert.equal(new Set(all.map(s => s.normalize('NFKC').toLowerCase().trim())).size, all.length);
  for (const label of Object.keys(catalog)) {
    assert.equal(dev.filter(d => d.y === label).length, 2);
    for (const lang of ['en','hk']) assert.equal(cases.filter(c => c.y === label && c.lang === lang).length, 5);
  }
});

test('the worked example, ties and invalid weights', () => {
  assert.equal(combine(.8, [.9,.8,.7]).score.toFixed(3), '0.815');
  assert.throws(() => combine(.8, [.9,.8,.7], 2));
  assert.throws(() => combine(.8, [.9,.8]));
  assert.equal(rank([row('a', .2, .4), row('b', .2, .4)], .5).blended, null);
});

test('the optimizer sees aggregate errors and a suggestion must improve retrieval', async () => {
  const win = await tune([examplesWin], ['skills'], async messages => {
    assert.deepEqual(JSON.parse(messages[1].content), { total: 1, examplesOnlyCorrect: 1, descriptionOnlyCorrect: 0 });
    return 'examples';
  });
  assert.equal(win.alpha, .2);
  const loss = await tune([examplesWin], ['both'], async () => 'examples');
  assert.equal(loss.alpha, .5);
  assert.equal((await tune([examplesWin], ['both'], async () => 'descriptions')).alpha, .5);
  await assert.rejects(tune([examplesWin], ['both'], async () => 'unknown'));
});

test('the index rejects missing or invalid vectors', async () => {
  await assert.rejects(makeIndex(catalog, () => []));
  await assert.rejects(makeIndex(catalog, rows => rows.map(() => [0, 0])));
});

test('compact menus include related options and always offer a handoff', () => {
  const input = [row('xlsx', .9, .95), row('pdf', .5, .7)];
  const q = 'Please update the existing workbook';
  const narrow = plan(q, input, catalog, .5);
  const wide = plan(q, input, catalog, .5, true);
  assert.equal(wide.menu.length, 14);
  assert.deepEqual(narrow.menu, ['extract', 'xlsx', 'editxlsx', 'pdf', 'editpdf', 'direct', 'defer']);
});

test('an action guard and agreement both avoid model review', async () => {
  const never = () => assert.fail('unexpected review');
  const input = [row('xlsx', .99, .9), row('defer', .1, .1)];
  const a = await decide('每個月一行嘅 Excel 表', input, catalog, .5, never);
  assert.deepEqual(a, { path: 'guard', label: 'defer' });
  const b = await decide('幫我整張 Excel 表', input, catalog, .5, never);
  assert.deepEqual(b, { path: 'agreement', label: 'xlsx' });
});

test('menu limits, masking, invalid labels, denominator and transport errors', async () => {
  const review = fn => decide('工具同埋技能喺邊度睇？', examplesWin, catalog, .5, fn);
  const result = await review(async (_, menu) => {
    assert.deepEqual(menu, ['both', 'direct', 'defer']);
    return 'tools';
  });
  assert.equal(result.label, null);
  assert.equal((await review(async () => { throw new InvalidLabel(); })).path, 'invalid');
  await assert.rejects(review(async () => { throw new Error('service unavailable'); }), /unavailable/);
  assert.equal(maskLinks('https://example.org/a?x=y，摘要'), 'https://example.org/page，摘要');
  assert.equal(summary([{got: null, expected:'defer'}, {got:'xlsx', expected:'xlsx'}]).all.accuracy, '50.0%');
});
