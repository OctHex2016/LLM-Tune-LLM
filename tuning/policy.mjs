import { routeHint } from '../repro/decision.mjs';
import { families, validate } from './teacher.mjs';

export function includePage(intent) {
  return /https?:\/\//iu.test(intent) &&
    /summari[sz]|summary|overview|gist|recap|rundown|key points|重點|摘要|撮要|講咩|概括|大意|總結|要點/iu.test(intent);
}

// Hand-written intervention, measured separately from prompt optimization.
// Only a borderline spreadsheet-layout case may be sent for a single review.
// It cannot skip a hard veto or select a tool outside the existing menu.
export function reviewLayout(input) {
  if (!['xlsx','editxlsx'].includes(routeHint(input))) return false;
  const text = input.normalize('NFKC');
  if (/提醒|通知|排程|寄|電郵|傳送|上載去|上傳去|發畀|轉發|傳畀|手機|同步|定時|定期|逢|賬戶|帳戶|日曆|預約|自動(?:執行|更新|下載|發送|查|幫)|\b(?:schedule|run|remind|send|share|deliver|book|upload|sync|notify|automate|email|calendar|account|cron)\b/iu.test(text)) return false;
  return /自動(?:計算|加總|合計|求和|相加|計出)|每(?:個)?(?:月|日|星期|週|季|年)[^。！？,，]{0,9}(?:一行|一欄|一列|一格|一頁|分頁|各行)|\b(?:row|column|seats?|sheet|tab|cell)s? (?:for )?(?:each|per) (?:day|month|week|year|quarter)\b/iu.test(text);
}

export function applyAdvice(policy) {
  validate(policy);
  return (prompt, menu) => {
    const notes = Object.entries(families).filter(([, labels]) => labels.some(l => menu.includes(l)))
      .map(([k]) => policy[k]);
    if (!notes.length) return prompt;
    const instructions = [
      prompt[0].content, ...notes,
      'Use only the labels listed above. Always defer private access, sending or scheduling. Output a single label.',
    ].join('\n');
    return [{role:'system',content:instructions}, prompt[1]];
  };
}
