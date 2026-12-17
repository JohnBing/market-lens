const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const names={queued:'等待中',gathering:'整理数据',running:'分析中',completed:'已完成',failed:'未完成',cancelled:'已取消'};
const done=t=>['completed','failed','cancelled'].includes(t.status);
const date=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'';
export function safeMarkdown(text){
  function inline(raw){
    const links=[];
    const withTokens=raw.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,(_,label,url)=>{try{const u=new URL(url);if(!['https:','http:'].includes(u.protocol))return label;const token='\u0000'+links.length+'\u0000';links.push(`<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`);return token;}catch{return label;}});
    return esc(withTokens).replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\u0000(\d+)\u0000/g,(_,i)=>links[Number(i)]||'');
  }
  let code=false,inTable=false,html='';
  for(const line of String(text).split('\n')){
    if(line.startsWith('```')){if(inTable){html+='</tbody></table></div>';inTable=false;}html+=code?'</code></pre>':'<pre><code>';code=!code;continue;}
    if(code){html+=esc(line)+'\n';continue;}
    if(/^\s*\|.*\|\s*$/.test(line)){
      if(/^\s*\|[\s:|\-]+\|\s*$/.test(line))continue;
      if(!inTable){html+='<div class="table-wrap"><table class="finance-table"><tbody>';inTable=true;}
      html+='<tr>'+line.trim().slice(1,-1).split('|').map(cell=>'<td>'+inline(cell.trim())+'</td>').join('')+'</tr>';continue;
    }
    if(inTable){html+='</tbody></table></div>';inTable=false;}
    const heading=/^(#{1,6})\s+(.*)/.exec(line);
    if(heading){const level=Math.min(4,heading[1].length+1);html+=`<h${level}>${inline(heading[2])}</h${level}>`;}
    else if(/^\s*[-*]\s/.test(line))html+='<p class="report-bullet">'+inline(line.replace(/^\s*[-*]\s/,''))+'</p>';
    else if(/^---+$/.test(line.trim()))html+='<hr>';
    else if(line.trim())html+='<p>'+inline(line)+'</p>';
  }
  if(code)html+='</code></pre>';if(inTable)html+='</tbody></table></div>';return html;
}

export function createAnalysisUI({catalog,asset,toast}){
  const scope=task=>task.kind==='snapshot'?'固定规则快照 · 非 AI 生成':task.request.from?`${esc(task.request.from)} — ${esc(task.request.to)}`:'最近 6 个月';
  let token='',selected=[],tasks=[],current=null,draft={},polling=false,sequence=0,lastMarkup='',connected=null,searchSeq=0,viewSeq=0;
  const dialog=document.createElement('dialog');dialog.id='ai-dialog';dialog.className='ai-dialog';dialog.setAttribute('aria-labelledby','ai-dialog-title');
  document.body.append(dialog);
  async function request(route,body){const res=await fetch('/api/ai/'+route,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json','X-Market-Lens-Token':token},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const data=await res.json();if(!res.ok)throw new Error(data.error||'分析服务暂不可用');return data;}
  async function status(){connected=await request('status');token=connected.token;return connected;}
  const label=s=>asset(s)?.name||s;
  function chips(){const box=dialog.querySelector('.ai-chips');if(box)box.innerHTML=selected.map(s=>`<span class="compare-chip">${esc(label(s))}<button type="button" data-ai-remove="${esc(s)}" aria-label="移除分析资产 ${esc(label(s))}">×</button></span>`).join('');}
  function results(items){const box=dialog.querySelector('.ai-asset-results');if(!box)return;box.innerHTML=items.filter(a=>!selected.includes(a.symbol)).slice(0,8).map(a=>`<button type="button" data-ai-pick="${esc(a.symbol)}"><strong>${esc(a.name)}</strong><small>${esc(a.symbol)}</small><span>＋</span></button>`).join('');}
  async function open(input={}){
    draft={from:input.from||'',to:input.to||'',question:input.question||'',webSearch:input.webSearch!==false};selected=[...new Set(input.symbols?.filter(Boolean)||[])].slice(0,5);
    dialog.innerHTML=`<div class="dialog-title"><div><h2 id="ai-dialog-title">发起 Codex 分析</h2><p class="panel-caption">选择资产或一段走势，让分析围绕你的问题展开。</p></div><button type="button" data-close="ai-dialog" class="icon-btn" aria-label="关闭 AI 分析">×</button></div><form id="ai-form"><div class="ai-form-body"><label class="field-label">分析对象 <span>最多 5 项</span></label><div class="ai-chips"></div><input id="ai-asset-query" autocomplete="off" placeholder="搜索指数、股票、基金名称或代码" aria-label="选择 AI 分析资产"><div class="ai-asset-results"></div><div class="ai-dates"><label>开始日期<input name="from" type="date" value="${esc(draft.from)}" aria-label="AI 分析开始日期"></label><label>结束日期<input name="to" type="date" value="${esc(draft.to)}" aria-label="AI 分析结束日期"></label></div><p class="micro-copy">留空时分析最近 6 个月；填写日期时按各资产实际交易日取样。</p><label class="field-label" for="ai-question">你想了解什么？</label><textarea id="ai-question" name="question" maxlength="2000" rows="3" placeholder="例如：这段下跌的主要原因是什么？美元和利率如何影响后续走势？">${esc(draft.question)}</textarea><label class="ai-checkbox"><input type="checkbox" name="webSearch" ${draft.webSearch?'checked':''}>尝试检索公开资料，核对可能的涨跌原因</label><p class="micro-copy">所选资产、区间行情和研究问题将发送给本机 Codex 当前配置的模型服务；任务与报告保存在本机。使用现有 Codex 登录与额度。若当前模型不支持检索，会依据附带资料分析并标注未核实内容。</p><div class="ai-connection" role="status">正在检查 Codex…</div><div class="ai-form-error" role="alert"></div></div><div class="ai-form-footer"><button type="button" class="btn secondary" data-close="ai-dialog">稍后</button><button class="btn" type="submit" disabled>开始分析</button></div></form>`;
    chips();results(catalog());if(!dialog.open)dialog.showModal();
    dialog.querySelector('#ai-form').onsubmit=submit;
    dialog.querySelector('#ai-asset-query').oninput=async e=>{const q=e.target.value.trim(),seq=++searchSeq;const local=catalog().filter(a=>(a.name+a.symbol+(a.en||'')).toLowerCase().includes(q.toLowerCase()));results(local);if(!q)return;clearTimeout(open.searchTimer);open.searchTimer=setTimeout(async()=>{try{const res=await fetch('/api/search?q='+encodeURIComponent(q));const data=await res.json();if(seq===searchSeq&&dialog.open){for(const a of data.items||[])if(!catalog().some(x=>x.symbol===a.symbol))catalog().push(a);results(data.items||[]);}}catch{}},400);};
    const openSeq=++sequence;
    try{const c=await status();if(openSeq!==sequence)return;dialog.querySelector('.ai-connection').textContent=c.message;dialog.querySelector('[type="submit"]').disabled=!c.available||!c.loggedIn;}catch{if(openSeq===sequence)dialog.querySelector('.ai-connection').textContent='无法连接本地分析服务，请确认服务仍在运行。';}
  }
  async function submit(e){e.preventDefault();const form=e.currentTarget,button=form.querySelector('[type="submit"]'),error=form.querySelector('.ai-form-error');
    if(!selected.length){error.textContent='请先选择至少一项资产。';return;}
    const input={symbols:selected,from:form.elements.from.value,to:form.elements.to.value,question:form.elements.question.value,webSearch:form.elements.webSearch.checked};
    if(!!input.from!==!!input.to||input.from>input.to){error.textContent='请填写完整且顺序正确的起止日期，或将两项都留空。';return;}
    button.disabled=true;error.textContent='';button.textContent='正在创建任务…';
    try{await status();const task=await request('tasks',input);viewSeq++;current=task;dialog.close();location.hash='#ai';await refresh();toast('Codex 分析任务已创建，可在 AI 分析页查看结果。');}
    catch(err){error.textContent=err.message;}finally{button.disabled=false;button.textContent='开始分析';}
  }
  dialog.addEventListener('click',e=>{const b=e.target.closest('button');if(b?.dataset.aiRemove){selected=selected.filter(s=>s!==b.dataset.aiRemove);chips();results(catalog());}if(b?.dataset.aiPick){if(selected.length>=5){toast('最多选择 5 项资产');return;}selected.push(b.dataset.aiPick);chips();results(catalog());dialog.querySelector('#ai-asset-query').value='';}if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
  function page(){return `<div class="page-heading"><div><div class="eyebrow">CODEX RESEARCH</div><h1>让问题，得到有据的回答。</h1><p class="subtitle">按资产或走势区间发起分析，追踪进度，保留每一次判断。</p></div><button class="btn" data-ai-new>＋ 新建分析</button></div><div id="ai-workbench"><div class="loading-banner">正在读取分析任务…</div></div>`;}
  function render(){const box=document.querySelector('#ai-workbench');if(!box)return;
    let report='';
    if(current){const t=current;
      report=`<div class="ai-report-heading"><div><span class="tag ${t.status==='failed'?'down':t.status==='completed'?'up':''}">${names[t.status]||esc(t.status)}</span><h2>${esc(t.names?.join(' / ')||t.request.symbols.join(' / '))}</h2><p class="micro-copy">${scope(t)} · 创建于 ${date(t.createdAt)}</p></div><div class="heading-actions">${!done(t)?`<button class="btn secondary small" data-ai-cancel="${t.id}">停止分析</button>`:`<button class="btn secondary small" data-ai-retry>${t.kind==='snapshot'?'用 Codex 深入分析':'重新分析'}</button>`}${t.result?'<button class="btn small" data-ai-export>↓ 导出报告</button>':''}</div></div>${t.request.question?`<div class="ai-question-note"><strong>研究问题</strong><p>${esc(t.request.question)}</p></div>`:''}`;
      if(!done(t))report+=`<div class="ai-running"><span class="pulse-ring"></span><h3>${esc(t.stage)}</h3><p>通常需要几分钟。可以切换页面或关闭浏览器，保持本地服务运行即可。</p></div>`;
      if(t.error)report+=`<div class="error-banner">${esc(t.error)}</div>`;
      if(t.status==='cancelled')report+='<div class="source-box">任务已停止。可以调整范围后重新发起。</div>';
      if(t.result)report+=`<article class="ai-report">${safeMarkdown(t.result)}</article>`;
      report+=`<details class="ai-details"><summary>任务记录与数据快照</summary><p class="micro-copy">任务 ${t.id}${t.threadId?' · Codex 会话 '+esc(t.threadId):''}</p>${(t.events||[]).map(ev=>`<p class="micro-copy">${date(ev.at)} · ${esc(ev.text)}</p>`).join('')}${[...(t.evidence?.datasets||[]),...(t.evidence?.macroContext||[]).filter(d=>!d.unavailable)].map(d=>`<div class="source-box"><strong>${esc(d.asset.name)}</strong> · ${d.actualInterval.from} — ${d.actualInterval.to} · ${d.actualInterval.observations} 个观测点<br>${esc(d.source)} · 数据截至 ${d.asOf}${d.stale?' · 历史缓存':''}<br>${esc(d.basis)}</div>`).join('')}</details>`;
    }else report='<div class="empty-state"><span>✦</span><h3>从一个具体的问题开始</h3><p>选择资产进行深入研究，或在走势图中选中一段涨跌，交给 Codex 查证和分析。</p><button class="btn" data-ai-new>新建分析</button></div>';
    const html=`<aside class="panel ai-task-list"><div class="divider-title"><h2>分析记录</h2><span class="panel-tag">${tasks.length}</span></div>${tasks.map(t=>`<button class="ai-task ${current?.id===t.id?'selected':''}" data-ai-task="${t.id}"><span class="ai-task-top"><strong>${esc(t.names?.join(' / ')||t.request.symbols.join(' / '))}</strong><span class="tag">${names[t.status]}</span></span><span>${scope(t)}</span><small>${date(t.createdAt)}</small></button>`).join('')||'<p class="micro-copy" style="padding:20px">还没有分析任务</p>'}</aside><section class="panel ai-result-panel">${report}</section>`;
    if(html!==lastMarkup||!box.querySelector('.ai-task-list')){box.innerHTML=html;lastMarkup=html;}
  }
  async function refresh(){if(polling)return;polling=true;try{const response=await request('tasks');tasks=response.tasks;const revision=viewSeq,id=current?.id||tasks[0]?.id;if(id){const detail=await request('tasks/'+id);if(revision===viewSeq)current=detail;}render();}catch(e){const box=document.querySelector('#ai-workbench');if(box&&!box.querySelector('.ai-result-panel'))box.innerHTML=`<div class="error-banner">${esc(e.message)} <button class="text-btn" data-ai-refresh>重试</button></div>`;}finally{polling=false;}}
  document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;try{
    if(b.dataset.aiNew!==undefined)open();
    if(b.dataset.aiTask){const revision=++viewSeq,detail=await request('tasks/'+b.dataset.aiTask);if(revision===viewSeq){current=detail;render();}}
    if(b.dataset.aiCancel){viewSeq++;await status();current=await request('tasks/'+b.dataset.aiCancel+'/cancel',{});await refresh();}
    if(b.dataset.aiRetry!==undefined&&current)open(current.request);
    if(b.dataset.aiRefresh!==undefined)refresh();
    if(b.dataset.aiExport!==undefined&&current?.result){const blob=new Blob([current.result],{type:'text/markdown;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`观澜-${current.kind==='snapshot'?'研究快照':'Codex'}-${current.id.slice(0,8)}.md`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }catch(error){toast(error.message);}});
  setInterval(()=>{if(document.querySelector('#ai-workbench'))refresh();},3000);
  return {open,page,mount:()=>{lastMarkup='';refresh();}};
}
