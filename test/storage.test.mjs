import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,writeFile,rm,chmod,access} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {detectSQLite,openStorage,storagePaths} from '../lib/storage.mjs';
import {AnalysisManager} from '../lib/analysis.mjs';
import {createCache} from '../lib/cache.mjs';
import {startService} from './support/service.mjs';

const binding=await detectSQLite();
const temp=async context=>{const root=await mkdtemp(path.join(tmpdir(),'market-lens-fixture-'));context.after(()=>rm(root,{recursive:true,force:true}));return root;};
const originA='http://localhost:4318',originB='http://127.0.0.1:4319';
const legacyA={watch:['fixture.a','FIXTURE.B'],compare:[],asset:'FIXTURE.A',theme:'blue'};
const legacyB={watch:['FIXTURE.B','FIXTURE.A','FIXTURE.C'],compare:['OTHER'],asset:'OTHER',theme:'navy'};
const reportId='12345678-1234-4234-9234-123456789abc';
const report='# 虚构研究\n这是离线测试报告。';
async function seedReport(directory){
  const folder=path.join(directory,reportId);await mkdir(folder,{recursive:true});
  const record={id:reportId,status:'completed',createdAt:'2026-01-01T00:00:00Z',request:{symbols:['FIXTURE.A']},result:'',events:[]};
  await writeFile(path.join(folder,'task.json'),JSON.stringify(record));await writeFile(path.join(folder,'result.md'),report);await writeFile(path.join(folder,'evidence.json'),JSON.stringify({fixture:true}));
  return record;
}
test('默认路径固定于系统用户，指定数据目录不读取当前工作区的旧文件',()=>{
  const base=storagePaths({},'darwin','/fixture').directory;assert.equal(base,'/fixture/Library/Application Support/Market Lens');
  assert.equal(storagePaths({MARKET_LENS_PORT:'4521'},'darwin','/fixture').directory,base);
  assert.deepEqual(storagePaths({MARKET_LENS_DATA_DIR:'/tmp/test'}),{directory:'/tmp/test',legacy:null});
  assert.throws(()=>storagePaths({MARKET_LENS_DATA_DIR:'relative'}));
});
for(const mode of ['auto','file'])test(`${mode}：旧来源合并、幂等、并存的用户修改、旧报告与历史行情`,async context=>{
  const root=await temp(context),directory=path.join(root,'core'),legacy=path.join(root,'old','.analysis'),analysisDirectory=path.join(directory,'.analysis');
  const original=await seedReport(legacy),legacyFolder=path.join(legacy,reportId);
  let store=await openStorage({directory,mode});
  try{
    assert.equal(store.mode,mode==='auto'&&binding?'sqlite':'file');
    assert.deepEqual(store.update(legacyA,originA).watch,['FIXTURE.A','FIXTURE.B']);
    store.update({watchAdd:'MY.STAR',asset:'MY.RECENT',theme:'paper',compare:['MY.COMPARE']});
    store.update({watchRemove:'FIXTURE.A'});
    const before=await readFile(path.join(directory,'preferences.json'),'utf8');store.update(legacyA,originA);
    assert.equal(await readFile(path.join(directory,'preferences.json'),'utf8'),before);
    const expected={watch:['FIXTURE.B','MY.STAR','FIXTURE.C'],asset:'MY.RECENT',theme:'paper',compare:['MY.COMPARE']};
    assert.deepEqual(store.update(legacyB,originB),expected);assert.deepEqual(store.update(legacyA,originA),expected);
    for(const invalid of [null,{}, {watch:[]},{theme:'invisible'},{asset:{}},{compare:Array(6).fill('TEST')},{watchAdd:'../missing'},{unknown:true}])assert.throws(()=>store.update(invalid));
    assert.deepEqual(store.getPreferences(),expected);
    const manager=new AnalysisManager({directory:analysisDirectory,legacy,store});await manager.ready;
    assert.deepEqual(await readdir(analysisDirectory),[]);assert.equal((await manager.list())[0].id,reportId);
    assert.equal((await manager.get(reportId)).result,report);assert.deepEqual((await manager.get(reportId)).evidence,{fixture:true});
    assert.equal(await readFile(path.join(legacyFolder,'task.json'),'utf8'),JSON.stringify(original));
    assert.deepEqual(await readdir(path.join(analysisDirectory,reportId)),['task.json']);assert.equal(await readFile(path.join(legacyFolder,'result.md'),'utf8'),report);
    const key='chart-v2:FIXTURE.A',name=createHash('sha256').update(key).digest('hex')+'.json',entry={saved:100,value:{price:7,asOf:'2001-01-01',fetchedAt:100}};
    const oldCache=path.join(root,'old','.cache'),newCache=path.join(directory,'.cache');await mkdir(oldCache);await writeFile(path.join(oldCache,name),JSON.stringify(entry));
    const url=folder=>pathToFileURL(folder+path.sep),offline=()=>{throw Error('offline fixture');};
    const cache=createCache(url(newCache),()=>100000,{legacy:url(oldCache),...store});
    const stale=await cache(key,60000,offline);assert.equal(stale.stale,true);assert.equal(stale.fetchedAt,100);
    await assert.rejects(access(newCache));
    if(store.mode==='sqlite'){assert.equal(store.reportRows().length,1);assert.equal((await createCache(url(newCache),()=>0,store)(key,60000,offline)).price,7);}
    await cache(key,60000,()=>({...entry.value,price:8}),true);await cache(key,60000,()=>({...entry.value,price:9}),true);
    assert.deepEqual(await readdir(newCache),[name]);assert.equal(await readFile(path.join(oldCache,name),'utf8'),JSON.stringify(entry));
    store.close();store=await openStorage({directory,mode});assert.deepEqual(store.getPreferences(),expected);
    const restarted=new AnalysisManager({directory:analysisDirectory,store});assert.equal((await restarted.get(reportId)).result,report);
    assert.equal((await createCache(url(newCache),()=>300000,store)(key,60000,offline)).price,9);
    if(store.mode==='sqlite'){
      const reader=new binding(path.join(directory,'market-lens.sqlite'),{readOnly:true});try{
        assert.equal(reader.prepare('SELECT COUNT(*) AS count FROM cache_index').get().count,1);
        assert.equal(JSON.parse(reader.prepare('SELECT record FROM reports').get().record).result,report);
      }finally{reader.close();}
    }
  }finally{store.close();}
});
test('缺少绑定自动回退；切换时文件增量重新进入 SQLite，不创建分叉',async context=>{
  const directory=await temp(context);let store=await openStorage({directory,probe:async()=>null});
  assert.equal(store.mode,'file');store.update({watchAdd:'FIRST'});store.close();await assert.rejects(access(path.join(directory,'market-lens.sqlite')));
  store=await openStorage({directory});assert.ok(store.getPreferences().watch.includes('FIRST'));store.update({theme:'graphite'});store.close();
  store=await openStorage({directory,probe:async()=>null});assert.equal(store.getPreferences().theme,'graphite');store.update({watchAdd:'SECOND'});store.close();
  store=await openStorage({directory});assert.ok(store.getPreferences().watch.includes('SECOND'));store.close();
});
test('损坏、不支持的数据库、权限错误、重复进程和损坏的 JSON 不会被静默替换',async context=>{
  const directory=await temp(context),file=path.join(directory,'market-lens.sqlite'),portable=path.join(directory,'preferences.json');
  const store=await openStorage({directory,mode:'file'});await assert.rejects(openStorage({directory}),/另一个服务/);store.close();
  const snapshot=await readFile(portable);await writeFile(file,'this is a fictitious damaged database');
  await assert.rejects(openStorage({directory}),/SQLite/);assert.equal(await readFile(file,'utf8'),'this is a fictitious damaged database');assert.deepEqual(await readFile(portable),snapshot);
  await rm(file);if(binding){
    const other=new binding(file);other.exec('CREATE TABLE fixture(id INTEGER); PRAGMA user_version=999');other.close();
    const bytes=await readFile(file);await assert.rejects(openStorage({directory}),/版本/);assert.deepEqual(await readFile(file),bytes);
    if(process.getuid?.()>0){await chmod(file,0o000);try{await assert.rejects(openStorage({directory}),{code:'EACCES'});}finally{await chmod(file,0o600);}}
    const damaged=bytes.subarray(0,512);await writeFile(file,damaged);await assert.rejects(openStorage({directory}));assert.deepEqual(await readFile(file),damaged);
  }
  await writeFile(portable,'invalid JSON');await assert.rejects(openStorage({directory,mode:'file'}));assert.equal(await readFile(portable,'utf8'),'invalid JSON');
});
test('写入失败不确认成功，不用默认值覆盖上一次偏好',async context=>{
  const directory=await temp(context),file=path.join(directory,'preferences.json');let store=await openStorage({directory});
  store.update({theme:'paper'});const before=await readFile(file);await rm(file);await mkdir(file);
  try{assert.throws(()=>store.update({theme:'graphite'}),/写入失败/);assert.throws(()=>store.getPreferences(),/写入失败/);}finally{store.close();}
  await rm(file,{recursive:true});await writeFile(file,before);store=await openStorage({directory});try{assert.equal(store.getPreferences().theme,'paper');}finally{store.close();}
});
test('本机 API 校验同源和输入；停止、换端口与异常重启后保留后端数据',async context=>{
  const directory=await temp(context);let server=await startService(directory);
  const headers={'X-Market-Lens-Client':'preferences'};
  try{
    assert.equal((await (await fetch(server.origin+'/api/health')).json()).storage,binding?'sqlite':'file');
    const url=server.origin+'/api/preferences';
    assert.equal((await fetch(url)).status,403);assert.equal((await fetch(url,{headers:{...headers,Origin:originA}})).status,403);
    const {token}=await(await fetch(url,{headers})).json();assert.ok(token);
    const write=(body,overrides={})=>fetch(url,{method:'POST',headers:{...headers,'Content-Type':'application/json','X-Market-Lens-Token':token,Origin:server.origin,...overrides},body:JSON.stringify(body)});
    for(const override of [{'X-Market-Lens-Token':'bad'},{Origin:'null'},{Origin:originB},{'Sec-Fetch-Site':'cross-site'},{'Content-Type':'text/plain'}])assert.equal((await write({theme:'blue'},override)).status,403,JSON.stringify(override));
    const wrongHost=await new Promise((resolve,reject)=>http.get(url,{headers:{...headers,Host:'untrusted.invalid'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject));assert.equal(wrongHost,403);
    assert.equal((await write({theme:'unsafe'})).status,400);assert.equal((await write({watchAdd:'x'.repeat(170000)})).status,413);
    const archive=(input,origin)=>fetch(server.origin+'/api/research/snapshots',{method:'POST',headers:{...headers,'Content-Type':'application/json','X-Market-Lens-Token':token,Origin:origin},body:JSON.stringify(input)});
    assert.equal((await archive({symbol:'OFFLINE',text:report},originB)).status,403);assert.equal((await archive({symbol:5,text:report},server.origin)).status,400);
    const created=await archive({symbol:'OFFLINE',text:report},server.origin);assert.equal(created.status,201);const {id}=await created.json();
    assert.equal((await fetch(server.origin+'/api/ai/tasks',{method:'POST',headers:{'Content-Type':'application/json','X-Market-Lens-Token':token,Origin:server.origin},body:'{}'})).status,403);
    assert.equal((await write({watchAdd:'OFFLINE-STAR',asset:'OFFLINE-LAST',theme:'paper',compare:[]})).status,200);
    await server.stop('SIGKILL');server=await startService(directory,{mode:'file'});
    const response=await(await fetch(server.origin+'/api/preferences',{headers})).json();assert.equal(response.mode,'file');assert.ok(response.preferences.watch.includes('OFFLINE-STAR'));assert.equal(response.preferences.theme,'paper');assert.equal(response.preferences.asset,'OFFLINE-LAST');assert.deepEqual(response.preferences.compare,[]);
    const restored=await(await fetch(server.origin+'/api/ai/tasks/'+id)).json();assert.equal(restored.kind,'snapshot');assert.equal(restored.result,report);assert.equal(await readFile(path.join(directory,'.analysis',id,'result.md'),'utf8'),report);
  }finally{await server.stop();}
});
