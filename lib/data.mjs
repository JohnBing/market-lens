import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { bySymbol } from './catalog.mjs';
const exec = promisify(execFile);
const cacheDir = new URL('../.cache/', import.meta.url);
const pending = new Map();
const memory = new Map();
let active = 0;
const queue = [];
async function limited(fn) {
  if (active >= 5) await new Promise(resolve=>queue.push(resolve));
  active++;
  try { return await fn(); } finally { active--; queue.shift()?.(); }
}
export async function download(url) {
  const u = new URL(url);
  if (!['query1.finance.yahoo.com','query2.finance.yahoo.com','fund.eastmoney.com','fundf10.eastmoney.com','push2his.eastmoney.com'].includes(u.hostname)) throw new Error('不支持的数据来源');
  return limited(async()=>{
    const {stdout} = await exec('curl',['--http1.1','-f','-sS','-L','--compressed','--connect-timeout','5','--max-time','14','--max-filesize','15000000','-A','Mozilla/5.0','--',u.href],{maxBuffer:16*1024*1024,timeout:16000});
    return stdout;
  });
}
async function cached(key, ttl, loader, refresh=false) {
  if (pending.has(key)) return pending.get(key);
  const filename = new URL(createHash('sha256').update(key).digest('hex')+'.json',cacheDir);
  let old = memory.get(key);
  if (!old) { try { old=JSON.parse(await readFile(filename,'utf8')); memory.set(key,old); } catch {} }
  if (!refresh && old && Date.now()-old.saved < ttl) return {...old.value, cached:true, stale:false};
  const task=(async()=>{
    try {
      const value=await loader(); const entry={saved:Date.now(),value};
      memory.set(key,entry);
      await mkdir(cacheDir,{recursive:true});
      const tmp=new URL(filename.href+'.tmp');
      await writeFile(tmp,JSON.stringify(entry)); await rename(tmp,filename);
      return {...value,cached:false,stale:false};
    } catch(err) {
      if (old) return {...old.value,cached:true,stale:true,warning:'数据源暂不可用，显示上次成功获取的历史缓存。'};
      throw err;
    }
  })();
  pending.set(key,task);
  try { return await task; } finally {pending.delete(key);}
}
async function yahoo(path) {
  let last;
  for (const host of ['query1.finance.yahoo.com','query2.finance.yahoo.com']) {
    try { return JSON.parse(await download(`https://${host}${path}`)); } catch(e){last=e;}
  }
  throw last;
}
// Read only JSON literals in provider JavaScript; never execute remote code.
export function literal(text,name,fallback=null) {
  const m=new RegExp('(?:var\\s+)?'+name+'\\s*=\\s*').exec(text);
  if(!m)return fallback;
  let start=m.index+m[0].length, inString=false,escaped=false,depth=0;
  for(let i=start;i<text.length;i++) {
    const ch=text[i];
    if(inString){if(escaped)escaped=false;else if(ch==='\\')escaped=true;else if(ch==='"')inString=false;continue;}
    if(ch==='"')inString=true;
    else if(ch==='['||ch==='{')depth++;
    else if(ch===']'||ch==='}')depth--;
    else if(ch===';'&&depth===0){try{return JSON.parse(text.slice(start,i));}catch{return fallback;}}
  }
  return fallback;
}
export async function getChart(symbol,refresh=false) {
  return cached('chart-v2:'+symbol,10*60*1000,async()=>{
    if(symbol.startsWith('fund:'))return fundChart(symbol);
    if(symbol==='000300.SS')return chinaIndexChart(symbol);
    const raw=await yahoo(`/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1d&events=div%2Csplits`);
    const r=raw.chart?.result?.[0];
    if(!r?.timestamp?.length)throw new Error('未找到这个资产的历史行情');
    const q=r.indicators.quote[0], adj=r.indicators.adjclose?.[0]?.adjclose, meta=r.meta;
    const points=r.timestamp.map((t,i)=>({t,date:new Date(t*1000).toISOString().slice(0,10),close:q.close[i],adj:adj?.[i]??q.close[i],open:q.open[i],high:q.high[i],low:q.low[i],volume:q.volume[i]})).filter(p=>Number.isFinite(p.close)&&p.close>0);
    if(points.length<2)throw new Error('可用历史数据不足');
    // Some providers include today's provisional candle; replace duplicate dates.
    const clean=[...new Map(points.map(p=>[p.date,p])).values()];
    const known=bySymbol.get(symbol);
    const asset={symbol,name:known?.name||meta.longName||meta.shortName||symbol,en:known?.en||meta.longName||symbol,type:known?.type||(meta.instrumentType==='ETF'?'etf':'stock'),currency:known?.currency||meta.currency,tag:known?.tag||meta.fullExchangeName,icon:known?.icon||symbol.slice(0,2)};
    return {asset,points:clean,price:clean.at(-1).close,asOf:clean.at(-1).date,marketTime:meta.regularMarketTime,exchange:meta.fullExchangeName,source:'Yahoo Finance',sourceUrl:`https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/`,fetchedAt:new Date().toISOString(),basis:'价格为未复权收盘价；收益、回撤和相关性使用来源提供的调整后收盘价。最新交易日可能尚未收盘。',events:{dividends:Object.values(r.events?.dividends||{}),splits:Object.values(r.events?.splits||{})}};
  },refresh);
}
async function chinaIndexChart(symbol) {
  const start=new Date();start.setFullYear(start.getFullYear()-2);
  const begin=start.toISOString().slice(0,10).replaceAll('-','');
  const raw=JSON.parse(await download(`https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.000300&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&klt=101&fqt=0&beg=${begin}&end=20500101`));
  const rows=raw.data?.klines;
  if(!rows?.length)throw new Error('沪深300历史行情暂不可用');
  const points=rows.map(row=>{const [date,open,close,high,low,volume]=row.split(',');return {date,t:Date.parse(date+'T07:00:00Z')/1000,open:+open,close:+close,adj:+close,high:+high,low:+low,volume:+volume};}).filter(p=>p.close>0);
  return {asset:bySymbol.get(symbol),points,price:points.at(-1).close,asOf:points.at(-1).date,source:'东方财富 · 指数行情',sourceUrl:'https://quote.eastmoney.com/zs000300.html',fetchedAt:new Date().toISOString(),basis:'沪深300价格指数，不包含成分股现金分红再投资；最新交易日可能尚未收盘。',events:{}};
}
async function fundChart(symbol) {
  const code=symbol.slice(5), text=await download(`https://fund.eastmoney.com/pingzhongdata/${code}.js`);
  const nav=literal(text,'Data_netWorthTrend',[]);
  if(!nav.length)throw new Error('未找到基金净值，请检查代码（暂不支持货币基金）');
  let total=1;
  const points=nav.map((p,i)=>{
    if(i>0)total*=1+(Number.isFinite(p.equityReturn)?p.equityReturn/100:(p.y/nav[i-1].y-1));
    return {t:Math.floor(p.x/1000),date:new Date(p.x+8*3600000).toISOString().slice(0,10),close:p.y,adj:total,volume:null};
  }).filter(p=>Number.isFinite(p.close)&&p.close>0).slice(-540);
  const name=literal(text,'fS_name',bySymbol.get(symbol)?.name||code);
  const managers=literal(text,'Data_currentFundManager',[]).map(m=>({name:m.name,experience:m.workTime,size:m.fundSize}));
  const allocation=literal(text,'Data_assetAllocation',{});
  const scale=literal(text,'Data_fluctuationScale',{});
  return {asset:{symbol,name,en:'公募基金 · '+code,type:'fund',currency:'CNY',tag:bySymbol.get(symbol)?.tag||'公募基金',icon:'基'},points,price:points.at(-1).close,asOf:points.at(-1).date,source:'天天基金 / 东方财富',sourceUrl:`https://fund.eastmoney.com/${code}.html`,fetchedAt:new Date().toISOString(),basis:'价格显示单位净值；收益曲线由来源披露的日净值增长率连乘构建，不是累计净值涨幅。未计个人申赎费用。',fund:{managers,allocationDate:allocation.categories?.at(-1),allocation:(allocation.series||[]).filter(x=>!x.yAxis).map(s=>({name:s.name,value:s.data.at(-1)})),size:scale.series?.at(-1)?.y,sizeDate:scale.categories?.at(-1),stockCodes:literal(text,'stockCodes',[]),fees:{standard:literal(text,'fund_sourceRate'),discount:literal(text,'fund_Rate')}},events:{}};
}
export async function searchAssets(query) {
  const result=await cached('search:'+query,3600000,async()=>{
    const raw=await yahoo(`/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=8&newsCount=0`);
    return {items:(raw.quotes||[]).filter(q=>q.isYahooFinance&&q.symbol).map(q=>({symbol:q.symbol,name:q.longname||q.shortname||q.symbol,en:q.exchDisp||q.exchange,type:q.quoteType==='ETF'?'etf':q.quoteType==='INDEX'?'index':'stock',tag:q.sectorDisp||q.typeDisp,icon:q.symbol.slice(0,2)}))};
  });
  return result.items;
}
export async function searchFunds(query) {
  const all=await cached('fund-directory-v1',24*3600000,async()=>{
    const text=await download('https://fund.eastmoney.com/js/fundcode_search.js');
    const rows=literal(text,'r',[]);
    if(!rows.length)throw new Error('基金名称索引暂不可用');
    return {rows};
  });
  const q=query.toLowerCase();
  return all.rows.filter(row=>row.some(x=>String(x).toLowerCase().includes(q))).slice(0,15).map(([code,pinyin,name,type])=>({symbol:'fund:'+code,name,en:'公募基金 · '+code,type:'fund',currency:'CNY',tag:type,icon:'基'}));
}
export async function getNews(symbol) {
  if(symbol.startsWith('fund:'))return {items:[],note:'基金公告、定期报告与基金经理观点请查看下方官方资料入口。',source:'天天基金'};
  return cached('news:'+symbol,30*60000,async()=>{
    const raw=await yahoo(`/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=1&newsCount=8`);
    return {source:'Yahoo Finance 新闻检索',profile:raw.quotes?.[0]||null,items:(raw.news||[]).filter(n=>n.title&&/^https:\/\//.test(n.link)).map(n=>({title:n.title,url:n.link,publisher:n.publisher,date:n.providerPublishTime?new Date(n.providerPublishTime*1000).toISOString():null,related:n.relatedTickers||[]})),note:'相关新闻为检索结果，可能包含同行或宏观报道；与价格同时发生不等于已证实的涨跌原因。',fetchedAt:new Date().toISOString()};
  });
}
export async function getFundamentals(symbol) {
  if(symbol.startsWith('fund:')||bySymbol.get(symbol)?.type==='macro'||bySymbol.get(symbol)?.type==='index'||bySymbol.get(symbol)?.type==='commodity')return {rows:[],source:'不适用'};
  return cached('fundamentals:'+symbol,12*3600000,async()=>{
    const types=['annualTotalRevenue','annualNetIncome','annualOperatingCashFlow','annualFreeCashFlow','annualTotalDebt','annualCashCashEquivalentsAndShortTermInvestments'];
    const now=Math.floor(Date.now()/1000);
    const raw=await yahoo(`/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}?type=${types.join(',')}&period1=${now-5*365*86400}&period2=${now}`);
    const labels=['营业收入','净利润','经营现金流','自由现金流','总债务','现金及短期投资'];
    const rows=[];
    for(const item of raw.timeseries?.result||[]) {
      const type=item.meta?.type?.[0];
      if(!types.includes(type))continue;
      const values=(item[type]||[]).filter(v=>Number.isFinite(v.reportedValue?.raw)).sort((a,b)=>a.asOfDate.localeCompare(b.asOfDate)).map(v=>({date:v.asOfDate,value:v.reportedValue.raw,currency:v.currencyCode}));
      if(values.length)rows.push({type,label:labels[types.indexOf(type)],values});
    }
    return {rows,source:'Yahoo Finance · 年度财务数据',fetchedAt:new Date().toISOString(),sourceUrl:`https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/financials/`};
  });
}
