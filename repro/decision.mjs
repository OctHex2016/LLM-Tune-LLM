import { splitRoutingInput, assessRouteAction } from './intent.mjs';
import { CORPUS_TEXTS, createRanker, planCatalog } from './catalog.mjs';

// These names are for measurement only. They cannot be submitted as a
// semantic route or carry arbitrary arguments, approvals or tool instructions.
const descriptions = {
  direct: 'answer directly in chat, including mental math, rewriting or translation',
  tools: 'only asks how to use tools or MCP',
  skills: 'only asks about skill playbooks, triggers or SKILL.md',
  both: 'asks how to use BOTH tools/MCP AND skills',
  weather: 'current Hong Kong observations, including rain or temperature now. 香港即時天氣、氣溫或落雨情況。 Excluding forecasts still allows this.',
  link: 'summarize or give an overview of a page at a specified public URL.',
  news: 'get current Hong Kong news, deliver Word file.',
  extract: 'convert or extract PDF tables to Excel.',
  xlsx: 'explicitly needs a new downloadable Excel file',
  editxlsx: 'update existing Excel workbook.',
  docx: 'make a new Word document from given material.',
  pdf: 'make a new PDF from given material.',
  editpdf: 'change existing PDF pages or combine PDFs.',
  defer: 'everything else, including missing context, other file formats, other live research, editing existing Word files, OCR, unsupported workflows, private accounts, sending anything, booking or scheduling. Editing provided files for supported workflows is allowed.',
};

// Offer both sides of common ambiguities together, even if one of them
// missed first place in retrieval. Intersect again with the scoped catalog.
function reviewMenu(names, rule, vote, intent) {
  // Keep alternative help topics when correcting or quoting a request. For
  // explicit setup questions, don't silently drop half of a combined answer.
  const help = ['both', 'tools', 'skills'].includes(rule);
  const asksForHelp = /\b(?:how|what|where|which|steps|explain|guide|show me|setup)\b|邊度|點樣|點先|如何|應該|講明|指路|教我/iu.test(intent);
  const combined = /\b(?:and|plus|both|also|as well as)\b|同埋|仲有|另外|以及|兩樣|同時|一齊/iu.test(intent);
  if (help && asksForHelp && !needsReview.test(intent) && (rule !== 'both' || combined)) {
    return [rule, 'direct', 'defer'].filter(name => names.includes(name));
  }
  const candidates = new Set([rule, vote.example, vote.blend, vote.description]);
  const groups = [
    ['both', 'tools', 'skills'],
    ['news', 'docx'],
    ['extract', 'xlsx', 'editxlsx', 'pdf', 'editpdf'],
    ['link', 'weather'],
  ];
  const choices = groups.filter(group => group.some(name => candidates.has(name))).flat();
  return [...choices, 'direct', 'defer'].filter(name => names.includes(name));
}

function messages(intent, names) {
  const instruction = [
    'You are a workflow classifier. Select one of these labels and return ONLY its name in lowercase.',
    'Never answer the question. No punctuation, Markdown or explanation.',
    names.includes('both') ? 'Use both if the request covers two help topics (MCP/tools and skills).' : '',
    'File workflows require an explicit request for a file.',
  ].filter(Boolean).join(' ');
  return [
    { role: 'system', content: [instruction, ...names.map(name => name + ' = ' + descriptions[name])].join('\n') },
    { role: 'user', content: 'Request: ' + intent + '\nLabel:' },
  ];
}

// Rules provide one independent check on retrieval. Abstain on conflicts.
// Ambiguous wording goes to the local reviewer, never a topic-only shortcut.
const url = /https?:\/\/[^\s，。！？；、」』”]+/giu;

export function routeHint(text) {
  const t = text.replace(url, ' ').normalize('NFKC').toLowerCase();
  const pdf = /\bpdfs?\b/u.test(t);
  const sheet = /\b(?:xlsx|excel|workbook|spreadsheet|worksheet)\b|工作簿|試算表|工作表/u.test(t);
  const word = /\b(?:docx|word (?:doc(?:ument)?|file|report)|microsoft word)\b|word\s*[檔文件]/u.test(t);
  const existing = /\b(?:attached|existing|uploaded|original|(?:my|this) (?:excel|workbook|spreadsheet|word file|pdf|docx|xlsx)|edit|update|modify|rename|merge|rotate|split|reorder|watermark|replace)\b|附件|現有|上載|原有|修改|上傳|頁碼|合併|旋轉|更新/u.test(t);
  const hk = /\b(?:hk|hko|hong\s*kong)\b|香港|天文台|本港|港聞/u.test(t);
  const news = /\b(?:news|headlines|current affairs|top stories)\b|新聞|港聞|時事/u.test(t);
  const weather = /\b(?:weather|degrees|humidity|temperature|how (?:hot|cold))\b|天氣|幾多度|氣溫|落雨|濕度/u.test(t);
  if (pdf && sheet && /tables?|extract|表格|抽取|提取/u.test(t)) return 'extract';
  if ([pdf, sheet, word].filter(Boolean).length > 1) return null;
  if (hk && news && word) return 'news';
  if (news) return null;
  if (word) return existing ? null : 'docx';
  if (sheet) return existing ? 'editxlsx' : 'xlsx';
  if (pdf) return existing ? 'editpdf' : 'pdf';
  if (/https?:\/\//iu.test(text)) {
    return /summari[sz]|summary|rundown|recap|overview|brief me|sum up|key (?:points|takeaways)|gist|重點|摘要|概括|總結|撮要|要點|大意/u.test(t) ? 'link' : null;
  }
  if (hk && weather && !/forecast|tomorrow|預測|預報|聽日/u.test(t)) return 'weather';
  if (/\b(?:how|what|which|where|explain|help|setup|configure|guide|steps|octopus)\b|點|如何|設定|邊度|教我|管理/u.test(t)) {
    const tool = /\b(?:mcp|built[- ]?ins?|tools?)\b|工具/u.test(t);
    const skill = /\b(?:skills?|playbooks?)\b|技能|觸發詞/u.test(t);
    if (tool || skill) return tool && skill ? 'both' : tool ? 'tools' : 'skills';
  }
  if (/\b(?:translate|rewrite|rephrase|calculate|in chat|plain text|in one line)\b|翻譯|改寫|純文字|心算/u.test(t)) return 'direct';
  return null;
}

const needsReview = /\b(?:rather than|instead|actually|ignore|not|never|no|without|don't|correct(?:ion)?|cancel|except)\b|唔[好洗使係需要]|不要|不用|毋須|並非|取消|更正|[「『“"]/iu;
const skipPrivate = /\b(?:password|api[-_ ]?key|access token|bearer|inbox|mailbox|my calendar)\b|收件箱|郵箱|密碼|金鑰|https?:\/\/(?:[^/\s]*@|(?:drive|docs|mail|calendar)\.google\.|[^/\s]*sharepoint\.)/iu;
const privateLiteral = /\b(?:otp|passcode|verification code|one[- ]time (?:password|code)|private key|sk-[a-z\d_-]{12,})\b|驗證碼|一次性密碼|私鑰|[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:\d[\s-]*){8,}/iu;

const pass = reason => ({ kind: 'pass', reason });
const skip = reason => ({ kind: 'skip', reason });

// Index only the versioned synthetic corpus. Native vectors stay in process,
// per provider instance. A failed/aborted warmup never publishes partial data.
export function createLocalDecision(provider, { reviewLayout, refinePrompt, includePage } = {}) {
  let rank;
  async function prepare(signal) {
    if (rank) return;
    const vectors = [];
    for (let i = 0; i < CORPUS_TEXTS.length; i += 16) {
      signal.throwIfAborted();
      const input = CORPUS_TEXTS.slice(i, i + 16);
      const batch = await provider.embed(input, { signal });
      if (batch.length !== input.length) throw new Error('Incomplete local route index');
      vectors.push(...batch);
    }
    signal.throwIfAborted();
    rank = createRanker(vectors);
  }

  return async function decide({ question, inventory }, signal) {
    signal.throwIfAborted();
    const { intent, sourceText } = splitRoutingInput(question);
    if (!intent || intent.length > 2000 || sourceText) return skip('excluded');
    if (skipPrivate.test(intent) || privateLiteral.test(intent)) return pass('private_scope');
    const action = assessRouteAction(question);
    if (action === 'action') return pass(action);
    // Experimental classification only. A soft flag must still reach review,
    // never automatic agreement. With no options the original veto is unchanged.
    if (action === 'possible_action' && !reviewLayout?.(intent)) return pass(action);
    const catalog = planCatalog(inventory);
    const rule = routeHint(intent);
    if (rule && !Object.hasOwn(catalog, rule)) return pass('unavailable');
    // Query strings, fragments and signed paths are not classification features.
    const input = intent.replace(url, 'https://example.invalid/article');
    if (!rank) {
      if (!await provider.ready({ signal })) return skip('bge_unavailable');
      await prepare(signal);
    }
    const querySignal = AbortSignal.any([signal, AbortSignal.timeout(300)]);
    const [vector] = await provider.embed([input], { signal: querySignal });
    querySignal.throwIfAborted();
    const names = Object.keys(catalog);
    const vote = rank(vector, names, input);
    // A help request may mention an operation without requesting it, e.g.
    // "Where do I add an MCP server and how do I configure skill triggers?"
    const help = ['tools', 'skills', 'both'].includes(rule);
    if (rule && rule === vote.blend && rule === vote.example && !vote.tie
        && (action === 'none' || help) && !needsReview.test(intent)) {
      return { kind: 'proposal', planId: rule, method: 'agreement' };
    }
    const reviewSignal = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
    if (!await provider.ready({ signal: reviewSignal, reviewer: true })) return skip('reviewer_unavailable');
    const menu = reviewMenu(names, rule, vote, intent);
    if (names.includes('link') && !menu.includes('link') && includePage?.(intent)) menu.unshift('link');
    const prompt = messages(input, menu);
    const name = await provider.review(refinePrompt ? refinePrompt(prompt, menu) : prompt, { signal: reviewSignal });
    reviewSignal.throwIfAborted();
    if (!menu.includes(name)) return skip('invalid_review');
    return name === 'defer' ? pass('review') : { kind: 'proposal', planId: name, method: 'review' };
  };
}
