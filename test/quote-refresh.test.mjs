import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createQuoteRefresh,displayedQuotes} from '../public/quote-refresh.js';
import {createCache} from '../lib/cache.mjs';
import {createChartReader} from '../lib/data.mjs';

const drain=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(load,hidden=false){
  const page=new EventTarget(),timers=new Map(),calls=[];
  page.hidden=hidden;
  let time=0,sequence=0;
  const refresh=createQuoteRefresh({page,now:()=>time,
    load:async(symbol,force)=>{calls.push([time,symbol,force]);return load?.(symbol);},
    setTimer(fn,delay){const id=++sequence;timers.set(id,{fn,at:time+delay});return id;},
    clearTimer:id=>timers.delete(id)});
  return {refresh,calls,async visibility(hidden){page.hidden=hidden;page.dispatchEvent(new Event('visibilitychange'));await drain();},
    async advance(delta){const until=time+delta;for(;;){
      const next=[...timers].sort((left,right)=>left[1].at-right[1].at)[0];if(!next||next[1].at>until)break;
      time=next[1].at;timers.delete(next[0]);next[1].fn();await drain();
    }time=until;}};
}

test('首次可见立即请求；只刷新当前页面的行情，按代码共享内存快照',async()=>{
  const {refresh,calls,advance}=fixture();
  await refresh.show(['0700.HK','fund:110022','0700.HK']);
  await advance(30_000);await refresh.show(['0700.HK','000300.SS']);
  await advance(29_999);assert.equal(calls.length,3);
  await advance(1);await advance(30_000);
  assert.deepEqual(calls,[[0,'0700.HK',false],[0,'fund:110022',false],[30_000,'000300.SS',false],[60_000,'0700.HK',false],[90_000,'000300.SS',false]]);
  await refresh.show([]);await advance(150_000);assert.equal(calls.length,5);
  await refresh.show(['fund:110022']);assert.deepEqual(calls.at(-1),[240_000,'fund:110022',false]);
});

test('隐藏期间暂停；短暂切回只等剩余时间，超时切回只补一次',async()=>{
  const {refresh,calls,advance,visibility}=fixture(null,true);
  await refresh.show(['^HSI']);await advance(120_000);assert.deepEqual(calls,[]);
  await visibility(false);await advance(10_000);await visibility(true);await advance(49_999);
  await visibility(false);assert.equal(calls.length,1);await advance(1);assert.equal(calls.length,2);
  await visibility(true);await advance(180_000);assert.equal(calls.length,2);
  await visibility(false);await visibility(false);assert.equal(calls.length,3);await advance(60_000);
  assert.deepEqual(calls.map(([time])=>time),[120_000,180_000,360_000,420_000]);
});

test('慢请求跨过多次刷新时只加载一次，未过期时手动按钮仍能强刷',async()=>{
  let finish;
  const {refresh,calls,advance,visibility}=fixture(()=>new Promise(resolve=>{finish=resolve;}));
  const first=refresh.show(['AAPL']);await advance(125_000);
  await visibility(true);await visibility(false);const joined=refresh.refresh();assert.equal(calls.length,1);
  finish();await Promise.all([first,joined]);await advance(5_000);
  const forced=refresh.refresh(['AAPL']);assert.deepEqual(calls.at(-1),[130_000,'AAPL',true]);finish();await forced;
  await advance(59_999);assert.equal(calls.length,2);await advance(1);assert.equal(calls.length,3);finish();await drain();
});

test('一个上游未完成不阻塞当前视图其他资产的分钟刷新',async()=>{
  let finish;
  const {refresh,calls,advance}=fixture(symbol=>symbol==='SLOW'?new Promise(resolve=>{finish=resolve;}):null);
  const first=refresh.show(['SLOW','FAST']);await drain();await advance(120_000);
  assert.deepEqual(calls,[[0,'SLOW',false],[0,'FAST',false],[60_000,'FAST',false],[120_000,'FAST',false]]);
  finish();await first;
});

test('请求失败后不在渲染或短暂切回时忙重试，下个周期恢复',async()=>{
  const {refresh,calls,advance,visibility}=fixture(async()=>{throw Error('offline');});
  await refresh.show(['600519.SS']);await refresh.show(['600519.SS']);await visibility(true);await visibility(false);
  await advance(59_999);assert.equal(calls.length,1);await advance(1);assert.equal(calls.length,2);
});

test('行情节点按实际布局去重，不计响应式布局中隐藏的报价',()=>{
  const element=(quote,visible)=>({dataset:{quote},getClientRects:()=>visible?[{}]:[]});
  const root={querySelectorAll(selector){assert.equal(selector,'[data-quote]');return [element('^TNX',false),element('AAPL',true),element('AAPL',true),element('fund:000216',true)];}};
  assert.deepEqual([...displayedQuotes(root)],['AAPL','fund:000216']);
});

test('行情缓存按分钟到期，多窗口并发冷启动或强刷共享一次上游，断网保留原始数据时间',async context=>{
  const directory=await mkdtemp(path.join(tmpdir(),'market-quotes-'));
  context.after(()=>rm(directory,{recursive:true,force:true}));
  const url=pathToFileURL(directory+path.sep);
  let time=0,requests=0,fail=false,release,started;
  const load=async()=>{requests++;if(fail)throw Error('offline');started?.();if(release)await release;return {price:requests,asOf:'2026-12-15',fetchedAt:time};};
  const startServer=()=>createChartReader(createCache(url,()=>time),load);
  let getChart=startServer();
  const get=(force=false)=>getChart('fund:110022',force);
  const [one,two]=await Promise.all([get(),get()]);assert.deepEqual(one,two);assert.equal(requests,1);
  time=59_999;getChart=startServer();const recent=await get();assert.equal(recent.cached,true);assert.equal(recent.stale,false);assert.equal(requests,1);
  time=60_000;getChart=startServer();let finish;release=new Promise(resolve=>{finish=resolve;});
  const upstreamStarted=new Promise(resolve=>{started=resolve;});
  const expired=get(),concurrent=get();await upstreamStarted;time+=70_000;const joined=get(true);finish();
  const snapshots=await Promise.all([expired,concurrent,joined]);assert.equal(requests,2);assert.deepEqual(snapshots[0],snapshots[1]);assert.deepEqual(snapshots[1],snapshots[2]);
  time+=1_000;const forced=await get(true);assert.equal(requests,3);assert.equal(forced.fetchedAt,time);
  fail=true;time+=60_000;getChart=startServer();const old=await get();assert.equal(old.stale,true);assert.equal(old.cached,true);assert.match(old.warning,/历史缓存/);assert.equal(old.fetchedAt,forced.fetchedAt);assert.equal(old.asOf,'2026-12-15');
  await assert.rejects(getChart('NEW'),/offline/);
  fail=false;assert.equal((await get()).stale,false);assert.equal(requests,6);
});
