import {readFile,writeFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {labelOf,student,checkGuide,basic,ask,keyFor} from './second.mjs';
import {read,sha,grade} from './experiment.mjs';

const here = path => new URL(path,import.meta.url);
const arms = ['original','rewrite','examples'];

// Use the highest scoring draft on the 30 development failures. Only the
// first residual error per correct class is added to avoid repeated demos.
export function selectDraft(rounds) {
  const names=Object.keys(rounds);
  const errors = k=>rounds[k].filter(r=>r.got!==r.expected);
  const chosen=names.reduce((a,b)=>errors(a).length<=errors(b).length?a:b);
  const examples=new Map();
  for(const row of errors(chosen)){
    if (!examples.has(row.expected)) examples.set(row.expected,row.question);
  }
  return {chosen,examples:[...examples].map(([label,q])=>({label,q}))};
}

export function makePrompts(question, guide, examples) {
  const original=student(basic,question);
  const rewrite=student(guide,question);
  const samples=examples.map(r=>r.q+' → '+r.label);
  const content=[rewrite[0].content,'Labelled examples:',...samples,'Return one label only.'].join('\n');
  return {original,rewrite,examples:[{role:'system',content},rewrite[1]]};
}

export async function verifyConfirmation() {
  const lock=await read('confirmation-lock.json');
  for(const [name,digest] of Object.entries(lock.files)){
    if(sha(await readFile(here('../'+name)))!==digest) throw Error('Frozen file changed: '+name);
  }
  return lock;
}

export async function confirm({live=false,beforeCase,progress,record}={}) {
  const lock=await verifyConfirmation();
  const {chosen,examples}=selectDraft(await read('corrections.json'));
  if(chosen!==lock.chosen) throw Error('Prompt selection mismatch');
  const guide=checkGuide(await read(chosen+'.json'));
  const cases=[];
  for(const [file,digest] of Object.entries(lock.sets)){
    const data=await readFile(here(file));
    if(sha(data)!==digest) throw Error('Exam file changed');
    cases.push(...JSON.parse(data));
  }
  if(!cases.length || cases.length!==lock.count) throw Error('Wrong case count');
  const transcript=live?[]:await read('confirmation-outputs.json');
  const rows=[];
  let n=0;
  for(const [i,q] of cases.map(c=>c.q).entries()){
    const prompts=makePrompts(q,guide,examples);
    const row={id:i+1};
    // Rotate order to distribute warm-up and scheduling effects.
    for(let j=0;j<arms.length;j++){
      const key=arms[(i+j)%arms.length], input=prompts[key], hash=keyFor(input);
      let got;
      if(live){
        await beforeCase?.();
        got=labelOf(await ask(input));
        transcript.push({hash,got});
        await wait(45);
      }else{
        if(transcript[n]?.hash!==hash)throw Error('Wrong replay input at '+n);
        got=transcript[n].got;
      }
      n++;
      row[key]={got,method:'review'};
    }
    rows.push(row);
    progress?.(i+1);
  }
  if(n!==transcript.length)throw Error('Unexpected model outputs');
  if(record && live) await writeFile(record,JSON.stringify(transcript,null,2)+'\n',{flag:'wx'});
  const summary=grade(cases,rows,Object.fromEntries(arms.map(k=>[k,true])));
  return {summary,rows,cases,pass:summary[lock.primary].correct>=lock.targetCorrect};
}
