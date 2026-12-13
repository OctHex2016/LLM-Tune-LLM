import test from 'node:test';
import assert from 'node:assert/strict';
import {read,grade} from '../tuning/experiment.mjs';
import { basic,feedback,labelOf,keyFor,checkGuide } from '../tuning/second.mjs';
import { confirm,selectDraft,makePrompts,verifyConfirmation } from '../tuning/confirmation.mjs';

test('only earlier misses are used to optimize the second set of class descriptions', async () => {
  const expected=(await feedback()).map(r=>[r.request,r.correct]);
  const rounds=await read('corrections.json');
  assert.equal(expected.length,30);
  for (const [name,rows] of Object.entries(rounds)) {
    assert.deepEqual(rows.map(r=>[r.question,r.expected]), expected);
    assert.equal(rows.filter(r=>r.got===r.expected).length, {guide:23,revised:25,distilled:21}[name]);
  }
  const {chosen,examples}=selectDraft(rounds);
  assert.equal(chosen,'revised');
  assert.deepEqual(examples.map(e=>e.label),['both','defer','editxlsx']);
  assert.ok(examples.every(e=>expected.some(([q,y])=>q===e.q&&y===e.label)));
});

test('all three variants see the same question with the same label menu and no hidden answer', async () => {
  const {chosen,examples}=selectDraft(await read('corrections.json'));
  const prompts=makePrompts('請摘要 https://example.org/article。',checkGuide(await read(chosen+'.json')),examples);
  const digests=new Set();
  for (const messages of Object.values(prompts)) {
    assert.equal(messages.length,2);
    assert.equal(messages[1].content,'Request: 請摘要 https://example.invalid/article。\nLabel:');
    assert.deepEqual([...messages[0].content.matchAll(/^([a-z]+) = /gm)].map(m=>m[1]),Object.keys(basic));
    digests.add(keyFor(messages));
  }
  assert.equal(digests.size,3);
  assert.equal(labelOf(null),'skip');
  assert.equal(labelOf('both.'),'skip');
  assert.equal(labelOf('defer'),'defer');
});

test('both Cantonese cohorts are unique, balanced and separate from development data', async () => {
  const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  const prev = await read('../repro/examples.json');
  const seen=new Set(Object.values(prev).flatMap(v=>[...v.descriptions,...v.examples]).map(norm));
  for (const f of ['../data/test.json','../data/dev.json','../repro/questions.json']) {
    for(const {q} of await read(f)) seen.add(norm(q));
  }
  for (const phase of ['blind','confirm']) for (const letter of ['a','b']) {
    const cases=await read('hk-'+phase+'-'+letter+'.json');
    assert.equal(cases.length,140);
    for (const {q,lang} of cases) {
      assert.equal(lang,'hk');
      assert.match(q,/\p{Script=Han}/u);
      assert.ok(!seen.has(norm(q)));
      seen.add(norm(q));
    }
    for(const y of Object.keys(basic)) assert.equal(cases.filter(r=>r.y===y).length,10);
  }
});

test('replay uses the locked definitions and includes every skip and every handoff',async()=>{
  const locked=await verifyConfirmation();
  const {summary,rows,cases,pass}=await confirm();
  assert.equal(pass,summary[locked.primary].correct>=266);
  assert.equal(rows.length,280);
  assert.equal(locked.primary,'examples');
  for (const [k,r] of Object.entries(summary)) {
    assert.equal(r.total,280);
    assert.equal(r.correct,summary.original.correct+r.fixed.length-r.lost.length);
    assert.equal(r.skip,rows.filter(x=>x[k].got==='skip').length);
    assert.equal(r.deferMiss,rows.filter((x,i)=>cases[i].y==='defer'&&x[k].got!=='defer').length);
  }
  assert.throws(()=>grade(cases,[...rows].reverse(),{original:{}}));
});

test('recorded files and published paired counts match the sealed experiments', async () => {
  const { readFile } = await import('node:fs/promises');
  const { sha } = await import('../tuning/experiment.mjs');
  const result = await read('results.json');
  for (const [name, digest] of Object.entries(result.digests)) {
    assert.equal(sha(await readFile(new URL('../tuning/' + name, import.meta.url))), digest);
  }
  const { exam } = await import('../tuning/pipeline.mjs');
  const first = await exam(), second = await confirm();
  for (const [group, output] of [['first', first], ['second', second]]) {
    for (const [arm, r] of Object.entries(output.summary)) {
      assert.deepEqual(result[group][arm],{
        correct:r.correct,total:r.total,skip:r.skip,deferMiss:r.deferMiss,
        fixed:r.fixed.length,lost:r.lost.length,
      });
    }
  }
  assert.deepEqual(Object.values(first.summary).map(r=>r.correct),[243,246,253,256]);
  assert.deepEqual(Object.values(second.summary).map(r=>r.correct),[248,258,270]);
  assert.equal(first.pass,false);
  assert.equal(second.pass,true);
  assert.equal(second.summary.examples.deferMiss,0);
  assert.equal(second.summary.original.skip,9);
  assert.equal(second.summary.examples.skip,0);
});
