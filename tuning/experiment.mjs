import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { PLANS } from '../repro/catalog.mjs';
import { instrument } from '../repro/benchmark.mjs';
import { createLocalDecision } from '../repro/decision.mjs';
import { reviewLayout, applyAdvice, includePage } from './policy.mjs';
import { nativeProvider } from '../repro/native.mjs';
import { EMBED_MODEL, CHAT_MODEL } from '../local-model.mjs';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const read = async name => JSON.parse(await readFile(new URL(name, import.meta.url)));
const inventory = Object.fromEntries(['tools','skills'].map(k =>
  [k,[...new Set(Object.values(PLANS).flatMap(p => p[k]))].map(name => ({ name }))]));

export function variants(policies, { page = true } = {}) {
  const routing = page ? {reviewLayout, includePage} : {reviewLayout};
  const arms = { original: {}, routing };
  for (const [name, policy] of Object.entries(policies)) {
    const refinePrompt = applyAdvice(policy);
    arms[name + 'Prompt'] = { refinePrompt };
    arms[name + 'Full'] = { ...routing, refinePrompt };
  }
  return arms;
}

// Identical requests across arms get the identical answer. Any changed
// system prompt or menu gets its own inference. The memo lasts for one run.
export function paired(provider, seed = []) {
  const cache = new Map(seed.map(entry => [entry.key,entry.value]));
  function once(method) {
    return async (input, options) => {
      options?.signal?.throwIfAborted();
      const id = sha(JSON.stringify([method, method === 'embed' ? EMBED_MODEL : CHAT_MODEL, input]));
      if (cache.has(id)) return cache.get(id);
      const answer = await provider[method](input, options);
      cache.set(id, answer);
      return answer;
    };
  }
  return { ready: provider.ready, embed: once('embed'), review: once('review') };
}

// This entry point only accepts strings, never the expected label for a question.
export async function evaluate(questions, arms, { replay, record, beforeCase, progress, seed } = {}) {
  if (!questions.length || questions.some(q => typeof q !== 'string' || !q.trim())) throw Error('Expected questions');
  if (replay && record) throw Error('Choose live recording or offline replay');
  const native = replay ? null : nativeProvider();
  const tape = replay ? JSON.parse(gunzipSync(await readFile(replay), { maxOutputLength: 32000000 })) : [];
  const source = instrument(native, tape);
  const previous = seed ? JSON.parse(gunzipSync(await readFile(seed), { maxOutputLength: 32000000 })) : [];
  const provider = paired(source, previous);
  if (!await provider.ready({reviewer:true})) throw Error('Check local model residency and Mac pressure');
  const jobs = Object.entries(arms).map(([arm, opts]) => [arm, createLocalDecision(provider, opts)]);
  const predictions = [];
  for (const [i, question] of questions.entries()) {
    await beforeCase?.();
    const row = { id: i+1 };
    for (const [arm, classify] of jobs) {
      let result;
      try {
        result = await classify({question,inventory}, AbortSignal.timeout(12000));
      } catch (e) {
        if (!native) throw e;
        result = {kind:'skip', reason: e.name === 'TimeoutError' ? 'timeout' : 'unavailable'};
      }
      row[arm] = {
        got:result.kind === 'proposal' ? result.planId : result.kind === 'pass' ? 'defer' : 'skip',
        method:result.method ?? result.reason,
      };
    }
    predictions.push(row);
    if (native) await wait(75);
    progress?.(i+1);
  }
  source.verify();
  if (record) await writeFile(record, gzipSync(JSON.stringify(tape), {level:9}), {flag:'wx', mode:0o600});
  return predictions;
}

// Score paired changes against the same independently labelled examples.
export function grade(cases, rows, arms) {
  if (!cases.length || rows.length !== cases.length) throw Error('Incomplete run');
  const summary = {};
  for (const arm of Object.keys(arms)) {
    let correct = 0, skip = 0, deferMiss = 0;
    const fixed = [], lost = [], misses = [];
    for (const [i, c] of cases.entries()) {
      const row = rows[i], pick = row?.[arm];
      if (row?.id !== i+1 || !Object.hasOwn(PLANS,c.y) || !pick?.method ||
          !(pick.got==='skip' || Object.hasOwn(PLANS,pick.got))) throw Error('Invalid result');
      const ok = pick.got === c.y;
      correct += Number(ok);
      if (pick.got === 'skip') skip++;
      if (!ok) misses.push(row.id);
      if (!ok && c.y === 'defer') deferMiss++;
      if (ok !== (row.original.got === c.y)) (ok ? fixed : lost).push(row.id);
    }
    summary[arm] = { correct, total:cases.length, pct:(100*correct/cases.length).toFixed(2),
      skip, deferMiss, fixed, lost, misses };
  }
  return summary;
}
