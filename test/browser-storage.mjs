import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startService} from './support/service.mjs';

const executable=process.env.MARKET_LENS_TEST_BROWSER;
if(!executable||!path.isAbsolute(executable))throw Error('请指定 MARKET_LENS_TEST_BROWSER 为 Chrome / Chromium 可执行文件的绝对路径');
async function browser(root){
  const child=spawn(executable,['--headless','--remote-debugging-pipe','--user-data-dir='+path.join(root,'profile'),'--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-extensions','--disable-sync','--disable-breakpad','--disable-crash-reporter','--use-mock-keychain','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','about:blank'],
    {env:{...process.env,HOME:root},stdio:['ignore','ignore','pipe','pipe','pipe']});
  const closed=once(child,'close'),pending=new Map();let sequence=0,buffer='',errors='';
  child.stderr.on('data',chunk=>{errors=(errors+chunk).slice(-750);});
  closed.then(()=>{for(const done of [...pending.values()])done({error:{message:'Chrome 已退出：'+errors}});});
  child.stdio[4].setEncoding('utf8').on('data',chunk=>{
    buffer+=chunk;let end;while((end=buffer.indexOf('\0'))>=0){const message=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);pending.get(message.id)?.(message);}
  });
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(Error('Chrome 超时：'+method+' '+errors));},30000);
    pending.set(id,message=>{clearTimeout(timer);pending.delete(id);if(message.error)reject(Error(message.error.message));else resolve(message.result);});
    child.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
  });
  async function page(){
    const {browserContextId}=await send('Target.createBrowserContext');await send('Browser.setDownloadBehavior',{behavior:'allow',browserContextId,downloadPath:path.join(root,'downloads')});const {targetId}=await send('Target.createTarget',{url:'about:blank',browserContextId});
    const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
    const evaluate=async expression=>{const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sessionId);if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;};
    async function wait(expression){for(let count=0;count<100;count++){if(await evaluate(expression))return;await delay(50);}throw Error('页面未满足：'+expression+'；'+await evaluate('document.body.innerText.slice(-600)'));}
    return {evaluate,wait,async goto(url){await send('Page.navigate',{url},sessionId);await wait(`location.href===${JSON.stringify(url)} && document.readyState==='complete'`);}};
  }
  return {page,close:async()=>{child.kill();await closed;}};
}

for(const mode of ['auto','file']){
  const root=await mkdtemp(path.join(tmpdir(),'market-lens-browser-')),directory=path.join(root,'data'),legacy=path.join(root,'old'),id='22222222-1234-4234-8234-123456789abc';
  const folder=path.join(legacy,'.analysis',id);await mkdir(folder,{recursive:true});
  await writeFile(path.join(folder,'task.json'),JSON.stringify({id,status:'completed',createdAt:'2025-01-01T00:00:00Z',request:{symbols:['FIX.A']},events:[]}));await writeFile(path.join(folder,'result.md'),'# 虚构浏览器报告');
  const oldCache=path.join(legacy,'.cache'),asset={symbol:'FIX.NEW',name:'虚构离线资产',en:'Fixture',currency:'USD',type:'stock'},points=[1,2,3].map(day=>({date:`2025-01-0${day}`,close:day,adj:day}));await mkdir(oldCache);
  const quote={asset,points,price:3,asOf:'2025-01-03',fetchedAt:'2025-01-04T00:00:00Z',source:'离线夹具',sourceUrl:'https://example.invalid/',basis:'测试日线'};
  await writeFile(path.join(oldCache,createHash('sha256').update('chart-v2:FIX.NEW').digest('hex')+'.json'),JSON.stringify({saved:1,value:quote}));
  let chrome,server;
  try{
    server=await startService(directory,{mode,legacy});chrome=await browser(root);let page=await chrome.page();
    const originA=server.origin,originB=originA.replace('127.0.0.1','localhost');
    async function seed(origin,symbol,theme){
      await page.goto(origin+'/api/health');assert.equal(await page.evaluate('localStorage.length'),0);
      await page.evaluate(`localStorage.setItem('guanlan-v1',${JSON.stringify(JSON.stringify({watch:[symbol,'FIX.SHARED'],asset:symbol,compare:[symbol]}))});localStorage.setItem('market-lens-appearance',${JSON.stringify(theme)})`);
    }
    const count=number=>page.wait(`document.querySelector('#watch-count')?.textContent==='${number}'`);
    const click=selector=>page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await seed(originA,'FIX.A','blue');await page.goto(originA+'/#watchlist');await count(2);
    await seed(originB,'FIX.B','graphite');await page.goto(originB+'/#watchlist');await count(3);assert.equal(await page.evaluate('document.documentElement.dataset.theme'),'blue');
    await click('[data-watch="FIX.SHARED"]');await count(2);
    await page.goto(originA+'/#watchlist');await count(2);assert.ok(await page.evaluate(`document.querySelector('[data-watch="FIX.A"]') && !!document.querySelector('[data-watch="FIX.B"]')`));
    await page.goto(originA+'/#research/FIX.NEW');await page.wait(`!!document.querySelector('[data-watch="FIX.NEW"]')`);
    await click('[data-watch="FIX.NEW"]');await count(3);await page.wait(`!!document.querySelector('#export-report:not(:disabled)')`);await click('#refresh-btn');await page.wait(`performance.getEntriesByType('resource').some(entry=>entry.name.includes('/api/chart?symbol=FIX.NEW&refresh=1'))`);
    await page.wait(`document.querySelector('#export-report:not(:disabled)') && document.body.textContent.includes('历史缓存')`);await click('#export-report');await page.wait(`document.querySelector('#toast').textContent.includes('保存到本机分析记录')`);
    await click('[data-add-compare="FIX.NEW"]');await page.wait(`!!document.querySelector('[data-remove-compare="FIX.NEW"]')`);
    await click('#theme-btn');await click('[data-skin="paper"]');await page.wait(`document.documentElement.dataset.theme==='paper'`);await click('[data-close="theme-dialog"]');
    assert.equal(await page.evaluate(`localStorage.getItem('market-lens-appearance')`),'blue');
    assert.deepEqual(await page.evaluate(`JSON.parse(localStorage.getItem('guanlan-v1')).watch`),['FIX.A','FIX.SHARED']);
    await page.goto(originA+'/#ai');await page.wait(`document.querySelector('.ai-report')?.textContent.includes('虚构离线资产')`);await click(`[data-ai-task="${id}"]`);await page.wait(`document.querySelector('.ai-report')?.textContent.includes('虚构浏览器报告')`);
    await server.stop();server=await startService(directory,{mode});page=await chrome.page();
    await page.goto(server.origin+'/#watchlist');await count(3);assert.equal(await page.evaluate('localStorage.length'),0);
    const data=await page.evaluate(`fetch('/api/preferences',{headers:{'X-Market-Lens-Client':'preferences'}}).then(response=>response.json())`);
    assert.deepEqual(data.preferences,{watch:['FIX.A','FIX.B','FIX.NEW'],asset:'FIX.NEW',compare:['FIX.A','FIX.NEW'],theme:'paper'});
    await page.goto(server.origin+'/#ai');await page.wait(`document.querySelector('.ai-report')?.textContent.includes('虚构离线资产')`);await click(`[data-ai-task="${id}"]`);await page.wait(`document.querySelector('.ai-report')?.textContent.includes('虚构浏览器报告')`);
    console.log(`PASS ${data.mode}：临时 Chrome 双来源迁移、增删、对比、主题、手动刷新、换端口/空浏览器恢复、Markdown 历史`);
  }finally{try{await chrome?.close();}finally{try{await server?.stop();}finally{await rm(root,{recursive:true,force:true,maxRetries:3});}}}
}
