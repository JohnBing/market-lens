export function legacyPreferences(storage){
  const input={},warnings=[];
  try{
    const saved=JSON.parse(storage.getItem('guanlan-v1')||'{}');
    for(const key of ['watch','compare','asset'])if(saved&&Object.hasOwn(saved,key))input[key]=saved[key];
  }catch{warnings.push('无法读取此地址的旧观察清单');}
  try{const theme=storage.getItem('market-lens-appearance');if(theme!==null)input.theme=theme;}catch{warnings.push('无法读取此地址的旧主题');}
  return {input,warnings};
}
export function preferenceClient(){
  let token,queue=Promise.resolve();
  async function request(route,input){
    const headers={'X-Market-Lens-Client':'preferences'};
    if(input){headers['Content-Type']='application/json';headers['X-Market-Lens-Token']=token;}
    const response=await fetch('/api/'+route,{method:input?'POST':'GET',headers,body:input?JSON.stringify(input):undefined,signal:AbortSignal.timeout(15000)});
    const data=await response.json();if(!response.ok)throw Error(data.error||'无法连接本机存储');return data;
  }
  return {
    async load(warn){
      const data=await request('preferences');token=data.token;
      try{
        const {input,warnings}=legacyPreferences(window.localStorage);
        if(Object.keys(input).length)data.preferences=(await request('preferences/import',input)).preferences;
        if(warnings.length)warn(warnings.join('；'));
      }catch(error){warn(`旧设置未导入，原件仍保留：${error.message}`);}
      return data;
    },
    write(input){const result=queue.then(()=>request('preferences',input)).then(data=>data.preferences);queue=result.catch(()=>{});return result;},
    archive:(symbol,text)=>request('research/snapshots',{symbol,text})
  };
}
