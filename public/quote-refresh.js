export const QUOTE_INTERVAL = 60_000;

export function displayedQuotes(root) {
  return new Set([...root.querySelectorAll('[data-quote]')]
    .filter(element => element.getClientRects().length)
    .map(element => element.dataset.quote));
}

export function createQuoteRefresh({load, page=document, now=Date.now, setTimer=setTimeout, clearTimer=clearTimeout}) {
  let symbols=new Set(), timer;
  const nextCheck=new Map(), pending=new Map();

  function schedule() {
    clearTimer(timer);
    if(page.hidden)return;
    let next=Infinity;
    for(const symbol of symbols)if(!pending.has(symbol))next=Math.min(next,nextCheck.get(symbol)??0);
    if(next!==Infinity)timer=setTimer(check,Math.max(0,next-now()));
  }

  function request(symbol,force) {
    if(pending.has(symbol))return pending.get(symbol);
    const task=load(symbol,force).finally(()=>{
      pending.delete(symbol);
      nextCheck.set(symbol,now()+QUOTE_INTERVAL);
      schedule();
    });
    pending.set(symbol,task);
    return task;
  }

  function check(forced=[]) {
    const tasks=[];
    if(!page.hidden)for(const symbol of symbols){
      const force=forced.includes(symbol);
      if(force||(nextCheck.get(symbol)??0)<=now())tasks.push(request(symbol,force));
    }
    schedule();
    return Promise.allSettled(tasks);
  }
  page.addEventListener('visibilitychange',()=>check());
  return {
    show(visible){symbols=new Set(visible);return check();},
    refresh(selected=[...symbols]){return check(selected);}
  };
}
