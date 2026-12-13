// Ranking is pure arithmetic. No model weights or files are modified.
export const profiles = Object.freeze({ examples: 0.2, balanced: 0.5, descriptions: 0.8 });

export function combine(description, [first, second, third], alpha = 0.5) {
  if (![description, first, second, third, alpha].every(Number.isFinite) || alpha < 0 || alpha > 1) {
    throw new RangeError('Need three example scores and a description weight from 0 to 1');
  }
  const examples = first * 0.5 + second * 0.3 + third * 0.2;
  return { examples, score: description * alpha + examples * (1 - alpha) };
}

// A reproducible offline baseline for learning the calculation. It counts
// character pairs, so it cannot understand paraphrases like a language model.
export function pairs(text) {
  const v = new Float64Array(4096);
  const chars = Array.from(' ' + text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ') + ' ');
  for (let i = 1; i < chars.length; i++) {
    const hash = 131 * chars[i - 1].codePointAt(0) + chars[i].codePointAt(0);
    v[hash % v.length]++;
  }
  return v;
}

function unit(v) {
  const length = Math.sqrt(v.reduce((sum, x) => sum + x * x, 0));
  if (!Number.isFinite(length) || length === 0) throw new Error('Invalid vector');
  return Float64Array.from(v, x => x / length);
}

function cosine(u, v) {
  if (u.length !== v.length) throw new Error('Vector dimension changed');
  let score = 0;
  for (let i = 0; i < u.length; i++) score += u[i] * v[i];
  return score;
}

// Cache only the fixed references. A ranking contains no test answer.
export async function makeIndex(catalog, embed = texts => texts.map(pairs)) {
  const references = Object.values(catalog).flatMap(c => [...c.descriptions, ...c.examples]);
  const texts = [...new Set(references)];
  const vectors = await embed(texts);
  if (vectors.length !== texts.length) throw new Error('Missing reference vectors');
  const index = new Map(texts.map((s, i) => [s, unit(vectors[i])]));
  return async function features(questions) {
    const queries = await embed(questions);
    if (queries.length !== questions.length) throw new Error('Missing query vectors');
    return queries.map((v, i) => {
      const query = unit(v);
      const sim = text => cosine(query, index.get(text));
      return Object.entries(catalog).map(([label, item]) => ({
        label,
        description: Math.max(0, ...item.descriptions.map(sim)),
        nearest: item.examples.filter(s => s !== questions[i]).map(sim).sort((a,b) => b-a).slice(0, 3),
      }));
    });
  };
}

export function rank(features, alpha) {
  const rows = features.map(({label, description, nearest}) =>
    ({ label, ...combine(description, nearest, alpha) }));
  const best = field => {
    const sorted = rows.toSorted((a, b) => b[field] - a[field]);
    if (sorted.length < 2 || sorted[0][field] - sorted[1][field] < 1e-10) return null;
    return sorted[0].label;
  };
  return { blended: best('score'), examples: best('examples') };
}

// Give the optimizer *only* aggregate development scores, never test data.
// Even a plausible suggestion is rejected if its measured score doesn't improve.
export async function tune(features, answers, choose) {
  if (!features.length || features.length !== answers.length) throw new Error('Invalid development set');
  const options = Object.keys(profiles);
  const errors = { total: 0, examplesOnlyCorrect: 0, descriptionOnlyCorrect: 0 };
  for (const [i, row] of features.entries()) {
    if (rank(row, profiles.balanced).blended === answers[i]) continue;
    errors.total++;
    if (rank(row, 0).blended === answers[i]) errors.examplesOnlyCorrect++;
    if (rank(row, 1).blended === answers[i]) errors.descriptionOnlyCorrect++;
  }
  // Ask the smaller decision task first. The model sees neither candidate
  // results nor test labels. The program measures the suggestion afterwards.
  const proposal = choose ? await choose([
    { role: 'system', content: [
      'Suggest one change to a bilingual retrieval system using its development errors.',
      'On failures of a 50/50 blend, the counts show how many would be recovered by each source on its own.',
      'Return examples to increase example weight, descriptions to increase description weight, or balanced to keep the current blend.',
      'Return just the lowercase name.',
    ].join(' ') },
    { role: 'user', content: JSON.stringify(errors) },
  ], options) : null;
  if (choose && !Object.hasOwn(profiles, proposal)) throw new Error('Unknown profile');
  const hits = {};
  for (const [name, weight] of Object.entries(profiles)) {
    hits[name] = features.filter((row, i) => rank(row, weight).blended === answers[i]).length;
  }
  const proposed = proposal ?? options.reduce((best, key) => hits[key] > hits[best] ? key : best, 'balanced');
  const selected = hits[proposed] > hits.balanced ? proposed : 'balanced';
  return { errors, hits, proposed, selected, alpha: profiles[selected] };
}
