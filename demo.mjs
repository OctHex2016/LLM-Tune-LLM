import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createLocalModel, CHAT_MODEL, EMBED_MODEL } from './local-model.mjs';
import { makeIndex, tune, combine } from './rank.mjs';
import { decide, maskLinks, summary } from './router.mjs';

const load = async name => JSON.parse(await readFile(new URL('./data/' + name + '.json', import.meta.url)));
const { values: args } = parseArgs({ options: {
  local: { type: 'boolean' }, tune: { type: 'boolean' }, weight: { type: 'string' },
  question: { type: 'string' }, mistakes: { type: 'boolean' },
  wide: { type: 'boolean' },
} });

async function run() {
  if (args.tune && args.weight != null) throw Error('Use --tune or --weight, one at a time');
  if (args.wide && !args.local) throw Error('--wide requires --local');
  let alpha = Number(args.weight ?? 0.5);
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1 || args.weight?.trim() === '') {
    throw Error('Expected --weight between 0 and 1');
  }
  if (args.question != null && (!args.question.trim() || args.question.length > 2000)) {
    throw Error('Expected a short nonempty question');
  }
  console.log('Worked example', combine(0.8, [0.9, 0.8, 0.7]).score.toFixed(3));
  const model = args.local ? createLocalModel() : null;
  if (model && !await model.ready()) throw Error('Check local oMLX credentials and both resident models');
  console.log(model ? EMBED_MODEL + ' + ' + CHAT_MODEL : 'Offline character pairs, no LLM');
  const catalog = await load('catalog');
  const index = await makeIndex(catalog, model?.embed);
  if (args.tune) {
    const dev = await load('dev');
    const rows = await index(dev.map(item => maskLinks(item.q)));
    const result = await tune(rows, dev.map(item => item.y), model?.choose);
    console.log('Development retrieval only', result);
    alpha = result.alpha;
  }
  console.log('Description weight', alpha);
  if (args.question) {
    const [features] = await index([maskLinks(args.question)]);
    console.log(await decide(args.question, features, catalog, alpha, model?.choose, args.wide));
    return;
  }

  // The test file is opened only after the profile is fixed. The model
  // receives the question and the catalog, never the expected answer.
  const cases = await load('test');
  const features = await index(cases.map(item => maskLinks(item.q)));
  const results = [];
  const paths = {};
  for (const [i, { q, lang, y }] of cases.entries()) {
    const prediction = await decide(q, features[i], catalog, alpha, model?.choose, args.wide);
    const { path, label } = prediction;
    results.push({ lang, expected: y, got: label });
    paths[path] = (paths[path] ?? 0) + 1;
    if (args.mistakes && label !== y) console.log('#' + (i + 1), lang, path, label, 'expected', y);
  }
  console.log('Test decision paths', paths);
  console.table(summary(results));
}

run().catch(error => {
  console.error('Stopped without reporting a partial accuracy score.', error.message);
  process.exitCode = 1;
});
