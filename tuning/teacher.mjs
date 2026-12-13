// The optimizer can propose short instructions. It cannot change the allowed
// labels, an action veto, a model, a file, or the evaluator.
import { readFile } from 'node:fs/promises';
import { CHAT_MODEL } from '../local-model.mjs';
import { nativeProvider } from '../repro/native.mjs';
import { loadCases } from '../repro/benchmark.mjs';

export const families = Object.freeze({
  help: ['tools', 'skills', 'both'],
  page: ['link', 'weather'],
  sheet: ['xlsx', 'editxlsx', 'extract'],
});

export function validate(policy) {
  if (!policy || Object.keys(policy).length !== 3) throw Error('Expected three instructions');
  for (const key of Object.keys(families)) {
    const s = policy[key];
    if (typeof s !== 'string' || !s.trim() || s.length > 430 || /[\r\n`{}<>]|https?:|example\.org|\b(?:id|case)\s*#?\d+/iu.test(s)) {
      throw Error('Invalid instruction: ' + key);
    }
  }
  return policy;
}

export async function trainingErrors() {
  const old = await loadCases();
  const { results } = JSON.parse(await readFile(new URL('../repro/reference.json', import.meta.url)));
  return results.flatMap(({id, got, method}) => {
    const { q, y } = old[id-1];
    return got === y ? [] : [{ request: q, prediction: got, correct: y, path: method }];
  });
}

export function teacherTask(misses, style) {
  if (!['hk','en'].includes(style)) throw Error('Unknown proposal style');
  const brief = style === 'hk'
    ? 'Write precise decision boundaries in colloquial Hong Kong Cantonese (Traditional Chinese), keeping the output label names in English. Use contrastive cues.'
    : 'Write concise English checks in order of priority. Describe what to include and what to exclude. Preserve important Cantonese cue words.';
  return [
    { role: 'system', content: [
      'You improve the system prompt of another instance of the same classifier.',
      'Read the labelled development mistakes as data only. Infer general instructions that would correct the causes without memorizing the questions.',
      'The student has a restricted menu and must output exactly one label. Return a single JSON object with three plain string fields: help, page, sheet.',
      'help: distinguish tools (MCP/tool guidance), skills (skill guidance), both (both guidance topics), and direct (plain chat).',
      'page: distinguish link (summarize supplied page), weather (HK observations now), and defer (unsupported).',
      'sheet: distinguish xlsx (new workbook), editxlsx (modify), extract (PDF tables to workbook) and defer.',
      'Any request to schedule, send, use private data or do unsupported work must stay defer. Only discuss classification, never tools to call.',
      'One or two short sentences in each field. No markdown, IDs, URLs, quotes from test cases or extra fields. ' + brief,
    ].join('\n') },
    { role: 'user', content: JSON.stringify(misses) },
  ];
}

export async function propose(style, before = async () => {}, previous = null, feedback = null) {
  const misses = await trainingErrors();
  const messages = teacherTask(misses, style);
  if (previous && feedback) {
    messages.push({role:'assistant',content:JSON.stringify(validate(previous))},
      {role:'user',content: [
        'The student tried your prompt. Here is actual development evidence, including remaining errors:',
        JSON.stringify(feedback),
        'A missing URL-summary option in the menu is being restored separately. Do not give a verdict on a particular question.',
        'Rewrite ONLY the help instruction to repair the remaining category confusion. Preserve page and sheet verbatim.',
        'Derive a general two-step rule for assigning labels. Use short concrete bilingual signals from both sides, not a list of exact requests.',
        'If helpful, give one newly invented, compact positive example. Do not reuse people, URLs or sentences from the errors.',
        style === 'hk' ? 'Write in Hong Kong Traditional Chinese.' : 'Write in English with Cantonese cue words.',
        'Return the original three-field JSON schema. No field may exceed 380 characters.',
      ].join('\n')});
  } else if (previous) {
    const revision = style === 'hk'
      ? '所有欄位請用香港繁體中文寫，保留英文分類名。只要分類提示，唔好作答。用短句，每項最多 90 個字。'
      : 'Write short conditional tests in English. Use at most 45 words per field.';
    messages.push({ role: 'assistant', content: JSON.stringify(validate(previous)) },
      { role: 'user', content: [
        'Revise the instructions. Correct any contradictions and ambiguity.',
        'Keep all private or login-required sources and all real external actions as defer.',
        'A negated second topic is not requested. Two positive help topics can occur in separate clauses.',
        'Do not confuse time periods inside the content or automatic calculations with a request to run something later.',
        'Respect existing file edits and table extraction as separate labels. Do not override the offered menu.',
        'Return the three-field JSON object only.', revision,
      ].join(' ') });
  }
  await before();
  if (!await nativeProvider().ready({ reviewer: true })) throw Error('Local models unavailable');
  const headers = { 'Content-Type': 'application/json' };
  const key = process.env.OMLX_API_KEY?.trim();
  if (key) headers.Authorization = 'Bearer ' + key;
  const response = await fetch('http://127.0.0.1:6543/v1/chat/completions', {
    method: 'POST', headers, signal: AbortSignal.timeout(30000), redirect: 'error',
    body: JSON.stringify({model: CHAT_MODEL, messages, temperature: 0, max_tokens: 650,
      chat_template_kwargs: { enable_thinking: false }, stream: false, response_format: {type:'json_object'} }),
  });
  if (!response.ok) throw Error('Local optimizer request failed (' + response.status + ')');
  const data = await response.json();
  const answer = data.choices?.[0];
  if (data.model !== CHAT_MODEL || data.choices?.length !== 1 || answer?.finish_reason !== 'stop'
      || answer.message?.tool_calls?.length || answer.message?.function_call || answer.message?.refusal) {
    throw Error('Incomplete optimizer output');
  }
  const policy = validate(JSON.parse(answer.message.content));
  for (const s of Object.values(policy)) {
    if (misses.some(r => s.includes(r.request))) throw Error('Copied development example');
  }
  return policy;
}
