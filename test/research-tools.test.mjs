import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,mkdir,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {AnalysisManager,validateAnalysis,summarizeDataset,buildPrompt} from '../lib/analysis.mjs';
import {priceDomain,resolveSelection,intervalFacts} from '../public/charts.js';
import {safeMarkdown} from '../public/ai.js';
import {selectRange} from '../public/analytics.js';
const points=[100,110,90,120,1000].map((v,i)=>({date:`2026-11-${String(i+1).padStart(2,'0')}`,close:v,adj:v,value:v}));
const dataset={asset:{symbol:'TEST',name:'测试资产',currency:'USD'},points,asOf:'2026-11-05',source:'Test fixture'};
const waitUntil=async fn=>{for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('condition timeout');};
test('日期、范围及资产数量验证拒绝无效请求',()=>{
  for(const input of [{symbols:[]},{symbols:['AAPL'],from:'2026-02-30',to:'2026-03-05'},{symbols:['AAPL'],from:'2026-11-04',to:'2026-11-01'},{symbols:['../../escape']},{symbols:['AAPL'],question:'x'.repeat(2001)}])assert.throws(()=>validateAnalysis(input));
  assert.deepEqual(validateAnalysis({symbols:['aapl','AAPL']}).symbols,['AAPL']);
});
test('选段指标不使用结束日之后的价格，并保留来源',()=>{
  const d=summarizeDataset(dataset,{from:'2026-11-01',to:'2026-11-04'});
  assert.equal(d.actualInterval.observations,4);assert.equal(d.indicatorsAtIntervalEnd.price,120);
  assert.equal(d.interval.highClose,120);assert.ok(Math.abs(d.interval.adjustedReturn-.2)<1e-12);
  assert.equal(d.source,'Test fixture');assert.equal(d.prices.at(-1).date,'2026-11-04');
});
test('收益率指标提供基点，不冒充投资收益',()=>{
  const d=summarizeDataset({...dataset,asset:{...dataset.asset,currency:'%'}},{from:'2026-11-01',to:'2026-11-02'});
  assert.equal(d.interval.adjustedReturn,null);assert.equal(d.interval.yieldChangeBasisPoints,1000);
});
test('图表自适应刻度保留微小真实波动，常数与对数范围可绘制',()=>{
  const [min,max]=priceDomain([100,100.02]);assert.ok(min>99.9&&max<100.1);
  const [a,b]=priceDomain([100,100]);assert.ok(a<100&&b>100);
  const [c,d]=priceDomain([10,100],true);assert.ok(c<Math.log(10)&&d>Math.log(100));
  const selected=resolveSelection(points,'2026-11-01','2026-11-04');const facts=intervalFacts(selected);assert.equal(facts.n,4);assert.ok(facts.drawdown<-.18);
  assert.equal(selectRange(points,'1W').length,5);
});
test('AI 输出安全呈现，不执行 HTML 或危险链接',()=>{
  const html=safeMarkdown('# 标题\n<script>alert(1)</script>\n[恶意](javascript:alert(1))\n[资料](https://example.com/a?x=1&y=2)\n**结论**');
  assert.ok(!html.includes('<script>'));assert.ok(!html.includes('href="javascript:'));
  assert.ok(html.includes('rel="noopener noreferrer"'));assert.ok(html.includes('<strong>结论</strong>'));
  const prompt=buildPrompt({datasets:[]},{question:'研究问题',webSearch:false});assert.ok(prompt.includes('不修改文件'));assert.ok(prompt.includes('前视偏差'));
});
function fakeSpawn(result='# 分析结果\n已核对测试数据。'){
  return (_bin,args)=>{const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.pid=0;child.kill=()=>{};
    child.stdin.on('finish',()=>setTimeout(()=>{child.stdout.write(JSON.stringify({type:'thread.started',thread_id:'test-thread'})+'\n');child.stdout.write(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:result}})+'\n');child.emit('close',0);},10));return child;};
}
test('任务完成后报告和会话号持久化，重新打开可恢复',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'market-ai-test-'));
  const manager=new AnalysisManager({directory,chart:async()=>dataset,news:async()=>({items:[]}),fundamentals:async()=>({rows:[]}),spawnProcess:fakeSpawn()});
  const task=await manager.create({symbols:['TEST'],from:'2026-11-01',to:'2026-11-04',webSearch:false});
  await waitUntil(async()=>(await manager.get(task.id)).status==='completed');await manager.pendingSave;
  const restored=new AnalysisManager({directory});const result=await restored.get(task.id);
  assert.equal(result.threadId,'test-thread');assert.match(result.result,/分析结果/);
  assert.equal(result.evidence.datasets[0].actualInterval.to,'2026-11-04');
});
test('整理数据期间取消，不能再启动 Codex',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'market-ai-test-'));let resolveChart,spawned=false;
  const manager=new AnalysisManager({directory,chart:()=>new Promise(r=>{resolveChart=r;}),news:async()=>({items:[]}),fundamentals:async()=>({rows:[]}),spawnProcess:()=>{spawned=true;throw Error('must not run');}});
  const task=await manager.create({symbols:['TEST']});await waitUntil(()=>!!resolveChart);
  await manager.cancel(task.id);resolveChart(dataset);await waitUntil(()=>manager.active===null);
  assert.equal(spawned,false);assert.equal((await manager.get(task.id)).status,'cancelled');
});
test('异常重启后运行中的任务明确标为中断',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'market-ai-test-'));const id='12345678-1234-1234-1234-123456789abc';await mkdir(path.join(directory,id));
  await writeFile(path.join(directory,id,'task.json'),JSON.stringify({id,status:'running',request:{symbols:['TEST']},createdAt:new Date().toISOString()}));
  const manager=new AnalysisManager({directory});const t=await manager.get(id);assert.equal(t.status,'failed');assert.match(t.error,/重启/);
});
test('Codex 启动失败展示可操作错误，不伪造报告',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'market-ai-test-'));
  const manager=new AnalysisManager({directory,chart:async symbol=>({...dataset,asset:{...dataset.asset,symbol}}),news:async()=>({items:[]}),fundamentals:async()=>({rows:[]}),spawnProcess:()=>{const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();setImmediate(()=>child.emit('error',Object.assign(new Error('missing'),{code:'ENOENT'})));return child;}});
  const task=await manager.create({symbols:['TEST']});await waitUntil(async()=>(await manager.get(task.id)).status==='failed');
  const result=await manager.get(task.id);assert.match(result.error,/未找到 Codex/);assert.equal(result.result,'');
  assert.deepEqual(result.evidence.macroContext.map(d=>d.asset.symbol),['DX-Y.NYB','^TNX','^GSPC']);
});
test('正在运行的任务可停止，取消状态不会被进程退出覆盖',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'market-ai-test-'));let child;
  const manager=new AnalysisManager({directory,chart:async()=>dataset,news:async()=>({items:[]}),fundamentals:async()=>({rows:[]}),spawnProcess:()=>{child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();child.pid=0;child.kill=()=>{child.exitCode=0;child.emit('close',0);};return child;}});
  const task=await manager.create({symbols:['TEST']});await waitUntil(()=>!!child);await manager.cancel(task.id);await waitUntil(()=>manager.active===null);
  assert.equal((await manager.get(task.id)).status,'cancelled');
});
