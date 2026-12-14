// Additional analyses for the paper. Do not change the strict primary score.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { exactP, replay, wilson95 } from './replay.mjs';

export function analyse({scores, cases, tape}) {
  const labels = ['A', 'B', 'C'];
  const matched = {};
  for (const k of labels) {
    const weather = scores[k].by_label.weather;
    const predicted = tape.filter(r => r[k].got === 'weather').length;
    const relaxed = tape.map(r => r[k].prediction.replace(/^\*\*([a-z]+)\*\*$/, '$1'));
    matched[k] = {
      correct: scores[k].correct,
      wilson95: wilson95(scores[k].correct, cases.length).map(Number),
      nonWeather: scores[k].correct - weather,
      weatherHit: weather, weatherPredicted: predicted,
      relaxed: relaxed.filter((s,i) => s === cases[i].y).length,
      formatOnly: tape.flatMap((r,i) => r[k].got !== cases[i].y && relaxed[i] === cases[i].y ? [i+1] : []),
    };
  }
  const pair = (a,b) => {
    const gains = b.filter((v,i) => v && !a[i]).length;
    const losses = a.filter((v,i) => v && !b[i]).length;
    return { gains, losses, p: exactP(gains,losses) };
  };
  const compare = (key,relaxed) => {
    const correct = k => tape.map((r,i) => {
      const v = r[k].prediction;
      return cases[i].y === (relaxed ? v.replace(/^\*\*([a-z]+)\*\*$/, '$1') : v);
    });
    return pair(correct(key[0]),correct(key[1]));
  };
  return {
    matched,
    strict: Object.fromEntries(['AB','BC','AC'].map(key => [key, compare(key,false)])),
    allowBoldBC: compare('BC',true),
    perfectInAll: Object.keys(scores.A.by_label).filter(k => labels.every(a => scores[a].by_label[k] === 20)),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = analyse(await replay());
  const { training } = JSON.parse(await readFile(new URL('fit.json', import.meta.url)));
  console.log(JSON.stringify({...result, selectedEpoch: training.reduce((a,b) => a.val < b.val ? a : b).epoch},null,2));
}
