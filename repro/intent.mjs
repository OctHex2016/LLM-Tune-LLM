// Pure single-turn intent checks for routing. These rules never execute or authorize actions.

const CONTROL_BLOCK = /^\s*\[[^\]]*?(?:MODE|ONLINE|OFFLINE|EXPERT|GUIDANCE|GUIDE|DISABLED TOOLS|VOICE REPLY|FOLLOW-?UP|STEERING UPDATE|AGENT|REVIEW|SKILL|SOURCE QUOTES)[^\]]*\]\s*/iu;
const DOCUMENT_HEADING = /^[ \t]*(?:#{1,6}[ \t]+)?(?:[^\n]{0,80}?[ \t]+)?(?:privacy[ \t]+policy|terms[ \t]+(?:of[ \t]+(?:service|use)|and[ \t]+conditions)|私隱政策|隐私政策|隱私政策|服務條款|服务条款)[ \t]*[:：]?[ \t]*$/imu;
const SOURCE_HEADING = /^[ \t]*(?:#{1,6}[ \t]+)?(?:pasted[ \t]+(?:text|document)|(?:source|document|policy|reference)[ \t]+(?:text|content)|(?:provided|supplied|quoted)[ \t]+(?:text|document)|(?:text|document|source|reference[ \t]+material)[ \t]+below|以下(?:是|係)?(?:文件|原文|資料|资料|內容|内容)|(?:貼上|贴上|提供)(?:嘅|的)?(?:文件|原文|內容|内容))[ \t]*[:：]?[ \t]*$/imu;

/**
 * Split clearly delimited supplied material from task instructions. Unmarked
 * ordinary multi-paragraph instructions stay intact. Length alone is never a
 * reason to discard part of a request. sourceOffset addresses the original
 * input, and sourceText retains the source verbatim (including its heading).
 */
export function splitRoutingInput(value = '') {
  const original = String(value || '');
  let text = original;
  for (let i = 0; i < 20 && CONTROL_BLOCK.test(text); i += 1) text = text.replace(CONTROL_BLOCK, '');
  const baseOffset = original.length - text.length;
  const spans = [];
  const add = (start, end, title = '') => spans.push({ start, end, title });
  const attachment = /(?:^|\n)[ \t]*(?:--- ATTACHED:|\[Attached file(?: error)?:|\[WORK FILE)/iu.exec(text);
  if (attachment) {
    add(attachment.index, text.length, text.slice(attachment.index).match(/(?:ATTACHED:|Attached file(?: error)?:)\s*([^\n]+)/iu)?.[1]?.replace(/\s*---\s*$/u, '') || 'Attached document');
    text = text.slice(0, attachment.index);
  }
  // A closed source block can have further user instructions after it.
  for (const match of text.matchAll(/^[ \t]*---[ \t]*BEGIN[ \t]+(?:SOURCE|DOCUMENT|QUOTED TEXT)[ \t]*---[^\n]*\n[\s\S]*?(?:^[ \t]*---[ \t]*END[ \t]+(?:SOURCE|DOCUMENT|QUOTED TEXT)[ \t]*---[ \t]*$|(?![\s\S]))/gimu)) add(match.index, match.index + match[0].length);
  for (const match of text.matchAll(/<(source|document|quoted_text)>[\s\S]*?<\/\1>/giu)) add(match.index, match.index + match[0].length);
  for (const match of text.matchAll(/```[^\n`]*\n?[\s\S]*?(?:```|$)/gu)) add(match.index, match.index + match[0].length);
  for (const match of text.matchAll(/^[ \t]*>[^\n]*(?:\n[ \t]*>[^\n]*)*/gmu)) add(match.index, match.index + match[0].length);
  // String offsets must remain UTF-16 offsets, as returned by RegExp.index.
  let masked = text;
  for (const { start, end } of spans.filter(span => span.start < text.length).sort((a, b) => b.start - a.start)) masked = masked.slice(0, start) + masked.slice(start, end).replace(/[^\n]/g, ' ') + masked.slice(end);
  const heading = [DOCUMENT_HEADING.exec(masked), SOURCE_HEADING.exec(masked)]
    .filter(match => match && !/\b(?:explain|summari[sz]e|analy[sz]e|review|create|write|draft|compare|check|translate)\b|^(?:\s*#{1,6}\s*)?\s*(?:please\s+)?use\b|請|请|幫我|帮我/iu.test(match[0]))
    .sort((a, b) => a.index - b.index)[0];
  if (heading) add(heading.index, text.length, heading[0].trim().replace(/^#{1,6}\s*/u, '').replace(/[:：]$/u, ''));
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const span of spans) {
    const prior = merged.at(-1);
    if (prior && span.start <= prior.end) { prior.end = Math.max(prior.end, span.end); prior.title ||= span.title; }
    else merged.push({ ...span });
  }
  let intent = original.slice(baseOffset);
  for (const span of [...merged].reverse()) intent = intent.slice(0, span.start) + '\n' + intent.slice(span.end);
  const first = merged[0];
  return {
    intent: intent.trim(),
    sourceText: merged.map(span => original.slice(baseOffset + span.start, baseOffset + span.end)).join('\n\n'),
    sourceTitle: first?.title || '',
    sourceOffset: first ? baseOffset + first.start : -1,
  };
}

function workspaceGoogleIntentText(question = '') {
  return String(question || '').split(/\n\s*--- ATTACHED:/iu)[0]
    .replace(/```[\s\S]*?```/gu, '').replace(/^>.*$/gmu, '').trim();
}
function isWorkspaceGoogleReadRequest(question = '') {
  const q = workspaceGoogleIntentText(question);
  if (!q || /(?:\b(?:implement|develop|debug|OAuth|SMTP|source code|how (?:to|do I)|set ?up|configure)\b|設定|設置|設定教學|開發|修改程式|點樣連|如何連)/iu.test(q)) return false;
  const service = /(?:\bGoogle\s+(?:Drive|Sheets|Docs|Slides|Contacts|Tasks|Chat|Workspace)\b|\bmy\s+(?:Drive|contacts|tasks)\b|(?:我|本|呢個|這個).{0,12}(?:雲端硬碟|通訊錄|Google)|https:\/\/(?:drive|docs)\.google\.com\/)/iu.test(q);
  const action = /(?:\b(?:read|find|search|list|show|summari[sz]e|check|get|download|export|analyse|analyze|use|open)\b|讀|睇|搵|搜尋|搜索|列出|顯示|查看|檢查|摘要|總結|下載|匯出|分析|使用|打開)/iu.test(q);
  return service && action;
}

// Connection metadata is sufficient for a permissions check, but never for a
// request to read/summarize actual private resources. Product names alone do
// not turn “check Google Tasks permissions” into a task-list read.
function requiresWorkspaceGoogleDataRead(question = '') {
  if (!isWorkspaceGoogleReadRequest(question)) return false;
  const q = workspaceGoogleIntentText(question);
  const metadata = /\b(?:connection|connectivity|permissions?|capabilit(?:y|ies)|scopes?|grants?|authorization|authorisation|access)\b|連線|連接|權限|授權/iu.test(q);
  const request = q.replace(/\bGoogle\s+(?:Drive|Sheets|Docs|Slides|Contacts|Tasks|Chat|Workspace)\b/giu, '');
  const content = /\bGoogle\s+Tasks\s+list\b/iu.test(q)
    || /\b(?:files?|documents?|spreadsheets?|rows?|cells?|folders?|presentations?|messages?|events?|contacts|tasks|spaces|contents?|reports?|attachments?)\b|文件|檔案|試算表|名單|內容|報告|附件|訊息|任務|通訊錄|https:\/\/(?:drive|docs)\.google\.com\//iu.test(request);
  return !metadata || content;
}

function deliverableIntentText(value = '') {
  return String(value).replace(/```[\s\S]*?(?:```|$)/gu, ' ')
    .replace(/https?:\/\/[^\s"'<>]+/giu, 'source link')
    .replace(/(?<![\p{L}\p{N}_-])[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.(?:pdf|docx|pptx|xlsx|csv)\b(?=\s*[,;:，；：]\s*(?:p\s*\d+\b|(?:physical\s+)?pages?\s+\d+\b|第\s*\d+\s*[頁页]))/giu, 'source document')
    .replace(/(?:不用|毋須|無須|无需|無需|不要|不需要|唔使|不做|不製作|不制作)\s*(?:(?:再|重新|重做|另外|新|製作|制作|生成|建立|產生|产生|輸出|输出|做)\s*){0,4}\b(?:pptx|docx|pdf|csv|xlsx|powerpoint)\b/giu, 'excluded format')
    .replace(/\b(?:no|without|do not|don't|not making|not creating)\s+(?:(?:new|another|create|make|generate|produce)\s+){0,3}(?:pptx|docx|pdf|csv|xlsx|powerpoint)\b/giu, 'excluded format')
    .replace(/(?:《|〈|「|『)[^》〉」』\n]{1,120}\.(?:pdf|docx|pptx|xlsx|csv)(?:》|〉|」|』)/giu, 'source document')
    .replace(/(?:\b(?:sample|source|reference|attached|uploaded)\b|樣本|样本|參考|参考|提供的)\s*[\p{L}\p{N}_-]+\.(?:pdf|docx|pptx|xlsx|csv)\b/giu, 'source document')
    .replace(/\bPDF\s*(?:(?:及|和|與|与|and)\s*(?:印刷|printed)\s*)?(?:頁碼|页码|頁數|页数|page\s+numbers?|pages?\b)(?:\s*\d+(?:[–—-]\d+)?)?/giu, 'source reference')
    .replace(/\bPDF\s*(?:第\s*)?\d+\s*(?:[–—-]\s*\d+\s*)?(?:頁|页|pages?)?/giu, 'source reference')
    .replace(/\b(?:from|using|based on|read|process|convert)\s+(?:(?:an?|the|attached|source|uploaded)\s+){0,3}(?:pdf|docx|xlsx|csv|pptx)\b/giu, 'source document')
    .replace(/(?:根據|根据|使用|讀取|读取|處理|处理|將|将|把)(?:這份|这份|附件|一個|一个|以下|合成|問卷|问卷)*\s*(?:pdf|docx|xlsx|csv|pptx)\b/giu, '來源文件');
}

function isScheduledWorkflowRequest(question = '') {
  const text = deliverableIntentText(question)
    .replace(/^\s*>.*$/gm, ' ')
    .replace(/"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』/gu, ' ')
    .replace(/(?:^|[\s(:])'[^'\n]*'|`[^`\n]*`/gu, ' ')
    .trim();
  if (!text || /\b(?:do\s+not|don['’]t|never|without)\s+(?:(?:create|add|set\s+up|enable)\s+)?(?:a\s+|any\s+|another\s+)?(?:schedule|automate|cron|automation|(?:scheduled|recurring)\s+(?:job|task))\b/iu.test(text)
      || /(?:不要|唔好|毋須|無需|无需|不用)(?:建立|新增|設定|设置|啟用|启用)?(?:排程|定時|定时|自動化|自动化|cron)/iu.test(text)
      || /^(?:explain\b|describe\b|how\s+(?:do\s+I|can\s+I|to)\b|what\s+(?:is|are)\b|如何|怎樣|怎样|點樣)/iu.test(text)) return false;
  if (/^(?:please\s+)?(?:summari[sz]e|translate|rewrite|review|explain|describe|analy[sz]e)\b[\s\S]{0,180}\b(?:following|provided|supplied|quoted|example|sample|source|sentence|passage)\b/iu.test(text)
      || /^(?:請|请)?(?:總結|总结|翻譯|翻译|改寫|改写|解釋|解释|分析|審閱|审阅).{0,60}(?:以下|下列|原文|引文|來源|来源|例子|樣本|样本)/u.test(text)) return false;
  const recurrence = /\b(?:(?:every|each)\s+(?:(?:\d+|other)\s+)?(?:days?|mornings?|evenings?|nights?|weeks?|weekdays?|weekends?|months?|hours?|Mondays?|Tuesdays?|Wednesdays?|Thursdays?|Fridays?|Saturdays?|Sundays?)|daily|weekly|monthly|hourly|nightly)\b|(?:每天|每日|每朝|每晚|每週|每周|每星期|每月|每小時|每小时)/giu;
  const matches = [...text.matchAll(recurrence)];
  if (!matches.length) return false;
  // An explicit request to schedule an action can place its cadence anywhere.
  if (/(?:^|[.!?。！？\n])\s*(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:schedule|automate)\b|\b(?:set\s+up\s+(?:a\s+)?(?:cron|recurring|scheduled)|create\s+(?:a\s+)?(?:cron|recurring|scheduled)|add\s+(?:a\s+)?cron)\b|(?:安排|設定|设置|建立|新增|啟用|启用).{0,16}(?:排程|定時|定时|自動|自动)|(?:排程|定時|定时).{0,12}(?:執行|执行|運行|运行)/iu.test(text)) return true;
  // "Daily updates" describes content. "Every day at 4, check ..." is an
  // instruction. Require an action after the cadence, not a noun before it.
  return matches.some(match => {
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    const naturalCommand = !before.trim() || /(?:^|[.!?。！？\n])\s*(?:please\s+|can\s+you\s+|could\s+you\s+|請|请|幫我|帮我)?$/iu.test(before);
    return naturalCommand && /^(?:\s|[,，:：]|at\b|\d|[aApP][mM]\b|Hong\s+Kong\b|HKT\b|time\b|香港|時間|时间|點|点|時|时|分|早上|上午|下午|晚上|凌晨|[+/.\-]){0,160}(?:check|monitor|refresh|update|run|download|review|summari[sz]e|generate|create|produce|send|notify|fetch|collect|sync|檢查|检查|監察|监察|監測|监测|更新|執行|执行|下載|下载|審閱|审阅|總結|总结|生成|製作|制作|發送|发送|通知|同步)/iu.test(after);
  });
}

const PROVIDER = /\b(?:open\s*rice|open\s*table|hk\s*ticketing|hk\s*tv\s*mall|ticketmaster)\b|開飯喇|快達票/iu;
const LIVE_LOOKUP = /\b(?:search|find|browse|open|visit|look\s*up|check|availability|available|listings?|tickets?|prices?|stock|menu)\b|查|搵|找|搜尋|搜索|瀏覽|浏览|逛|睇|看看|打開|打开|有冇|有沒有|有无|有無|餘票|余票|有位|價錢|价格|庫存|库存/iu;

function authoredText(value = '') {
  return String(value || '').split(/\n\s*---\s*(?:ATTACHED|附件)|\n\s*\[(?:Attached|Audio|Video)\b/iu)[0]
    .replace(/```[\s\S]*?(?:```|$)/gu, ' ')
    .replace(/^\s*>.*$/gmu, ' ')
    .replace(/^\s*\[(?:MODE|ONLINE|EFFORT|SOURCE)[^\]]*\]\s*/gimu, '')
    .trim();
}

function directConsumerRequest(value = '') {
  let text = authoredText(value);
  if (!text) return false;
  // Source names and action verbs inside a writing request are its subject,
  // not authority to operate a merchant page.
  const writing = /\b(?:write|draft|rewrite|translate|summari[sz]e|explain|describe|design|develop|implement|build|create|make|generate)\b|撰寫|撰写|草擬|草拟|改寫|改写|翻譯|翻译|總結|总结|解釋|解释|設計|设计|開發|开发|建立|製作|制作|生成|寫|写|整(?:個|份|一)/iu.test(text);
  const writtenOutput = /\b(?:pptx?|powerpoint|docx|xlsx|pdf|slides?|presentation|spreadsheet|article|essay|report|template|email|message|review|recommendations?|guide|story|poem|code|function|feature|app|website|plan|form)\b|簡報|简报|投影片|文章|報告|报告|範本|范本|模板|電郵|邮件|訊息|信息|介紹|介绍|推介文|推薦文|推荐文|攻略|指南|故事|程式|代码|代碼|功能|網站|网站|方案|表格/iu.test(text);
  if (writing && writtenOutput) return false;
  if (/\b(?:write|draft|rewrite|translate|summari[sz]e|explain|describe)\b|撰寫|撰写|草擬|草拟|改寫|改写|翻譯|翻译|總結|总结|解釋|解释/iu.test(text)) return false;
  if (/\b(?:recommend|suggest|recommendations?)\b|推介|推薦|推荐/iu.test(text)
    && !/\b(?:and|then)\s+(?:book|reserve|buy|purchase)\b|(?:再|然後|然后|並|并)\s*(?:幫我|帮我)?\s*(?:訂|订|買|买)/iu.test(text)) return false;
  if (/\b(?:appraisal|CDP|DPO|survey|questionnaire|API|SDK|documentation)\b|考績|考绩|評核|评核|問卷|问卷/iu.test(text)) return false;
  if (/\b(?:how\s+(?:do|can|should|to)|what\s+(?:is|are)|explain|why)\b|點樣|如何|係咩|是什麼|是甚麼|是什么|介紹一下/iu.test(text)) return false;
  if (/(?:訂位|订位|訂票|订票|買票|买票|填表|購物|购物)(?:流程|方法|功能|系統|系统)|\b(?:booking|ticketing|checkout)\s+(?:process|system|feature)\b/iu.test(text)) return false;
  text = text
    .replace(/\b(?:do\s+not|don't|never|no\s+need\s+to)(?:\s+want\s+to)?\s+(?:book|reserve|buy|purchase|checkout|fill|submit)\b[^,.;!?\n]*/giu, ' ')
    .replace(/(?:唔好|不要|毋須|毋须|不用|不需要|唔使)\s*(?:幫我|帮我)?\s*(?:訂|订|預約|预约|買|买|購|购|落單|落单|填|提交)[^，,。；;!?！？\n]*/gu, ' ');
  if (!text.trim()) return false;
  if (PROVIDER.test(text) && LIVE_LOOKUP.test(text)) return true;
  if (PROVIDER.test(text) && /^(?:(?:please|pls|請|请)\s*)?(?:open\s*rice|open\s*table|hk\s*ticketing|hk\s*tv\s*mall|ticketmaster|開飯喇|快達票)[?？!！.。\s]*$/iu.test(text)) return true;
  if (/\b(?:book|reserve)\s+(?:(?:me|us|a|an|the|some|two|three|four|\d+)\s+){0,4}(?:table|restaurant|dinner|lunch|tickets?|seats?|hotel|room|flight)\b/iu.test(text)) return true;
  if (/\bmake\s+(?:me\s+)?(?:a\s+)?reservation\b/iu.test(text)) return true;
  if (/^(?:(?:please|pls|can\s+you|could\s+you|would\s+you|help\s+me|I\s+want\s+you\s+to)\s+)*(?:buy|purchase|order)\s+\S/iu.test(text)) return true;
  if (/\b(?:buy|purchase|order)\s+(?:me\s+|us\s+)?(?:tickets?\b|[^\n.!?]{0,90}\b(?:online|from\s+(?:a|the)?\s*(?:store|shop)|on\s+\S+|for\s+me)\b)/iu.test(text)) return true;
  if (PROVIDER.test(text) && /\b(?:book|reserve|buy|purchase|order|checkout)\b|訂|订|買|买|購|购|預約|预约|落單|落单/iu.test(text)) return true;
  if (/(?:幫我|帮我|替我|代我|請|请)?\s*(?:訂位|订位|訂枱|订枱|訂台|订台|訂餐廳|订餐厅|訂票|订票|買票|买票|購票|购票|代買|代买|買嘢|买嘢|落單|落单)|(?:預訂|预订|預約|预约).{0,18}(?:餐廳|餐厅|枱|台|座位|門票|门票)|(?:幫我|帮我|替我|代我).{0,18}(?:買|买|購買|购买)/u.test(text)) return true;
  if (/(?:幫我|帮我|替我|代我|請|请).{0,18}(?:訂|订).{0,24}(?:餐廳|餐厅|枱|台|座位|票)/u.test(text)) return true;
  const formAction = /\b(?:fill\s*(?:in|out)?|complete|submit)\s+(?:(?:a|the|this|that|online|web|application|registration)\s+){0,4}form\b|(?:填(?:寫|写)?|填好|提交).{0,8}(?:表格|表單|表单)|填表/iu.test(text);
  if (formAction && !/\b(?:docx|xlsx|pdf|spreadsheet|attachment|attached|template)\b|附件|範本|范本|模板|試算表|试算表/iu.test(text)) return true;
  return false;
}

// The router passes no history. Keep both text normalization passes.
function isConsumerRequest(question = '') {
  return directConsumerRequest(authoredText(question));
}

const QUOTE = /"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|「[^」\n]*」|『[^』\n]*』|`[^`\n]*`|(?<![\p{L}\p{N}])'[^'\n]*'(?![\p{L}\p{N}])/gu;
const CLAUSE = /[\n,;!?。！？；，]|\.(?=\s|$)|\b(?:but|instead|however|then)\b|但係|但是|不過|不过|然後|然后|跟住|之後|之后/iu;
const EXPLAIN = /\b(?:explain|describe|how (?:do i|can i|to|should i)|where (?:do i|can i|to)|what (?:is|are)|tutorial|instructions for|steps to|translate|rewrite|rephrase)\b|解釋|解释|如何|點樣|怎樣|怎样|教我|教學|翻譯|翻译|改寫|改写/iu;
const NEGATED = /\b(?:do not|don['’]t|never|not to|without|no need to)\b|唔[好使洗駛]|毋須|不要|不用|無需|无需|不需要/iu;
const DRAFT = /\b(?:draft|write|compose)\b.{0,60}\b(?:note|e-?mail|message|letter|text)\b|草擬|草拟|撰寫|撰写/iu;
const ADDITIONAL_ACTION = /\band (?:now |also )?(?:send|forward|publish|schedule|buy|book|run)\b|再(?:寄|發|发|傳|传|設定|设置)/iu;

// "Daily" on its own can just describe the supplied bulletin or worksheet.
const CADENCE = /\b(?:(?:every|each)\s+(?:\w+\s+)?(?:minutes?|hours?|days?|mornings?|evenings?|nights?|weekends?|weeks?|months?|years?|\w+days?)|on (?:weekdays|weekends)|recurring)\b|每(?:隔|逢|[一二三四五六七八九十\d]*個?(?:星期|分鐘|分钟|小時|小时|日|天|朝|晚|週|周|月|年))/iu;
const FREQUENCY = /\b(?:hourly|daily|nightly|weekly|monthly|annually)(?=\s*(?:$|at\b|from\b|starting\b|until\b|for\b))/iu;
const RUN = /\b(?:set (?:it |this |that )?up|check|run|fetch|update|monitor|refresh|repeat|generate|download|collect|sync)\b|自動|自动|查|睇|查看|更新|執行|执行|下載|下载|監察|监测|重複|重复/iu;
const SCHEDULE = /\b(?:schedule|reschedule|automate|remind me|set (?:up )?(?:a |the )?(?:reminder|alarm|timer|cron)|(?:create|cancel|remove|edit|disable|enable) (?:my |the |a )?(?:recurring |scheduled )?(?:job|task|reminder|event))\b|排程|定時|定时|提醒我|通知我|鬧鐘|闹钟/iu;
const DELIVER = /\b(?:send|forward|notify|publish|upload|submit|deliver|post (?:it|to|on|the)|share (?:it|this|the|my)|(?:text|e-?mail|message|mail|whatsapp) (?:it|that|this|me|the|our|my|her|him|to))\b|(?:send|whatsapp|email|寄|傳|传|發|发|轉發|转发|分享|電郵|电邮)\s*(?:送|到|去|出|畀|俾|給|给|我|佢|他|她)|(?:郵寄|轉寄|转寄|發佈|發布|发布|上傳到|上載到|提交|通知)/iu;
const DIRECT_MESSAGE = /^(?:(?:please|can you|could you|would you|now|also)\s+){0,3}(?:text|e-?mail|message|mail|whatsapp|post|share)\s+(?!only\b|in chat\b)\S/iu;
const PRIVATE = /\b(?:inbox|mailbox|gmail|my (?:private |work )?(?:calendar|account|messages|e-?mails?|contacts|files)|log (?:in|into)|sign (?:in|into))\b|收件[匣箱]|郵箱|邮箱|未讀郵件|未读邮件|我(?:的|嘅)?(?:電郵|电邮|行事曆|日曆|日历|帳戶|账户)|登入|登录/iu;
const HOST = /\b(?:run|execute|launch)\b.{0,100}\b(?:terminal|mac|macos|computer|shell|host|laptop)\b|(?:執行|運行|执行|运行).{0,40}(?:程式|代碼|指令|腳本|脚本|Mac)/iu;
const MUTATE = /\b(?:buy|purchase|pay|transfer (?:money|funds)|place (?:an|the) order|delete|erase|overwrite|install|uninstall|restart|shutdown|execute|run (?:this |the |a )?(?:command|script|code|program))\b|付款|購買|购买|落單|下單|转账|轉帳|移除帳戶|刪除檔案|删除文件|安裝|安装|重啟|重启|執行指令|执行命令/iu;
const AMBIGUOUS = /\b(?:cron|automation|scheduled|reminder|automatically|recurrence|to (?:my |the )?(?:phone|mobile|slack|whatsapp|telegram)|(?:remove|add|disable|connect) .{0,40}(?:server|account|integration))\b|@[\w.-]+\.\w+|https?:\/\/(?:docs|drive|mail|calendar)\.google\.com\/|到手機|到手机|自動|自动|訂位|訂票/iu;

function cue(text) {
  // An uploaded file and a notice are inputs/outputs, not delivery verbs.
  // Leave any subsequent request to send or schedule them intact.
  text = text.replace(/通知[書书單单函]|\bupload\s*(?:咗|了)|已(?:經|经)?(?:安裝|安装)(?:咗|了)?/giu, ' ');
  if (SCHEDULE.test(text) || DELIVER.test(text) || DIRECT_MESSAGE.test(text) || PRIVATE.test(text)
    || MUTATE.test(text) || HOST.test(text)) return 'action';
  if (/技能|\bskill\b/iu.test(text) && !RUN.test(text)) {
    text = text.replace(/每(?:日|週|周|月)(?:檢討|检讨|報告|报告|例會|例会|總結|总结)/gu, ' ');
  }
  // A cadence can qualify a process being documented as a playbook.
  // Do not suppress a separate request to actually run that playbook.
  if (/playbook|技能|\bskill\b/iu.test(text) && !RUN.test(text)) {
    text = text.replace(/每(?:日|週|周|月)[^，,。！？]{0,12}?(?:步驟|步骤|流程)(?=.{0,20}(?:變成|變做|转成|寫成|改成|做成))/gu, ' ');
  }
  if (CADENCE.test(text) || FREQUENCY.test(text)) return RUN.test(text) ? 'action' : 'possible_action';
  if (AMBIGUOUS.test(text)) return 'possible_action';
  return 'none';
}

function requested(text) {
  return cue(text) === 'action' || isScheduledWorkflowRequest(text)
    || requiresWorkspaceGoogleDataRead(text) || isConsumerRequest(text);
}

export function assessRouteAction(question = '') {
  const { intent, sourceText } = splitRoutingInput(question);
  let mentioned = cue(sourceText) !== 'none';
  const authored = intent.normalize('NFKC').replace(QUOTE, quoted => {
    if (cue(quoted) !== 'none') mentioned = true;
    return ' ';
  });
  let possible = false;
  for (const part of authored.split(CLAUSE)) {
    const text = part.trim();
    if (!text) continue;
    // Scope qualifiers to their clause. A later correction or a separate
    // request to send the draft still needs the normal planner. "Without
    // attachments" must not negate an earlier instruction to send.
    const qualifier = [text.search(EXPLAIN), text.search(NEGATED), text.search(DRAFT)]
      .filter(offset => offset >= 0);
    if (qualifier.length) {
      const prefix = text.slice(0, Math.min(...qualifier)).trim();
      if (prefix && requested(prefix)) return 'action';
      if (cue(text) !== 'none') mentioned = true;
      if (ADDITIONAL_ACTION.test(text)) {
        if (DRAFT.test(text) && !NEGATED.test(text) && !EXPLAIN.test(text)) return 'action';
        possible = true;
      }
      continue;
    }
    if (requested(text)) return 'action';
    if (cue(text) === 'possible_action') possible = true;
  }
  return possible ? 'possible_action' : mentioned ? 'mention_only' : 'none';
}
