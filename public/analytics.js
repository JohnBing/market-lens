export const mean=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
export function returns(points) {return points.slice(1).map((p,i)=>({date:p.date,value:p.adj/points[i].adj-1})).filter(p=>Number.isFinite(p.value));}
export function correlation(a,b) {
  const bm=new Map(returns(b).map(p=>[p.date,p.value]));
  const paired=returns(a).filter(p=>bm.has(p.date)).map(p=>[p.value,bm.get(p.date)]).slice(-90);
  if(paired.length<20)return {value:null,n:paired.length};
  const ma=mean(paired.map(p=>p[0])),mb=mean(paired.map(p=>p[1]));
  let cov=0,va=0,vb=0;
  for(const [x,y] of paired){cov+=(x-ma)*(y-mb);va+=(x-ma)**2;vb+=(y-mb)**2;}
  return {value:va&&vb?cov/Math.sqrt(va*vb):null,n:paired.length};
}
export function selectRange(points,range) {
  if(!points.length)return [];
  const last=new Date(points.at(-1).date+'T12:00:00Z');let cutoff;
  if(range==='1W'){last.setUTCDate(last.getUTCDate()-7);cutoff=last.toISOString().slice(0,10);}
  else if(range==='YTD')cutoff=last.getUTCFullYear()+'-01-01';
  else {const months={'1M':1,'3M':3,'6M':6,'1Y':12,'2Y':24}[range]||6;last.setUTCMonth(last.getUTCMonth()-months);cutoff=last.toISOString().slice(0,10);}
  // Include the preceding observed close as the period's baseline.
  const i=points.findIndex(p=>p.date>=cutoff);
  return i<0?[]:points.slice(Math.max(0,i-1));
}
export function metrics(points) {
  if(points.length<2)return {};
  const last=points.at(-1),prev=points.at(-2),scale=last.close/last.adj;
  const adjusted=points.map(p=>p.adj*scale);
  const year=points.slice(-253),r=returns(year).map(p=>p.value),avg=mean(r);
  let peak=year[0].adj,dd=0;
  for(const p of year){peak=Math.max(peak,p.adj);dd=Math.min(dd,p.adj/peak-1);}
  const ret=n=>points.length>n?last.adj/points.at(-n-1).adj-1:null;
  return {price:last.close,daily:last.close/prev.close-1,delta:last.close-prev.close,r20:ret(20),r60:ret(60),r252:ret(252),ma20:points.length>=20?mean(adjusted.slice(-20)):null,ma50:points.length>=50?mean(adjusted.slice(-50)):null,ma200:points.length>=200?mean(adjusted.slice(-200)):null,vol:r.length>1?Math.sqrt(r.reduce((s,v)=>s+(v-avg)**2,0)/(r.length-1))*Math.sqrt(252):null,drawdown:dd,high20:Math.max(...adjusted.slice(-21,-1)),low20:Math.min(...adjusted.slice(-21,-1)),n:points.length};
}
export function trend(m) {
  if(!m.ma50||!m.ma200||m.r20==null)return {label:'样本不足',tone:'neutral',detail:'至少需要 200 个交易日形成完整信号。',score:null};
  const score=Number(m.price>m.ma50)+Number(m.price>m.ma200)+Number(m.r20>0);
  return [{label:'趋势偏弱',tone:'down',detail:'价格低于中长期均线，近 20 日收益为负。',score},{label:'弱势分歧',tone:'neutral',detail:'三项趋势条件中仅一项为正，仍需观察确认。',score},{label:'修复分歧',tone:'neutral',detail:'三项趋势条件中两项为正，方向尚未完全一致。',score},{label:'趋势偏强',tone:'up',detail:'价格高于中长期均线，近 20 日收益为正。',score}][score];
}
export function compareSeries(datasets,range) {
  if(!datasets.length)return {series:[],dates:[]};
  const trimmed=datasets.map(d=>({asset:d.asset,points:selectRange(d.points,range)}));
  const sets=trimmed.map(d=>new Set(d.points.map(p=>p.date)));
  const dates=trimmed[0].points.map(p=>p.date).filter(date=>sets.every(s=>s.has(date)));
  if(dates.length<2)return {series:[],dates};
  return {dates,series:trimmed.map(d=>{const map=new Map(d.points.map(p=>[p.date,p]));const base=map.get(dates[0]).adj;return {asset:d.asset,points:dates.map(date=>({date,value:(map.get(date).adj/base-1)*100}))};})};
}
