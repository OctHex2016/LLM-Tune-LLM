import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createLocalDecision } from './decision.mjs';
import { PLANS } from './catalog.mjs';
import { CHAT_MODEL, EMBED_MODEL } from '../local-model.mjs';

// Same inventory as the synthetic 140-case experiment. No executors exist.
const inventory = Object.fromEntries(['tools', 'skills'].map(k =>
  [k, [...new Set(Object.values(PLANS).flatMap(plan => plan[k]))].map(name => ({ name }))]));
const digest = data => createHash('sha256').update(data).digest('hex');
const here = name => new URL(name, import.meta.url);

export async function loadCases() {
  const bytes = await readFile(here('questions.json'));
  if (digest(bytes) !== 'eff0caf95991ef28c0d297cae2fd6c10eedaf6e71d8cbe92a9d4b87235611842'
      || digest(await readFile(here('examples.json'))) !== '909bdb7750eeba34fda7d19e0e20f95ad3048607b0b8a745abe69d6d291938c6') {
    throw Error('Expected the unmodified benchmark inputs. Check line endings.');
  }
  return JSON.parse(bytes);
}

// Only store model outputs plus hashes of their actual inputs. No answer key,
// question IDs, actions, API keys, server logs or model parameters are recorded.
export function instrument(native, entries) {
  let n = 0;
  function wrap(method, model) {
    return async (input, options) => {
      const key = digest(JSON.stringify([method, model, input]));
      if (native) {
        const value = await native[method](input, options);
        entries.push({ key, value });
        return value;
      }
      const item = entries[n++];
      if (item?.key !== key) throw Error('Replay input mismatch at call ' + n);
      return item.value;
    };
  }
  return {
    ready: native ? native.ready : async () => true,
    embed: wrap('embed', EMBED_MODEL),
    review: wrap('review', CHAT_MODEL),
    verify() {
      if (!native && n !== entries.length) throw Error('Unused replay entries');
    },
  };
}

// This function receives only the questions. Results are sealed before scoring.
export async function predict(questions, { native, record, beforeCase } = {}) {
  const data = native ? null : await readFile(here('model-outputs.json.gz'));
  if (data && digest(data) !== 'fccd3751d6b06931ac1159cf8e2457d51f7916602a900661529a9e629b33115b') {
    throw Error('Recorded model outputs changed');
  }
  const calls = native ? [] : JSON.parse(gunzipSync(data, { maxOutputLength: 16000000 }));
  if (record && !native) throw Error('Recording requires live local models');
  const provider = instrument(native, calls);
  if (!await provider.ready({ reviewer: true })) throw Error('Check local oMLX, credentials, memory and model residency');
  const decide = createLocalDecision(provider);
  const rows = [];
  for (const [i, question] of questions.entries()) {
    await beforeCase?.();
    let pick;
    try {
      pick = await decide({ question, inventory }, AbortSignal.timeout(12000));
    } catch (err) {
      if (!native) throw err;
      pick = { kind: 'skip', reason: err.name === 'TimeoutError' ? 'timeout' : 'unavailable' };
    }
    const got = pick.kind === 'proposal' ? pick.planId : pick.kind === 'pass' ? 'defer' : 'skip';
    rows.push({ id: i + 1, got, method: pick.method || pick.reason });
    if (native) {
      if (!await provider.ready({ reviewer: true })) throw Error('Model unavailable. No partial score.');
      await wait(150);
    }
  }
  provider.verify();
  if (record) {
    if (rows.some(r => r.got === 'skip')) throw Error('Incomplete recording. No file written.');
    await writeFile(record, gzipSync(JSON.stringify(calls), { level: 9 }), { flag: 'wx', mode: 0o600 });
  }
  return rows;
}

export function score(cases, predictions) {
  if (!Array.isArray(predictions) || predictions.length !== cases.length
      || [...predictions].some((r, i) => r?.id !== i + 1 || typeof r.method !== 'string' || !r.method.trim()
        || typeof r.got !== 'string' || !(r.got === 'skip' || Object.hasOwn(PLANS, r.got)))) {
    throw Error('Incomplete or reordered predictions');
  }
  const rows = cases.map(({ y, lang }, i) => ({
    ...predictions[i], lang, expected: y, matched: predictions[i].got === y,
  }));
  function stats(items) {
    const correct = items.filter(row => row.matched).length;
    return { correct, total: items.length, accuracy: items.length ? (100 * correct / items.length).toFixed(1) + '%' : '—' };
  }
  const groups = { all: stats(rows) };
  for (const lang of ['en', 'hk']) groups[lang] = stats(rows.filter(r => r.lang === lang));
  for (const method of ['agreement', 'review']) groups[method] = stats(rows.filter(r => r.method === method && r.got !== 'skip'));
  groups.guard = stats(rows.filter(r => !['agreement','review'].includes(r.method) && r.got !== 'skip'));
  groups.skip = stats(rows.filter(r => r.got === 'skip'));
  return { rows, groups };
}

export async function compare(cases, predictions) {
  const bytes = await readFile(here('reference.json'));
  if (digest(bytes) !== '0e3e125ef25666465c6dfae596e5a9eff3b933a8eebab218d8b10dad34502e84') {
    throw Error('Reference file changed');
  }
  const reference = JSON.parse(bytes).results;
  const baseline = score(cases, reference);
  if (reference.some((r, i) => r.expected !== cases[i].y || r.lang !== cases[i].lang || r.matched !== baseline.rows[i].matched)) {
    throw Error('Reference labels inconsistent');
  }
  const result = score(cases, predictions);
  const differences = result.rows.filter((r, i) => r.got !== reference[i].got || r.method !== reference[i].method);
  return { ...result, differences };
}
