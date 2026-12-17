import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {AnalysisManager,codexStatus} from './lib/analysis.mjs';
import {catalog,bySymbol,defaultSymbols,normalizeSymbol} from './lib/catalog.mjs';
import {configureCache,getChart,getNews,getFundamentals,searchAssets,searchFunds} from './lib/data.mjs';
import {storagePaths,openStorage} from './lib/storage.mjs';
const root=path.resolve(fileURLToPath(new URL('./public/',import.meta.url)));
const port=Number(process.env.MARKET_LENS_PORT||4318);
const paths=storagePaths();
let store,analysis;
try{
  store=await openStorage({...paths,mode:process.env.MARKET_LENS_STORAGE||'auto'});
  process.once('exit',()=>store.close());
  configureCache(paths,store);
  analysis=new AnalysisManager({directory:path.join(paths.directory,'.analysis'),legacy:paths.legacy&&path.join(paths.legacy,'.analysis'),store});await analysis.ready;
}catch(error){console.error(`无法打开本地数据：${paths.directory}（${error.message}）。未切换到空存储；请先备份并检查权限、锁或数据完整性。`);process.exit(1);}
const actionToken=randomBytes(32).toString('hex');
const preferenceToken=randomBytes(32).toString('hex');
const json=(res,status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));};
async function bodyJSON(req,limit=12000){const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>limit)throw Object.assign(new Error('请求内容过长'),{status:413});chunks.push(chunk);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Object.assign(new Error('请求格式无效'),{status:400});}}
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'");
  try {
    const listeningPort=server.address().port;
    if(![`localhost:${listeningPort}`,`127.0.0.1:${listeningPort}`].includes(req.headers.host))return json(res,403,{error:'仅允许本机访问'});
    const url=new URL(req.url,'http://localhost');
    const origin=`http://${req.headers.host}`,foreign=(req.headers.origin!==undefined&&req.headers.origin!==origin)||(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin');
    if(['/api/preferences','/api/preferences/import','/api/research/snapshots'].includes(url.pathname)){
      if(foreign||req.headers['x-market-lens-client']!=='preferences')return json(res,403,{error:'仅接受本机同源页面请求'});
      try{
        if(req.method==='GET'&&url.pathname==='/api/preferences')return json(res,200,{preferences:store.getPreferences(),mode:store.mode,token:preferenceToken});
        if(req.method!=='POST')return json(res,405,{error:'不支持这个操作'});
        if(req.headers.origin!==origin||req.headers['x-market-lens-token']!==preferenceToken||!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return json(res,403,{error:'页面验证已过期，请刷新后重试'});
        const input=await bodyJSON(req,160000);
        if(url.pathname==='/api/research/snapshots')return json(res,201,await analysis.archiveSnapshot(input));
        return json(res,200,{preferences:store.update(input,url.pathname.endsWith('/import')?origin:undefined)});
      }catch(error){if(error.status)throw error;console.error('本地存储错误',error.message);return json(res,500,{error:'本机数据读写失败，请检查启动窗口和数据目录；未切换到空存储。'});}
    }
    if(url.pathname.startsWith('/api/ai/')){
      if(foreign)return json(res,403,{error:'仅允许本机同源访问'});
      if(req.method==='POST'){
        if(req.headers['x-market-lens-token']!==actionToken || !req.headers['content-type']?.startsWith('application/json') || (req.headers.origin&&req.headers.origin!==`http://${req.headers.host}`))return json(res,403,{error:'页面验证已过期，请刷新后重试'});
        if(url.pathname==='/api/ai/tasks')return json(res,202,await analysis.create(await bodyJSON(req)));
        const cancel=/^\/api\/ai\/tasks\/([a-f0-9-]{36})\/cancel$/.exec(url.pathname);
        if(cancel)return json(res,200,await analysis.cancel(cancel[1]));
      }
      if(req.method==='GET'){
        if(url.pathname==='/api/ai/status')return json(res,200,{...await codexStatus(),token:actionToken});
        if(url.pathname==='/api/ai/tasks')return json(res,200,{tasks:await analysis.list()});
        const task=/^\/api\/ai\/tasks\/([a-f0-9-]{36})$/.exec(url.pathname);
        if(task)return json(res,200,await analysis.get(task[1]));
      }
      return json(res,404,{error:'未知分析接口'});
    }
    if(req.method!=='GET')return json(res,405,{error:'不支持这个操作'});
    if(url.pathname==='/api/health')return json(res,200,{ok:true,app:'guanlan-market-lens',version:'1.1.0',storage:store.mode});
    if(url.pathname==='/api/catalog')return json(res,200,{assets:catalog,defaultSymbols});
    if(url.pathname==='/api/search') {
      const q=(url.searchParams.get('q')||'').trim().slice(0,80);
      const local=catalog.filter(a=>[a.symbol,a.name,a.en,a.tag].some(v=>v.toLowerCase().includes(q.toLowerCase())));
      if(!q)return json(res,200,{items:local});
      if(/^\d{6}$/.test(q)||/^fund:\d{6}$/i.test(q)) {
        const symbol=normalizeSymbol(q);
        try {const d=await getChart(symbol);return json(res,200,{items:[d.asset,...local.filter(x=>x.symbol!==symbol)]});}catch{}
      }
      const results=await Promise.allSettled([searchAssets(q),/[\u3400-\u9fff]/.test(q)?searchFunds(q):Promise.resolve([])]);
      const remote=results[0].status==='fulfilled'?results[0].value:[];
      const funds=results[1].status==='fulfilled'?results[1].value:[];
      const warning=results.every(r=>r.status==='rejected')?'在线搜索暂不可用，显示本地匹配结果。':undefined;
      return json(res,200,{items:[...new Map([...remote,...funds,...local].map(a=>[a.symbol,a])).values()],warning});
    }
    if(['/api/chart','/api/news','/api/fundamentals'].includes(url.pathname)){
      let symbol;try {symbol=normalizeSymbol(url.searchParams.get('symbol'));}catch(e){return json(res,400,{error:e.message});}
      const data=url.pathname==='/api/chart'?await getChart(symbol,url.searchParams.get('refresh')==='1'):url.pathname==='/api/news'?await getNews(symbol):await getFundamentals(symbol);
      return json(res,200,data);
    }
    if(url.pathname.startsWith('/api/'))return json(res,404,{error:'未知接口'});
    const pathname=url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname);
    const full=path.resolve(root,'.'+pathname);
    if(!full.startsWith(root+path.sep))return json(res,403,{error:'无法访问此路径'});
    let body;try {body=await readFile(full);}catch{return json(res,404,{error:'页面不存在'});}
    const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'}[path.extname(full)]||'application/octet-stream';
    res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-cache'});res.end(body);
  } catch(e) {
    if(e.status)return json(res,e.status,{error:e.message});
    console.error(new Date().toISOString(),req.url,e.message.slice(0,200));
    json(res,502,{error:'数据源暂不可用，请稍后重试。已有缓存会自动保留。',detail:'上游行情连接未成功'});
  }
});
server.listen(port,'127.0.0.1',()=>console.log(`观澜已启动：http://localhost:${server.address().port}（仅本机可访问）\n本机存储：${store.mode}（${store.reason}） ${paths.directory}`));
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?`端口 ${port} 已占用。可设置 MARKET_LENS_PORT=4318 后重试。`:e.message);process.exit(1);});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{analysis.stopChild();server.close();setTimeout(()=>process.exit(0),2500).unref();});
