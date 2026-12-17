import {normalizeSymbol} from './catalog.mjs';

const defaults={watch:['GC=F','^GSPC','AAPL','fund:110022'],compare:['GC=F','^GSPC','TLT'],asset:'GC=F',theme:'navy'};
const limits={watch:4096,compare:5};
const themes=new Set(['navy','paper','graphite','blue']);
const invalid=()=>Object.assign(new Error('保存内容无效或超过数量限制'),{status:400});
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function symbol(value){if(typeof value!=='string')throw invalid();try{return normalizeSymbol(value);}catch{throw invalid();}}
function symbols(values,limit){if(!Array.isArray(values)||values.length>limit)throw invalid();return [...new Set(values.map(symbol))];}
function field(key,value){
  if(key==='theme'&&themes.has(value))return value;
  if(key==='asset')return symbol(value);
  if(Object.hasOwn(limits,key))return symbols(value,limits[key]);
  throw invalid();
}
export const emptyPreferences=()=>({version:1,revision:0,values:{},imported:{}});
export const preferences=record=>({...defaults,...record.values});
export function decodePreferences(text){
  const record=JSON.parse(text);
  if(!object(record)||record.version!==1||!Number.isSafeInteger(record.revision)||record.revision<0||!object(record.values)||!object(record.imported))throw Error('不支持或损坏的偏好记录');
  for(const [key,value] of Object.entries(record.values))field(key,value);
  for(const [origin,seen] of Object.entries(record.imported)){
    if(!/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(origin))throw invalid();
    symbols(seen,Infinity);
  }
  if(record.dismissed!==undefined)symbols(record.dismissed,Infinity);
  return record;
}
export function changePreferences(record,input,origin){
  if(!object(input)||!Object.keys(input).length)throw invalid();
  const values=record.values;
  for(const [key,raw] of Object.entries(input)){
    if(!origin&&['watchAdd','watchRemove','compareAdd','compareRemove'].includes(key)){
      const target=key.startsWith('watch')?'watch':'compare',item=symbol(raw),list=values[target]??defaults[target];
      values[target]=key.endsWith('Add')?symbols([...new Set([...list,item])],limits[target]):list.filter(entry=>entry!==item);
      if(key==='watchRemove')record.dismissed=[...new Set([...(record.dismissed??[]),item])];
      if(key==='watchAdd'&&record.dismissed)record.dismissed=record.dismissed.filter(entry=>entry!==item);
    }else{
      if(!origin&&key==='watch')throw invalid();
      const value=field(key,raw);
      if(!origin){values[key]=value;continue;}
      if(key==='watch'){
        const seen=new Set(record.imported[origin]??[]),dismissed=new Set(record.dismissed);
        values.watch=symbols([...new Set([...(values.watch??[]),...value.filter(entry=>!seen.has(entry)&&!dismissed.has(entry))])],limits.watch);
        record.imported[origin]=[...new Set([...seen,...value])];
      }else if(!Object.hasOwn(values,key))values[key]=value;
    }
  }
}
