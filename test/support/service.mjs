import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

export async function startService(directory,{mode='auto',legacy='',port=0}={}){
  const child=spawn(process.execPath,[fileURLToPath(new URL('../../server.mjs',import.meta.url))],{
    env:{HOME:directory,PATH:path.join(directory,'no-executables'),MARKET_LENS_DATA_DIR:directory,MARKET_LENS_LEGACY_DIR:legacy,MARKET_LENS_STORAGE:mode,MARKET_LENS_PORT:String(port)},stdio:['ignore','pipe','pipe']});
  const closed=once(child,'close');let log='';
  const origin=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{child.kill();reject(Error('本地测试服务启动超时：'+log));},10000);
    child.stderr.on('data',chunk=>{log=(log+chunk).slice(-3000);});
    child.stdout.on('data',chunk=>{log=(log+chunk).slice(-3000);const match=/http:\/\/localhost:(\d+)/.exec(log);if(match){clearTimeout(timer);resolve('http://127.0.0.1:'+match[1]);}});
    closed.then(()=>{clearTimeout(timer);reject(Error(log||'本地测试服务退出'));},reject);
  });
  return {origin,stop:async(signal='SIGTERM')=>{if(child.exitCode===null)child.kill(signal);await closed;}};
}
