// Prepare the original Cantonese prompts without loading a model.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {makePrompts, selectDraft} from '../../tuning/confirmation.mjs';
import {read, sha} from '../../tuning/experiment.mjs';
import {basic, checkGuide} from '../../tuning/second.mjs';

const study = async name => JSON.parse(await readFile(new URL('../' + name, import.meta.url)));
const normalize = q => q.normalize('NFKC').toLowerCase()
  .replace(/https?:\/\/[^\s，。！？；、」』”]+/giu, '[url]').replace(/[^\p{L}\p{N}]/gu, '');

export async function buildDataset() {
  const {chosen, examples} = selectDraft(await read('corrections.json'));
  assert.equal(chosen, 'revised');
  const A = checkGuide(await read(chosen + '.json'));
  const B = checkGuide(await study('astra.json'));
  const classes = Object.keys(basic);
  const catalog = await read('../repro/examples.json');
  const seen = new Set(Object.values(catalog).flatMap(v => [...v.descriptions, ...v.examples]).map(normalize));
  for (const file of ['../data/test.json', '../data/dev.json', '../repro/questions.json']) {
    for (const {q} of await read(file)) seen.add(normalize(q));
  }

  const old = [];
  for (const phase of ['blind', 'confirm']) {
    for (const part of ['a', 'b']) {
      for (const {q, y} of await read(`hk-${phase}-${part}.json`)) {
        seen.add(normalize(q));
        old.push({q, y});
      }
    }
  }
  const fresh = [];
  for (const part of ['a', 'b']) {
    const rows = await study(`fresh-${part}.json`);
    assert.equal(rows.length, 140);
    for (const y of classes) assert.equal(rows.filter(r => r.y === y).length, 10);
    for (const {q} of rows) {
      assert.match(q, /\p{Script=Han}/u);
      assert(!seen.has(normalize(q)), 'Question overlap at ' + (fresh.length + 1));
      seen.add(normalize(q));
      fresh.push(q); // Gold labels do not enter the inference prompts.
    }
  }

  const demos = new Set(examples.map(e => normalize(e.q)));
  const training = [], validation = [];
  for (const y of classes) {
    const group = old.filter(r => r.y === y && !demos.has(normalize(r.q)));
    group.sort((a, b) => sha(a.q).localeCompare(sha(b.q)));
    validation.push(...group.slice(0, 10));
    training.push(...group.slice(10));
  }
  assert.deepEqual([training.length, validation.length], [418, 140]);
  const prompt = (q, guide) => makePrompts(q, guide, examples).examples;
  return {
    info: {chosen, training: training.length, validation: validation.length,
      test: fresh.length, seen: seen.size, classes},
    dev: [training, validation].map(group => group.map(({q, y}) => [prompt(q, B), y])),
    infer: fresh.map(q => [prompt(q, A), prompt(q, B)]),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const key = process.argv[2];
  if (!['info', 'dev', 'infer'].includes(key)) throw Error('Expected info, dev or infer');
  console.log(JSON.stringify((await buildDataset())[key]));
}
