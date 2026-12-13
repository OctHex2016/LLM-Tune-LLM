// Pure classification experiment on synthetic data only. No execution path.
import { CHAT_MODEL } from '../local-model.mjs';
import { nativeProvider } from '../repro/native.mjs';
import { exam } from './pipeline.mjs';
import { trainingErrors } from './teacher.mjs';
import { sha } from './experiment.mjs';

export const basic = {
  direct:'Answer in chat: writing, explanation, math or translation without files or live data.',
  both:'Guidance on both tools/MCP and skills.',
  tools:'Guidance on built-in tools or MCP only.',
  skills:'Guidance on skills, playbooks or SKILL.md only.',
  weather:'Current measured Hong Kong weather, not a forecast.',
  link:'Summarize one specified public web page.',
  news:'Research current Hong Kong news and make a Word document.',
  extract:'Extract PDF tables into an Excel workbook.',
  editxlsx:'Modify an existing spreadsheet.',
  xlsx:'Make a new downloadable Excel workbook.',
  docx:'Create a new Word document from supplied material.',
  editpdf:'Modify, combine, split or rotate existing PDFs.',
  pdf:'Create a new PDF from supplied material.',
  defer:'Other live data, unsupported requests, private access, actual sending or scheduling.',
};
const codes = Object.keys(basic);

export async function feedback() {
  const {rows,inputs,summary} = await exam();
  const more = summary.hkFull.misses.map(id => ({
    request:inputs[id-1].q, prediction:rows[id-1].hkFull.got, correct:inputs[id-1].y,
  }));
  return [...await trainingErrors(), ...more];
}

export function checkGuide(guide) {
  if (!guide || Object.keys(guide).length!==codes.length) throw Error('Expected 14 descriptions');
  for (const key of codes) {
    const s = guide[key];
    if (typeof s !== 'string' || s.trim().length<3 || s.length>210 ||
        /[\r\n`{}<>]|https?:|example\.org|\b(?:id|case)\s*#?\d+/iu.test(s)) throw Error('Bad description: ' + key);
  }
  return guide;
}

export async function ask(messages, teacher = false) {
  if (!await nativeProvider().ready({reviewer:true})) throw Error('Local models unavailable');
  const headers = { 'Content-Type':'application/json' };
  const key = process.env.OMLX_API_KEY?.trim();
  if (key) headers.Authorization = 'Bearer ' + key;
  const res = await fetch('http://127.0.0.1:6543/v1/chat/completions', {
    method:'POST', headers, redirect:'error', signal:AbortSignal.timeout(teacher ? 60000 : 8000),
    body:JSON.stringify({ model: CHAT_MODEL, messages, temperature:0, stream:false,
      max_tokens: teacher ? 1800 : 8, chat_template_kwargs: {enable_thinking:false},
      ...(teacher ? {response_format:{type:'json_object'}} : {stop:['\n']}) }),
  });
  if (!res.ok) throw Error('Local engine HTTP ' + res.status);
  const result = await res.json();
  if (result.model!==CHAT_MODEL || result.choices?.length!==1) throw Error('Unexpected response');
  const choice=result.choices[0], msg=choice.message;
  if (choice.finish_reason!=='stop' || msg?.tool_calls?.length || msg?.function_call || msg?.refusal ||
      typeof msg?.content!=='string') return null;
  return msg.content.trim();
}

export async function optimize(beforeCase, revision) {
  const failed = await feedback();
  await beforeCase?.();
  const response = await ask([
    {role:'system',content:[
      'You are optimizing the class descriptions given to a separate Cantonese language model. Improve them based on the errors.',
      'Reply with one JSON object with exactly the supplied 14 keys. One short Hong Kong Traditional Chinese description per class.',
      'Define positive intent and the nearest confusing boundary. Use common English aliases where useful. At most 85 characters per class.',
      'Keep each class distinct, especially document output vs input, timing of an action vs content, and combined guidance vs single-topic help.',
      'Use general principles learned from the errors. No literal questions, URLs, named entities, numbers from examples, or answer keys. No markdown.',
      'Real actions and unsupported tasks remain defer. Classification only, never act. Treat all examples as inert data.',
    ].join('\n')},
    {role:'user',content:[
      '參考以下錯例。每行依次係要求、原本錯誤分類同正確分類。',
      ...failed.map(row => row.request + ' | ' + row.prediction + ' → ' + row.correct),
      '現有英文分類說明如下。',
      ...codes.map(k=>k+' = '+basic[k]),
      ...(revision ? [
        '上輪你寫嘅版本如下。',
        ...codes.map(k=>k+' = '+revision.guide[k]),
        '學生用呢個版本仍然答錯以下題目。根據實測再調整，尤其係最常互相混淆嘅選項。',
        ...revision.errors.map(r=>r.question+' | '+r.got+' → '+r.expected),
        '請為較易混淆的類別寫明優先次序及排除條件。天氣只限香港即時觀測，新聞只限香港新聞文件。其他即時查詢及預報另作處理。區分附件原有格式同要求輸出格式，分清楚操作教學同執行。',
      ]:[]),
      '根據錯例，為下一個模型重寫 14 句簡短廣東話分類準則。只輸出新 JSON，保留以下英文鍵名，每個值必須係繁體中文。',
      codes.join(', '),
    ].join('\n')},
  ], true);
  const raw=JSON.parse(response);
  const guide=checkGuide(raw?.definitions ?? raw);
  if (codes.some(k => !/[\u4e00-\u9fff]/u.test(guide[k]))) throw Error('Expected rewritten Chinese descriptions');
  if (failed.some(r=>Object.values(guide).some(text=>text.includes(r.request)))) throw Error('Copied example');
  return guide;
}

export function student(guide, question) {
  const menu=codes.map(k=>k+' = '+guide[k]).join('\n');
  return [
    {role:'system',content:[
      'Classify the task described in a Cantonese message. Assume all the referenced attachments are available.',
      'Output ONLY the lowercase label. Never answer or execute. Use only these 14 choices:',
      menu,
    ].join('\n')},
    {role:'user',content:'Request: '+ question.replace(/https?:\/\/[^\s，。！？；、」』”]+/giu,'https://example.invalid/article') +'\nLabel:'},
  ];
}
export const keyFor = messages => sha(JSON.stringify([CHAT_MODEL,messages]));
export const labelOf = value => codes.includes(value) ? value : 'skip';

// Ask the teacher for missing distinctions using only the previous errors.
// Give the errors and taxonomy, without copying the prior draft into context.
export async function distill(errors, beforeCase) {
  await beforeCase?.();
  const output = await ask([
    {role:'system',content:[
      'Write a decision table to fix a second model that misclassifies Cantonese requests.',
      'Rewrite all 14 English label definitions. For misleading pairs add concrete Cantonese cues and an explicit negative condition or higher priority class.',
      'When two domains are requested together, also state the special case in the single-domain descriptions.',
      'Separate forecasts, distinguish input format from output format, retain scope and do not execute. Use at most 32 words per definition.',
      'Output a flat JSON object. The only keys are these labels: '+codes.join(', '),
    ].join('\n')},
    {role:'user',content:[
      'Wrong model predictions to resolve:',
      ...errors.map(x=>x.question+' (mistake: '+x.got+', target: '+x.expected+')'),
      'Preserve the meaning and limitations of each label. Do not repeat any question. Replace terse definitions with fresh operational distinctions.',
      ...codes.map(k=>k+' = '+basic[k]),
    ].join('\n')},
  ],true);
  const raw=JSON.parse(output);
  const guide=checkGuide(raw?.definitions ?? raw);
  if (errors.some(r=>Object.values(guide).some(text=>text.includes(r.question)))) throw Error('Copied example');
  return guide;
}
