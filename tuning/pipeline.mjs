import { readFile } from 'node:fs/promises';
import { loadCases } from '../repro/benchmark.mjs';
import { propose, validate } from './teacher.mjs';
import { evaluate, grade, variants, read, sha } from './experiment.mjs';

const here = file => new URL(file, import.meta.url);
const styles = ['hk','en'];

export async function checkLock() {
  const lock = await read('lock.json');
  for (const [path, digest] of Object.entries(lock.files)) {
    if (sha(await readFile(here('../' + path))) !== digest) throw Error('Frozen input changed: ' + path);
  }
  return lock;
}

export function reportForTeacher(cases, rows, summary, name) {
  const { correct, total, misses } = summary[name];
  return { correct, total, remaining: misses.map(id => ({
    q: cases[id - 1].q, y: cases[id - 1].y, got: rows[id - 1][name].got,
  })) };
}

// Require better development performance and no additional missed handoffs.
// Ties keep the incumbent. This function cannot see the new Cantonese set.
export function select(summary, contenders, incumbent = 'routing') {
  return contenders.reduce((best, key) => {
    const row = summary[key];
    return !row.skip && row.deferMiss <= summary.original.deferMiss &&
      row.correct > summary[best].correct ? key : best;
  }, incumbent);
}

async function runDev(cases, policies, page, live, beforeCase) {
  const arms = variants(policies, {page});
  const options = live ? {beforeCase} : {
    replay: here(page ? 'feedback.json.gz' : 'development.json.gz'),
    seed: page ? here('development.json.gz') : undefined,
  };
  const rows = await evaluate(cases.map(r => r.q), arms, options);
  return {rows, summary: grade(cases, rows, arms)};
}

// Real optimization (--learn) and replay use the same evaluator. Neither
// opens the new exam. Generated advice is only text for the synthetic student.
export async function develop({live = false, beforeCase} = {}) {
  const cases = await loadCases();
  const drafts = {}, candidates = {};
  for (const style of styles) {
    drafts[style] = live ? await propose(style, beforeCase) : await read(style + '.json');
    candidates[style] = live ? await propose(style, beforeCase, drafts[style])
      : await read(style + '-v2.json');
  }
  const initial = await runDev(cases, candidates, false, live, beforeCase);
  const firstWinner = select(initial.summary, styles.map(s => s + 'Full'));
  const previous = candidates[firstWinner.slice(0, -4)] ?? null;
  const feedback = reportForTeacher(cases, initial.rows, initial.summary, firstWinner);
  if (!previous) return { first: initial.summary, drafts, candidates, selected: null, feedback };

  const revised = { prev: previous };
  for (const style of styles) {
    revised[style] = live ? await propose(style, beforeCase, previous, feedback)
      : await read(style + '-v3.json');
  }
  const next = await runDev(cases, revised, true, live, beforeCase);
  const winner = select(next.summary, ['prevFull','hkFull','enFull']);
  const selected = revised[winner.slice(0, -4)] ?? null;
  return {first: initial.summary, second: next.summary, drafts, candidates, firstWinner,
    feedback, revised, winner, selected};
}

export async function exam({live = false, beforeCase} = {}) {
  const lock = await checkLock();
  const policy = validate(await read(lock.selected));
  const arms = variants({hk:policy});
  const inputs = [];
  for (const [file, digest] of Object.entries(lock.sets)) {
    const data = await readFile(here(file));
    if (sha(data) !== digest) throw Error('Exam dataset changed: ' + file);
    inputs.push(...JSON.parse(data));
  }
  if (inputs.length !== lock.count || inputs.some(r => r.lang !== 'hk')) throw Error('Wrong exam cohort');
  const options = live ? { beforeCase } : {replay:here('blind.json.gz')};
  const rows = await evaluate(inputs.map(row => row.q), arms, options);
  const summary = grade(inputs, rows, arms);
  return { summary, rows, inputs, pass:summary[lock.primary].correct >= lock.targetCorrect };
}
