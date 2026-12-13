import corpus from './examples.json' with { type: 'json' };

// These are comparison templates only. A matched plan grants no authority.
function plan(tools, skills = [], { web = false, direct = false } = {}) {
  return Object.freeze({ tools: Object.freeze(tools), skills: Object.freeze(skills), web, direct });
}

const weather = skill => plan(['get_skill', 'open_url'], [skill], { web: true });
const news = search => plan(['get_skill', search, 'open_url', 'create_docx'], ['hk_news_summary_docx'], { web: true });

export const PLANS = Object.freeze({
  direct: plan([], [], { direct: true }),
  tools: plan(['get_skill'], ['howto_tools']),
  skills: plan(['get_skill'], ['howto_skills']),
  both: plan(['get_skill'], ['howto_tools', 'howto_skills']),
  weather: weather('weather_hk'),
  link: plan(['get_skill', 'open_url'], ['summarize_url'], { web: true }),
  news: news('web_search'),
  extract: plan(['pdf_tables_to_xlsx']),
  xlsx: plan(['create_xlsx']),
  editxlsx: plan(['modify_xlsx']),
  docx: plan(['create_docx']),
  pdf: plan(['create_pdf']),
  editpdf: plan(['modify_pdf']),
  defer: plan([]),
});

const IDS = Object.keys(PLANS);

// Only consume the existing resolver's workspace- and Online-filtered inventory.
// Reject a whole plan if any dependency is missing, including combined help.
export function planCatalog({ tools = [], skills = [] } = {}) {
  const allowedTools = new Set(tools.filter(t => t.enabled !== false).map(t => t.name));
  const allowedSkills = new Set(skills.filter(s => s.enabled !== false).map(s => s.name));
  const choices = { ...PLANS };
  if (!allowedSkills.has('weather_hk')) choices.weather = weather('get_hk_weather');
  if (!allowedTools.has('web_search')) choices.news = news('meta_search');
  return Object.fromEntries(Object.entries(choices).filter(([, option]) =>
    option.tools.every(t => allowedTools.has(t)) && option.skills.every(s => allowedSkills.has(s))));
}

// Fixed inputs from the local experiment: two bilingual descriptions per plan
// and the 50 seed + 165 first-round synthetic requests. No conversation history.
export const CORPUS_TEXTS = Object.freeze([...new Set([
  ...IDS.flatMap(id => corpus[id].descriptions),
  ...IDS.flatMap(id => corpus[id].examples),
])]);

function unitVector(input, dimension) {
  if (!(Array.isArray(input) || input instanceof Float32Array || input instanceof Float64Array)
      || !dimension || input.length !== dimension) throw new TypeError('Invalid routing vector dimension');
  let squaredNorm = 0;
  for (const n of input) {
    if (!Number.isFinite(n)) throw new TypeError('Invalid routing vector component');
    squaredNorm += n * n;
  }
  if (!Number.isFinite(squaredNorm) || !squaredNorm) throw new TypeError('Invalid routing vector norm');
  const norm = Math.sqrt(squaredNorm);
  return Float64Array.from(input, n => n / norm);
}

function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

// Cosine comparisons use the complete native embedding. Never truncate a
// mismatched vector or substitute a partially populated index.
export function createRanker(vectors) {
  if (!Array.isArray(vectors) || vectors.length !== CORPUS_TEXTS.length) {
    throw new TypeError('Incomplete routing index');
  }
  const dimension = vectors[0]?.length;
  const index = new Map(CORPUS_TEXTS.map((text, i) => [text, unitVector(vectors[i], dimension)]));
  return function rank(queryVector, eligiblePlanIds = IDS, queryText = '') {
    const query = unitVector(queryVector, dimension);
    const similarity = text => dot(query, index.get(text));
    const eligible = new Set(eligiblePlanIds);
    const scores = IDS.filter(id => eligible.has(id)).map(id => {
      const { descriptions, examples } = corpus[id];
      const description = Math.max(0, ...descriptions.map(similarity));
      const nearest = examples.filter(text => text !== queryText).map(similarity).sort((a, b) => b - a);
      const example = nearest[0] * 0.5 + nearest[1] * 0.3 + nearest[2] * 0.2;
      return { id, description, example, blend: (description + example) / 2 };
    });
    if (!scores.length) throw new TypeError('No eligible routing plans');
    const by = key => scores.toSorted((a, b) => b[key] - a[key]);
    const blend = by('blend');
    const example = by('example');
    // Both votes must have unique winners. A single option has no useful margin.
    const margin = blend.length > 1 ? blend[0].blend - blend[1].blend : 0;
    const tie = margin <= 1e-12 || example[0].example - example[1].example <= 1e-12;
    return { example: example[0].id, blend: blend[0].id, description: by('description')[0].id, margin, tie };
  };
}
