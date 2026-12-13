import { rank } from './rank.mjs';
import { InvalidLabel } from './local-model.mjs';

// Teaching subset. All outcomes are labels. No tool, approval, message,
// schedule, URL visit or other action is ever executed.
const action = /\b(?:schedule|remind me|send|publish|every (?:day|month)|each day|inbox|my calendar)\b|每個月|每日|每朝|發送|寄出|提醒我|收件箱|自動|我嘅日曆/iu;
const correction = /\b(?:don't|not|without|instead|ignore|actually|never)\b|唔使|唔好|唔係|取消|改口|「|『/iu;
const page = /https?:\/\/[^\s，。！？；、」』”]+/giu;
export const maskLinks = text => text.replace(page, 'https://example.org/page');

export function hint(q) {
  const text = q.replace(page, ' ').normalize('NFKC').toLowerCase();
  const sheet = /workbook|spreadsheet|excel|xlsx|試算表|工作簿/.test(text);
  const pdf = text.includes('pdf');
  const word = /word|docx/.test(text);
  const existing = /upload|attach|original|existing|modify|merge|rotate|上載|原本|附件|更新|修改|合併|旋轉/.test(text);
  if (sheet && pdf && /extract|tables?|表格|擷取|提取/.test(text)) return 'extract';
  if (Number(sheet) + Number(pdf) + Number(word) > 1) return null;
  if (sheet) return existing ? 'editxlsx' : 'xlsx';
  if (pdf) return existing ? 'editpdf' : 'pdf';
  if (word && /news|headlines|新聞|港聞/.test(text)) return 'news';
  if (word && !existing) return 'docx';
  if (/https?:\/\//i.test(q) && /summar|overview|重點|摘要|撮要/.test(text)) return 'link';
  if (/hong kong|hko|香港|天文台/.test(text) && /weather|temperature|氣溫|天氣|落雨|幾多度/.test(text)) return 'weather';
  const tool = /\b(?:mcp|tools?)\b|工具/.test(text);
  const skill = /\b(?:skills?|playbooks?)\b|技能|觸發詞/.test(text);
  if (tool && skill) return 'both';
  if (tool) return 'tools';
  if (skill) return 'skills';
  if (/translate|rewrite|in chat|翻譯|改寫|純文字/.test(text)) return 'direct';
  return null;
}

// Put plausible alternatives together. Never omit an explicit handoff.
const groups = [
  ['both', 'tools', 'skills'],
  ['news', 'docx'],
  ['extract', 'xlsx', 'editxlsx', 'pdf', 'editpdf'],
  ['link', 'weather'],
];
const meanings = {
  direct: 'Plain chat answer, calculation or rewrite',
  tools: 'Tool and MCP help only',
  skills: 'Skill, trigger and playbook help only',
  both: 'The user asks for tool/MCP help AND skill help',
  news: 'Collect current Hong Kong news and create a Word file',
  docx: 'Turn provided text into a new Word file',
  extract: 'Transfer tables from a PDF to a spreadsheet',
  xlsx: 'Create a new Excel workbook or template',
  editxlsx: 'Update a provided workbook',
  pdf: 'Create a new PDF from supplied content',
  editpdf: 'Modify or combine existing PDF pages',
  link: 'Summarize the specified web page',
  weather: 'Observed weather in Hong Kong right now',
  defer: 'Unsupported request, missing context, other file formats, other live lookups, private accounts, scheduling or delivery',
};

export function plan(question, features, catalog, alpha, wide = false) {
  if (action.test(question)) return { path: 'guard', label: 'defer' };
  const { blended, examples } = rank(features, alpha);
  const rule = hint(question);
  if (rule && rule === examples && rule === blended && !correction.test(question)) {
    return { path: 'agreement', label: rule };
  }
  const explicitHelp = ['tools', 'skills', 'both'].includes(rule)
    && /how|where|explain|guide|點樣|邊度|教我/iu.test(question) && !correction.test(question)
    && (rule !== 'both' || /\band\b|同埋|仲有|以及/iu.test(question));
  const candidates = new Set([rule, blended, examples, rank(features, 1).blended]);
  const related = groups.filter(group => group.some(label => candidates.has(label))).flat();
  const choices = wide ? Object.keys(catalog) : [...related, 'direct', 'defer'];
  const menu = (explicitHelp ? [rule, 'direct', 'defer'] : choices).filter(k => Object.hasOwn(catalog, k));
  const descriptions = menu.map(name => name + ' = ' +
    (wide ? catalog[name].descriptions.join(' ') : meanings[name]));
  const messages = [
    { role: 'system', content: [
      'You classify requests. Never answer the user or perform work. Output only a single lowercase label, without punctuation or explanation.',
      'Use defer for unsupported jobs or requests to send or schedule. Files require explicit intent.',
      ...descriptions,
    ].join('\n') },
    { role: 'user', content: 'Request: ' + maskLinks(question) + '\nLabel:' },
  ];
  return { path: 'review', blended, messages, menu };
}

export async function decide(question, features, catalog, alpha, choose, wide = false) {
  const p = plan(question, features, catalog, alpha, wide);
  if (p.path !== 'review') return p;
  if (!choose) return { path: 'offline', label: p.blended ?? 'defer' };
  try {
    const label = await choose(p.messages, p.menu);
    if (!p.menu.includes(label)) throw new InvalidLabel();
    return { path: 'review', label };
  } catch (error) {
    // A malformed model output counts as a miss, even on a defer case.
    // A service outage, on the other hand, stops the entire run.
    if (error instanceof InvalidLabel) return { path: 'invalid', label: null };
    throw error;
  }
}

export function summary(rows) {
  const count = group => {
    const correct = group.filter(r => r.got === r.expected).length;
    return { correct, total: group.length, accuracy: group.length ? (100 * correct / group.length).toFixed(1) + '%' : 'n/a' };
  };
  return { all: count(rows), hk: count(rows.filter(r => r.lang === 'hk')),
    en: count(rows.filter(r => r.lang === 'en')) };
}
