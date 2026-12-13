import { parseArgs } from 'node:util';
import { loadCases, predict, compare } from './repro/benchmark.mjs';
import { nativeProvider } from './repro/native.mjs';

async function main() {
  const { values } = parseArgs({ options: {
    local: { type: 'boolean' }, record: { type: 'string' }, all: { type: 'boolean' },
    case: { type: 'string' },
  } });
  const cases = await loadCases();
  const focus = Number(values.case);
  if (values.case !== undefined && (!Number.isInteger(focus) || focus < 1 || focus > cases.length)) {
    throw Error('Select --case 1 through ' + cases.length);
  }
  console.log(values.local ? 'LIVE • local oMLX, fresh inference' : 'REPLAY • recorded model responses, no inference');
  const predictions = await predict(cases.map(c => c.q), {
    native: values.local ? nativeProvider() : null, record: values.record,
  });
  const { groups, rows, differences } = await compare(cases, predictions);
  console.table(groups);
  console.log('Changed label or path vs original:', differences.length);
  if (focus) {
    console.log('Question #' + focus, cases[focus - 1].q);
    console.table([rows[focus - 1]]);
  }
  const changed = new Set(differences.map(r => r.id));
  if (!focus || values.all || changed.size) {
    console.table(rows.filter(r => values.all || !r.matched || changed.has(r.id)));
  }
  if (differences.length || groups.skip.total) process.exitCode = 1;
}

main().catch(err => {
  console.error('Benchmark stopped.', err.message);
  process.exitCode = 2;
});
