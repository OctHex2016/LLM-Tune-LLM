import { parseArgs } from 'node:util';
import { checkLock, develop, exam } from './tuning/pipeline.mjs';
import { read } from './tuning/experiment.mjs';

function display(name, summary) {
  console.log(name);
  console.table(Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, {
    correct:v.correct, total:v.total, pct:v.pct, gained:v.fixed.length, lost:v.lost.length,
    skipped:v.skip, missedHandoffs:v.deferMiss,
  }])));
}

async function main() {
  const {values} = parseArgs({options:{
    local:{type:'boolean'}, learn:{type:'boolean'}, mistakes:{type:'boolean'},
  }});
  if (values.learn && (values.local || values.mistakes)) throw Error('Run --learn separately from the exam');
  const lock = await checkLock();
  if (!values.local) {
    console.log(values.learn ? 'Live teacher and student • development only' : 'Offline replay • recorded model outputs');
    const dev = await develop({live:values.learn});
    display('Development, first comparison', dev.first);
    if (dev.second) display('Development, after feedback', dev.second);
    console.log('Selected advice', dev.selected ?? 'No improvement');
    if (values.learn) return;
    if (JSON.stringify(dev.selected) !== JSON.stringify(await read(lock.selected))) {
      throw Error('Selection differs from the frozen prompt');
    }
  } else {
    console.log('Live student • frozen prompt on local oMLX');
  }
  const {summary, rows, inputs, pass} = await exam({live:values.local});
  display('Held-out Cantonese • identical questions across all arms', summary);
  console.log('Target', lock.targetCorrect, '/', lock.count, pass ? 'met' : 'not met');
  if (values.mistakes) {
    for (const id of summary[lock.primary].misses) {
      const r = rows[id-1], c = inputs[id-1];
      console.log(id, c.q, 'expected', c.y, 'got', r[lock.primary].got, 'via', r[lock.primary].method);
    }
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 2; });
