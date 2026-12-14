const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (value, digits=2) => Number.isFinite(value) ? value.toLocaleString('en-US', {minimumFractionDigits:digits, maximumFractionDigits:digits}) : '—';
const settings = new Map();
export function priceDomain(values, logarithmic=false) {
  const valid = values.filter(v => Number.isFinite(v) && (!logarithmic || v > 0));
  if (!valid.length) return [0, 1];
  const transformed = logarithmic ? valid.map(Math.log) : valid;
  const low = Math.min(...transformed), high = Math.max(...transformed);
  // Fit the observed range, including flat series, without forcing the axis to zero.
  const pad = Math.max((high-low)*.055, Math.abs(high)*.0002, .000001);
  return [low-pad, high+pad];
}
export function resolveSelection(points, from, to) {
  return points.filter(p => (!from || p.date >= from) && (!to || p.date <= to));
}
export function intervalFacts(points) {
  if (points.length < 2) return null;
  const first=points[0], last=points.at(-1);
  let peak=first.adj ?? first.value, drawdown=0;
  for (const p of points) { const v=p.adj ?? p.value; peak=Math.max(peak,v); drawdown=Math.min(drawdown,v/peak-1); }
  return {from:first.date,to:last.date,n:points.length,priceChange:last.value-first.value,
    change:(last.adj ?? last.value)/(first.adj ?? first.value)-1,drawdown,
    low:Math.min(...points.map(p=>p.value)),high:Math.max(...points.map(p=>p.value))};
}

export function drawMarketChart(container, input, {percent=false, unitLabel='', digits=2, onAnalyze=()=>{}}={}) {
  if (!container) return;
  const series=input.filter(s=>s.points.length>=2);
  if (!series.length) {container.innerHTML='<div class="chart-empty">暂无足够数据，请等待同步或扩大时间范围。</div>';return;}
  const key=container.id+series.map(s=>s.symbol||s.name).join('|');
  const signature=series[0].points[0].date+series[0].points.at(-1).date;
  let config=settings.get(key);
  if (!config || config.signature!==signature) config={signature,mode:'line',log:false,zoom:null,selection:null};
  settings.set(key,config);
  const source=series[0].points;
  const candles=series.length===1 && source.every(p=>[p.open,p.high,p.low,p.value].every(Number.isFinite));
  const canLog=!percent && series.every(s=>s.points.every(p=>p.value>0 && (!candles || p.low>0)));
  function render() {
    const shown=series.map(s=>({...s,points:config.zoom?resolveSelection(s.points,...config.zoom):s.points}));
    const points=shown[0].points, n=points.length;
    container.innerHTML=`<div class="chart-tools"><div class="chart-segments" role="group" aria-label="图表样式"><button data-mode="line" aria-pressed="${config.mode==='line'}">走势线</button>${candles?`<button data-mode="candle" aria-pressed="${config.mode==='candle'}">日 K 线</button>`:''}</div><div class="chart-segments" role="group" aria-label="纵轴刻度"><button data-scale="linear" aria-pressed="${!config.log}">线性</button>${canLog?`<button data-scale="log" aria-pressed="${config.log}">对数</button>`:''}</div><button class="text-btn" data-reset ${config.zoom?'':'disabled'}>恢复全段</button><button class="btn small" data-ai-all>✦ AI 分析资产</button></div><div class="chart-readout" aria-live="off">移动查看每日数据 · 拖动选段，可放大或交给 AI 分析</div><div class="chart-stage" tabindex="0" role="group" aria-label="交互趋势图，左右方向键查看每日数据；下方日期可选择分析区间"></div><div class="chart-scale-note">${config.log?'对数刻度：相同距离表示相同比例变化':'纵轴适配可见区间，未从零起算'} · ${percent?'本币累计变化':'原始日线，无曲线平滑'} · ${n} 个观测点</div><div class="chart-selection"><div class="chart-date-fields"><label>开始日期<input type="date" data-date="from" aria-label="图表选段开始日期" min="${points[0].date}" max="${points.at(-1).date}" value="${config.selection?.[0]||''}"></label><span>—</span><label>结束日期<input type="date" data-date="to" aria-label="图表选段结束日期" min="${points[0].date}" max="${points.at(-1).date}" value="${config.selection?.[1]||''}"></label></div><div class="selection-summary" role="status">拖动图表，或用日期选择一段走势。</div><div class="selection-actions"><button class="btn secondary small" data-zoom disabled>放大选段</button><button class="btn small" data-ai-range disabled>✦ AI 分析选段</button><button class="text-btn" data-clear>清除选段</button></div></div>`;
    const stage=container.querySelector('.chart-stage');
    const W=Math.max(stage.clientWidth,240),H=stage.clientHeight||400,L=12,R=digits>2?80:72,T=29,B=31,pw=W-L-R,ph=H-T-B;
    const isCandle=candles && config.mode==='candle';
    const values=shown.flatMap(s=>s.points.flatMap(p=>isCandle?[p.low,p.high]:[p.value]));
    const [min,max]=priceDomain(values,config.log), transform=v=>config.log?Math.log(v):v;
    const x=i=>L+(i+.5)/n*pw,y=v=>T+(max-transform(v))/(max-min)*ph;
    const indexAt=clientX=>Math.max(0,Math.min(n-1,Math.floor((clientX-stage.getBoundingClientRect().left-L)/pw*n)));
    const color=(s,i)=>s.color||`var(--series-${i+1})`;
    const ticks=Array.from({length:7},(_,i)=>{const yy=T+i/6*ph,val=max-i/6*(max-min);return `<line x1="${L}" x2="${W-R}" y1="${yy}" y2="${yy}" stroke="var(--line)" stroke-dasharray="2 4"/><text x="${W-R+7}" y="${yy+4}" fill="var(--muted)" font-size="10">${num(config.log?Math.exp(val):val,digits)}${percent?'%':''}</text>`;}).join('');
    const tickCount=W<420?3:6;
    const dates=Array.from({length:tickCount},(_,i)=>Math.round(i/(tickCount-1)*(n-1))).map((i,j,a)=>`<text x="${x(i)}" y="${H-8}" text-anchor="${j===0?'start':j===a.length-1?'end':'middle'}" fill="var(--muted)" font-size="10">${points[i].date.slice(2).replaceAll('-','/')}</text>`).join('');
    const paths=shown.map((s,i)=>{
      if(isCandle) return s.points.map((p,j)=>{const c=p.value>=p.open?'var(--up)':'var(--down)',width=Math.max(1,Math.min(12,pw/n*.68));return `<line x1="${x(j)}" x2="${x(j)}" y1="${y(p.high)}" y2="${y(p.low)}" stroke="${c}"/><rect x="${x(j)-width/2}" y="${Math.min(y(p.open),y(p.value))}" width="${width}" height="${Math.max(1,Math.abs(y(p.open)-y(p.value)))}" fill="${c}"/>`;}).join('');
      const coordinates=s.points.map((p,j)=>`${x(j)},${y(p.value)}`).join(' ');
      return `${shown.length===1?`<polygon points="${x(0)},${H-B} ${coordinates} ${x(n-1)},${H-B}" fill="url(#area-${container.id})"/>`:''}<polyline points="${coordinates}" fill="none" stroke="${color(s,i)}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>`;
    }).join('');
    let extrema='';
    if(shown.length===1){for(const [label,fn] of [['高',Math.max],['低',Math.min]]){const val=fn(...points.map(p=>isCandle?(label==='高'?p.high:p.low):p.value));const i=points.findIndex(p=>(isCandle?(label==='高'?p.high:p.low):p.value)===val);extrema+=`<circle cx="${x(i)}" cy="${y(val)}" r="2.5" fill="var(--accent)"/><text x="${Math.max(L+3,Math.min(W-R-98,x(i)-15))}" y="${y(val)+(label==='高'?-9:16)}" fill="var(--ink)" font-size="10">${label} ${num(val,digits)}</text>`;}}
    stage.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(shown.map(s=>s.name).join('、'))} ${points[0].date} 至 ${points.at(-1).date} ${isCandle?'日K线':'走势'}"><defs><linearGradient id="area-${container.id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--accent)" stop-opacity=".13"/><stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>${ticks}${paths}${dates}${extrema}<rect class="brush" y="${T}" height="${ph}" fill="var(--accent)" opacity=".17" pointer-events="none" width="0"/><g class="chart-cross" style="display:none"><line class="cross-v" y1="${T}" y2="${H-B}" stroke="var(--muted)" stroke-dasharray="3 3"/><line class="cross-h" x1="${L}" x2="${W-R}" stroke="var(--muted)" stroke-dasharray="3 3"/><circle class="cross-dot" r="4" fill="var(--accent)" stroke="var(--paper)" stroke-width="2"/></g></svg><div class="chart-tooltip"></div>`;
    const readout=container.querySelector('.chart-readout'),tooltip=stage.querySelector('.chart-tooltip'),cross=stage.querySelector('.chart-cross'),brush=stage.querySelector('.brush');
    let drag=null,focusIndex=n-1;
    function hover(i){focusIndex=i;const p=points[i];const details=shown.map(s=>`${s.name} ${num(s.points[i].value,digits)}${percent?'%':unitLabel}`);if(candles)details.push(`开 ${num(p.open,digits)} · 高 ${num(p.high,digits)} · 低 ${num(p.low,digits)}`);if(candles&&p.volume>0)details.push(`成交量 ${num(p.volume,0)}`);if(i>0){const change=p.value-points[i-1].value;details.push(percent?`较前一日 ${num(change)} 个百分点`:`价格日变动 ${num(change/points[i-1].value*100)}%`);}readout.textContent=p.date+'  ·  '+details.join('  ·  ');tooltip.textContent=p.date+'\n'+details.join('\n');tooltip.style.display='block';tooltip.style.left=Math.max(2,Math.min(x(i)+14,W-tooltip.offsetWidth-2))+'px';tooltip.style.top=Math.max(3,Math.min(y(p.value)-tooltip.offsetHeight-15,H-tooltip.offsetHeight-3))+'px';cross.style.display='';const v=cross.querySelector('.cross-v'),h=cross.querySelector('.cross-h'),dot=cross.querySelector('.cross-dot');v.setAttribute('x1',x(i));v.setAttribute('x2',x(i));h.setAttribute('y1',y(p.value));h.setAttribute('y2',y(p.value));dot.setAttribute('cx',x(i));dot.setAttribute('cy',y(p.value));}
    function updateSelection(){
      const selected=config.selection?resolveSelection(points,...config.selection):[];
      const valid=selected.length>=2;
      container.querySelector('[data-zoom]').disabled=!valid;container.querySelector('[data-ai-range]').disabled=!valid;
      if(!valid){brush.setAttribute('width','0');container.querySelector('.selection-summary').textContent=config.selection?'请至少选择两个交易日，开始日期不能晚于结束日期。':'拖动图表，或用日期选择一段走势。';return;}
      const start=points.indexOf(selected[0]),end=points.indexOf(selected.at(-1));brush.setAttribute('x',x(start)-pw/n/2);brush.setAttribute('width',(end-start+1)*pw/n);
      const fact=intervalFacts(selected),change=percent?`${num(selected.at(-1).value-selected[0].value)} 个百分点`:unitLabel==='%'?`${num(fact.priceChange*100)} bp`:`${num(fact.change*100)}%`;
      container.querySelector('.selection-summary').textContent=`${fact.from} — ${fact.to} · ${fact.n} 个观测点 · ${percent?'累计曲线差值':unitLabel==='%'?'收益率变动':'区间收益（调整后）'} ${change}${!percent&&unitLabel!=='%'?' · 最大回撤 '+num(fact.drawdown*100)+'%':''}`;
    }
    function select(i,j){config.selection=[points[Math.min(i,j)].date,points[Math.max(i,j)].date];container.querySelector('[data-date="from"]').value=config.selection[0];container.querySelector('[data-date="to"]').value=config.selection[1];updateSelection();}
    stage.onpointerdown=e=>{if(e.button!==0)return;drag=indexAt(e.clientX);stage.setPointerCapture(e.pointerId);select(drag,drag);};
    stage.onpointermove=e=>{const i=indexAt(e.clientX);hover(i);if(drag!==null)select(drag,i);};
    stage.onpointerup=e=>{if(drag!==null)select(drag,indexAt(e.clientX));drag=null;if(stage.hasPointerCapture(e.pointerId))stage.releasePointerCapture(e.pointerId);};
    stage.onpointercancel=()=>{drag=null;};
    stage.onpointerleave=()=>{if(drag===null){tooltip.style.display='none';cross.style.display='none';}};
    stage.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();hover(Math.max(0,Math.min(n-1,focusIndex+(e.key==='ArrowRight'?1:-1))));}};
    container.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{config.mode=b.dataset.mode;render();});
    container.querySelectorAll('[data-scale]').forEach(b=>b.onclick=()=>{config.log=b.dataset.scale==='log';render();});
    container.querySelectorAll('[data-date]').forEach(el=>el.onchange=()=>{config.selection=[container.querySelector('[data-date="from"]').value,container.querySelector('[data-date="to"]').value];updateSelection();});
    container.querySelector('[data-zoom]').onclick=()=>{const selected=resolveSelection(points,...config.selection);if(selected.length<2)return;config.zoom=[selected[0].date,selected.at(-1).date];config.selection=null;render();};
    container.querySelector('[data-reset]').onclick=()=>{config.zoom=null;config.selection=null;render();};
    container.querySelector('[data-clear]').onclick=()=>{config.selection=null;render();};
    container.querySelector('[data-ai-all]').onclick=()=>onAnalyze({symbols:shown.map(s=>s.symbol),from:points[0].date,to:points.at(-1).date});
    container.querySelector('[data-ai-range]').onclick=()=>{const selected=resolveSelection(points,...config.selection);if(selected.length>=2)onAnalyze({symbols:shown.map(s=>s.symbol),from:selected[0].date,to:selected.at(-1).date});};
    updateSelection();
  }
  render();
}
