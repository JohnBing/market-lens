import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';

export function createCache(directory,now=Date.now,{legacy,indexCache,findCache}={}) {
  const memory=new Map(), pending=new Map();
  return async function cached(key,ttl,loader,refresh=false) {
    const name=createHash('sha256').update(key).digest('hex')+'.json',filename=new URL(name,directory);
    if(!memory.has(key))memory.set(key,(async()=>{
      const indexed=findCache?.(key);
      const candidates=new Set([filename.href,legacy&&new URL(name,legacy).href,indexed].filter(Boolean));
      for(const source of candidates){
        if(!source.startsWith('file:')||!source.endsWith('/'+name))continue;
        let entry;
        try{entry=JSON.parse(await readFile(new URL(source),'utf8'));}catch(error){if(error.code!=='ENOENT')console.warn('无法读取行情缓存',name,error.code||'格式无效');continue;}
        if(entry&&Number.isFinite(entry.saved)&&entry.value){indexCache?.(key,entry.saved,source);return entry;}
      }
      return null;
    })());
    const old=await memory.get(key);
    if(pending.has(key))return pending.get(key);
    if(!refresh && old && now()-old.saved<ttl)return {...old.value,cached:true,stale:false};
    const task=(async()=>{
      let value;
      try {value=await loader();} catch(error) {
        if(old)return {...old.value,cached:true,stale:true,warning:'数据源暂不可用，显示上次成功获取的历史缓存。'};
        memory.delete(key);
        throw error;
      }
      const entry={saved:now(),value};
      memory.set(key,entry);
      await mkdir(directory,{recursive:true,mode:0o700});
      const tmp=new URL(filename.href+'.'+randomUUID()+'.tmp');
      await writeFile(tmp,JSON.stringify(entry),{mode:0o600});await rename(tmp,filename);
      indexCache?.(key,entry.saved,filename.href);
      return {...value,cached:false,stale:false};
    })();
    pending.set(key,task);
    try {return await task;} finally {pending.delete(key);}
  };
}
