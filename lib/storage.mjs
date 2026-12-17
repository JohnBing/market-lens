import {accessSync,closeSync,constants,linkSync,mkdirSync,openSync,readFileSync,readSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {changePreferences,decodePreferences,emptyPreferences,preferences} from './preferences.mjs';

const workspace=fileURLToPath(new URL('../',import.meta.url));
export function storagePaths(env=process.env,platform=process.platform,home=homedir()){
  const base=platform==='darwin'?path.join(home,'Library','Application Support'):platform==='win32'?(env.LOCALAPPDATA||path.join(home,'AppData','Local')):(env.XDG_DATA_HOME&&path.isAbsolute(env.XDG_DATA_HOME)?env.XDG_DATA_HOME:path.join(home,'.local','share'));
  if(env.MARKET_LENS_DATA_DIR&&!path.isAbsolute(env.MARKET_LENS_DATA_DIR))throw Error('MARKET_LENS_DATA_DIR 必须是绝对路径');
  if(env.MARKET_LENS_LEGACY_DIR&&!path.isAbsolute(env.MARKET_LENS_LEGACY_DIR))throw Error('MARKET_LENS_LEGACY_DIR 必须是绝对路径');
  return {directory:env.MARKET_LENS_DATA_DIR||path.join(base,'Market Lens'),legacy:env.MARKET_LENS_LEGACY_DIR||(env.MARKET_LENS_DATA_DIR?null:workspace)};
}
function optional(read){try{return read();}catch(error){if(error.code!=='ENOENT')throw error;return null;}}
function atomicWrite(file,text){const temp=file+'.'+randomUUID()+'.tmp';try{writeFileSync(temp,text,{mode:0o600,flag:'wx'});renameSync(temp,file);}finally{optional(()=>unlinkSync(temp));}}
function lockDirectory(directory){
  const lock=path.join(directory,'service.lock'),claim=lock+'.'+randomUUID(),recovery=lock+'.recovery';
  const owner=JSON.stringify({pid:process.pid,id:randomUUID()});
  writeFileSync(claim,owner,{mode:0o600,flag:'wx'});
  try{
    try{linkSync(claim,recovery);}catch(error){if(error.code==='EEXIST')throw Error('数据目录正在加锁，请稍后重试；若持续失败请检查 service.lock.recovery');throw error;}
    try{
      const existing=optional(()=>JSON.parse(readFileSync(lock,'utf8')));
      if(existing){
        if(!Number.isSafeInteger(existing.pid)||existing.pid<1)throw Error('数据目录锁无效，请先备份并检查 service.lock');
        try{process.kill(existing.pid,0);throw Error('数据目录正由另一个服务使用，请先关闭原服务或指定其他数据目录');}catch(error){if(error.code!=='ESRCH')throw error;}
        optional(()=>unlinkSync(lock));
      }
      linkSync(claim,lock);
    }finally{unlinkSync(recovery);}
  }finally{unlinkSync(claim);}
  return ()=>{if(optional(()=>readFileSync(lock,'utf8'))===owner)unlinkSync(lock);};
}
export async function detectSQLite(){
  let DatabaseSync;
  try{({DatabaseSync}=await import('node:sqlite'));}catch(error){if(['ERR_UNKNOWN_BUILTIN_MODULE','ERR_MODULE_NOT_FOUND','ERR_DLOPEN_FAILED'].includes(error.code))return null;throw error;}
  if(typeof DatabaseSync!=='function')return null;
  try{const probe=new DatabaseSync(':memory:');try{probe.prepare('SELECT 1').get();}finally{probe.close();}}catch{return null;}
  return DatabaseSync;
}
function openDatabase(DatabaseSync,file,create){
  const db=new DatabaseSync(file);
  try{
    if(db.prepare('PRAGMA quick_check(1)').get().quick_check!=='ok')throw Error('SQLite 完整性检查失败');
    const version=db.prepare('PRAGMA user_version').get().user_version;
    if(create&&version===0){
      db.exec(`BEGIN; CREATE TABLE preferences(id INTEGER PRIMARY KEY CHECK(id=1), record TEXT NOT NULL);
        CREATE TABLE reports(id TEXT PRIMARY KEY, record TEXT NOT NULL);
        CREATE TABLE cache_index(key TEXT PRIMARY KEY, saved INTEGER NOT NULL, file TEXT NOT NULL);
        PRAGMA user_version=1; COMMIT`);
    }else if(version!==1)throw Error('不支持的 SQLite 数据库版本');
    for(const query of ['SELECT record FROM preferences','SELECT id,record FROM reports','SELECT key,saved,file FROM cache_index'])db.prepare(query+' LIMIT 0').all();
    return db;
  }catch(error){db.close();throw error;}
}
export async function openStorage({directory,mode='auto',probe=detectSQLite}){
  if(!['auto','file'].includes(mode))throw Error('MARKET_LENS_STORAGE 仅支持 auto 或 file');
  mkdirSync(directory,{recursive:true,mode:0o700});
  const unlock=lockDirectory(directory),file=path.join(directory,'preferences.json'),sqliteFile=path.join(directory,'market-lens.sqlite');
  let db;
  try{
    const portable=optional(()=>decodePreferences(readFileSync(file,'utf8')));
    const binding=mode==='auto'?await probe():null;
    const hasDatabase=optional(()=>{accessSync(sqliteFile,constants.R_OK|constants.W_OK);return true;});
    if(hasDatabase){
      const header=Buffer.alloc(16),handle=openSync(sqliteFile,'r');
      try{if(readSync(handle,header,0,16,0)!==16||header.toString('latin1')!=='SQLite format 3\0')throw Error('已有 SQLite 文件头损坏或为空');}finally{closeSync(handle);}
    }
    if(binding){
      if(!hasDatabase)writeFileSync(sqliteFile,'',{mode:0o600,flag:'wx'});
      db=openDatabase(binding,sqliteFile,!hasDatabase);
    }else if(hasDatabase&&!portable)throw Error('已有数据库但缺少兼容偏好副本；请使用支持 SQLite 的 Node 检查或还原备份');
    const row=db?.prepare('SELECT record FROM preferences WHERE id=1').get();
    const saved=row?decodePreferences(row.record):null;
    if(saved&&portable&&saved.revision===portable.revision&&JSON.stringify(saved)!==JSON.stringify(portable))throw Error('SQLite 与文件偏好副本冲突，请先备份和检查');
    let record=!portable||saved?.revision>portable.revision?saved??emptyPreferences():portable;
    const put=db?.prepare('INSERT OR REPLACE INTO preferences VALUES(1,?)');
    if(!portable||record!==portable)atomicWrite(file,JSON.stringify(record));
    if(db&&(!saved||JSON.stringify(saved)!==JSON.stringify(record)))put.run(JSON.stringify(record));
    const putReport=db?.prepare('INSERT INTO reports VALUES(?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record WHERE record<>excluded.record');
    const putCache=db?.prepare('INSERT INTO cache_index VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET saved=excluded.saved,file=excluded.file');
    const findCache=db?.prepare('SELECT file FROM cache_index WHERE key=?');
    let fault;
    return {mode:db?'sqlite':'file',reason:db?'node:sqlite':mode==='file'?'手动文件模式':'当前 Node 无可用 node:sqlite',
      getPreferences(){if(fault)throw fault;return preferences(record);},
      update(input,origin){
        if(fault)throw fault;
        const next=structuredClone(record);changePreferences(next,input,origin);
        if(JSON.stringify(next)===JSON.stringify(record))return preferences(record);
        next.revision++;const text=JSON.stringify(next);
        db?.exec('BEGIN IMMEDIATE');
        try{put?.run(text);atomicWrite(file,text);db?.exec('COMMIT');record=next;}
        catch(error){try{db?.exec('ROLLBACK');}catch{}fault=Error('偏好写入失败；请检查磁盘和权限后重启服务',{cause:error});throw fault;}
        return preferences(record);
      },
      reportRows:()=>db?db.prepare('SELECT id,record FROM reports').all():[],
      putReport:(id,task)=>putReport?.run(id,JSON.stringify(task)),
      indexCache(key,saved,file){try{putCache?.run(key,saved,file);}catch(error){console.warn('SQLite 行情索引未更新，仍保留文件快照：',error.message);}},
      findCache(key){try{return findCache?.get(key)?.file;}catch(error){console.warn('SQLite 行情索引不可用，检查文件快照：',error.message);}},
      close(){try{db?.close();}finally{unlock();}}
    };
  }catch(error){try{db?.close();}finally{unlock();}throw error;}
}
