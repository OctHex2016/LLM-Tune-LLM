import { parseArgs } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { ask, feedback, student, optimize, distill, labelOf } from './tuning/second.mjs';
import { selectDraft, confirm, verifyConfirmation } from './tuning/confirmation.mjs';
import { read } from './tuning/experiment.mjs';

// On --learn, only prior labelled failures are used. The new exam is never
// read. Generated drafts are printed; they cannot replace the frozen files.
async function learn() {
  const examples = await feedback();
  const rounds = {}, drafts = {};
  async function tryDraft(name, guide) {
    drafts[name] = guide;
    rounds[name] = [];
    for (const {request:question,correct:expected} of examples) {
      const got = labelOf(await ask(student(guide,question)));
      rounds[name].push({question,expected,got});
      await wait(70);
    }
    const errors = rounds[name].filter(r=>r.got!==r.expected);
    console.log(name, examples.length-errors.length, '/',examples.length);
    return errors;
  }
  const firstErrors = await tryDraft('guide',await optimize());
  const nextErrors = await tryDraft('revised',await optimize(undefined,{guide:drafts.guide,errors:firstErrors}));
  await tryDraft('distilled',await distill(nextErrors));
  const winner = selectDraft(rounds);
  console.log('Proposed only', { ...winner, guide:drafts[winner.chosen] });
}

async function main() {
  const {values} = parseArgs({options:{
    learn:{type:'boolean'}, local:{type:'boolean'}, mistakes:{type:'boolean'},
  }});
  if (values.learn) {
    if (values.local || values.mistakes) throw Error('Run --learn independently of the exam');
    return learn();
  }
  const lock = await verifyConfirmation();
  const dev = await read('corrections.json');
  console.log(values.local?'Live local inference':'Offline replay of recorded student labels');
  console.log('Earlier failures used for prompt selection:');
  for (const [k,rows] of Object.entries(dev)) console.log(k, rows.filter(r=>r.got===r.expected).length, '/', rows.length);
  const {chosen,examples} = selectDraft(dev);
  console.log('Draft:',chosen,'| in-context examples:',examples.length);
  const {summary,rows,cases,pass} = await confirm({live:values.local});
  console.table(Object.fromEntries(Object.entries(summary).map(([key,r])=>[key,{
    correct:r.correct,total:r.total,pct:r.pct, gained:r.fixed.length, lost:r.lost.length,
    skipped:r.skip, missedHandoffs:r.deferMiss,
  }])));
  console.log('Primary:',lock.primary,'| need',lock.targetCorrect,'out of',lock.count,'|',pass?'met':'not met');
  if (values.mistakes) {
    for (const id of summary[lock.primary].misses) {
      const r = rows[id-1], c = cases[id-1];
      console.log(id,c.q,'expected',c.y,'got',r[lock.primary].got);
    }
  }
}
main().catch(e => { console.error(e.message);process.exitCode=2; });
