// Rebuild both editions of the paper figures and the two English notebook charts.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { analyse } from './analysis.mjs';
import { replay } from './replay.mjs';

const ink='#183449', green='#006c61', rust='#ab4c27', muted='#425e70', grid='#d7e0e4';
const n = x => +x.toFixed(2);
const line = (x1,y1,x2,y2,color=grid,width=1,dashed=false) =>
  `<path d="M${n(x1)} ${n(y1)} L${n(x2)} ${n(y2)}" stroke="${color}" stroke-width="${width}"${dashed?' stroke-dasharray="6 4"':''}/>`;
const label = (x,y,str,anchor='start',size=19,color=ink,weight=400) =>
  `<text x="${n(x)}" y="${n(y)}" text-anchor="${anchor}" font-size="${size}" fill="${color}" font-weight="${weight}">${str}</text>`;
const circle=(x,y,r,col)=>`<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="${col}" stroke="white" stroke-width="2"/>`;
const svg=(title,h,body)=>`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${h}" viewBox="0 0 1000 ${h}" role="img" aria-label="${title}">
<title>${title}</title>
<rect width="100%" height="100%" fill="#ffffff"/>
<g font-family="Arial, Noto Sans CJK TC, PingFang TC, sans-serif" style="font-variant-numeric:tabular-nums">
${body.join('\n')}
</g>
</svg>\n`;

function intervals(stats, english = false) {
  const x = v => 225+(v-88)*40;
  const v=[label(0,25,english ? 'Condition' : '分類設定','start',18,muted), label(981,25,english ? 'Accuracy and 95% interval' : '正確率與 95% 區間','end',18,muted)];
  for(let t=88;t<=100;t+=2){
    v.push(line(x(t),45,x(t),213),label(x(t),239,t+'%','middle',18,muted));
  }
  v.push(label(x(95),25,english ? '95% target' : '目標 95%','middle',18,rust,700),line(x(95),39,x(95),214,rust,2,true));
  for (const [i,k] of ['A','B','C'].entries()){
    const r=stats.matched[k], [lo,hi]=r.wilson95, y=70+i*57, p=r.correct/280*100;
    const col=[ink,ink,green][i];
    v.push(label(0,y+7,k,'start',22,col,700), label(37,y+7,(english ? ['Qwen4 guide','Astra guide','Astra + LoRA'] : ['Qwen4 指引','Astra 指引','Astra ＋ LoRA'])[i],'start',21,col,500));
    v.push(line(x(lo),y,x(hi),y,col,3),line(x(lo),y-7,x(lo),y+7,col,2),line(x(hi),y-7,x(hi),y+7,col,2),circle(x(p),y,9,col));
    v.push(label(819,y+7,p.toFixed(2)+'%','end',21,col,700),label(984,y+7,lo.toFixed(2)+'–'+hi.toFixed(2)+'%','end',18,muted));
  }
  return svg(english ? 'Accuracy on 280 Cantonese requests with 95% Wilson intervals' : '三組在同一批 280 題的正確率與 Wilson 95% 區間',254,v);
}

function loss({training}, english = false) {
  const x=v=>105+(v-1)*143, y=v=>216-v*4550;
  const best=training.reduce((a,b)=>a.val<b.val?a:b);
  const v=[];
  for(let i=0;i<=4;i++){
    const t=i/100;
    v.push(label(77,y(t)+6,t.toFixed(2),'end',17,muted),line(95,y(t),834,y(t)));
  }
  v.push(line(x(best.epoch),30,x(best.epoch),216,rust,1.8,true));
  v.push(label(x(best.epoch)+12,53,english ? 'Lowest validation loss' : '第 4 輪驗證誤差最低','start',18,rust,600),label(x(best.epoch)+12,78,best.val.toFixed(5),'start',19,rust,700));
  for(const [i,r] of training.entries()){
    v.push(label(x(r.epoch),244,english ? 'Epoch '+r.epoch : '第 '+r.epoch+' 輪','middle',18,muted));
    for(const [k,col] of [['train',ink],['val',green]]){
      if(i+1<training.length) v.push(line(x(r.epoch),y(r[k]),x(r.epoch+1),y(training[i+1][k]),col,3,k==='val'));
      v.push(circle(x(r.epoch),y(r[k]),k==='val' && r===best?9:6,k==='val' && r===best?rust:col));
    }
  }
  v.push(line(862,112,892,112,ink,3),label(english ? 899 : 906,119,english ? 'Training' : '訓練','start',english ? 17 : 19,ink),line(862,151,892,151,green,3,true),label(english ? 899 : 906,158,english ? 'Validation' : '驗證','start',english ? 17 : 19,green));
  return svg(english ? 'Mean answer-token cross-entropy over six epochs' : '六輪訓練與驗證的平均答案 token 交叉熵',258,v);
}
function notebook(title, results, captions) {
  const rows = Object.entries(captions);
  const bottom = rows.length * 54 + 80;
  const x = score => 295 + (score - 238) * 11.7;
  const body = [label(14,31,title,'start',24,ink,700),
                label(983,31,'Correct / 280','end',18,muted,600)];
  for (const score of [240,250,260,270,280]) {
    body.push(line(x(score),78,x(score),bottom),label(x(score),bottom+28,score.toString(),'middle',17,muted));
  }
  body.push(label(x(266),64,'95% target · 266','middle',18,rust,600),
    line(x(266),74,x(266),bottom,rust,2,true));
  rows.forEach(([key, name],i) => {
    const y=106+i*54, {correct,total}=results[key], col=i===rows.length-1 ? green : ink;
    body.push(label(14,y+7,name,'start',21,col,500),circle(x(correct),y,10,col),
      label(895,y+7,String(correct),'end',22,col,700),
      label(983,y+7,(100*correct/total).toFixed(1)+'%','end',20,muted));
  });
  return svg(title,bottom+46,body);
}

export async function figures() {
  const stats=analyse(await replay());
  const fit=JSON.parse(await readFile(new URL('fit.json',import.meta.url)));
  const prior=JSON.parse(await readFile(new URL('../tuning/results.json',import.meta.url)));
  return {
    'routing-accuracy.svg':intervals(stats),
    'head-loss.svg':loss(fit),
    'routing-accuracy.en.svg':intervals(stats,true),
    'head-loss.en.svg':loss(fit,true),
    'blind-280.en.svg':notebook('First test set · Cantonese routing',prior.first,
      {original:'Original router',routing:'Rule changes only',hkPrompt:'Prompt changes only',hkFull:'Rules and prompt'}),
    'confirmation-280.en.svg':notebook('Second test set · All 14 choices',prior.second,
      {original:'English descriptions',rewrite:'Qwen4 rewrite',examples:'Rewrite + three examples'}),
  };
}
if (process.argv[1]===fileURLToPath(import.meta.url)) {
  for (const [name,svg] of Object.entries(await figures())) {
    await writeFile(new URL('../media/'+name,import.meta.url),svg);
  }
}
