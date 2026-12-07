import {mkdir,open,unlink,lstat,readdir,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {realpath,writeFile} from 'node:fs/promises';
export async function withDailyArchiveLock(root,work){
 await mkdir(root,{recursive:true});const path=join(root,'.daily-archive.lock');let handle;
 try{handle=await open(path,'wx');}catch(error){
  if(error.code!=='EEXIST')throw error;
  // Only one contender may retire a lock whose local owner is demonstrably dead.
  let recovery;const recoveryPath=path+'.recovery';
  try{recovery=await open(recoveryPath,'wx');}catch(e){if(e.code==='EEXIST')return {ok:true,skipped:true,reason:'daily_archive_locked'};throw e;}
  try{
   let stale=false,missing=false;
   try{const owner=JSON.parse(await readFile(path,'utf8'));if(Number.isSafeInteger(owner.pid)&&owner.pid>0){try{process.kill(owner.pid,0);}catch(e){if(e.code==='ESRCH')stale=true;}}}catch(e){if(e.code==='ENOENT')missing=true;}
   if(stale)await unlink(path).catch(e=>{if(e.code!=='ENOENT')throw e;});
   if(stale||missing){try{handle=await open(path,'wx');}catch(e){if(e.code!=='EEXIST')throw e;}}
  }finally{await recovery.close();await unlink(recoveryPath);}
  if(!handle)return {ok:true,skipped:true,reason:'daily_archive_locked'};
 }
 try{await handle.writeFile(JSON.stringify({pid:process.pid,started_at:new Date().toISOString()}));return await work();}finally{await handle.close();await unlink(path);}
}
export function dailyRetentionStart(reference=new Date(),days=30){const date=new Date(reference);date.setUTCHours(0,0,0,0);date.setUTCDate(date.getUTCDate()-days);return date.toISOString().slice(0,10);}
export async function runDailyArchiveMaintenance(root,reference,work){
 return withDailyArchiveLock(root,async()=>{
  const stamp=join(root,'.daily-retention.json'),date=new Date(reference).toISOString().slice(0,10);
  try{if(JSON.parse(await readFile(stamp,'utf8')).date===date)return {ok:true,skipped:true,reason:'daily_retention_complete'};}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  const result=await work();if(result.published?.ok!==false)await writeFile(stamp,JSON.stringify({date}));return result;
 });
}
export async function cleanupLocalDailyArtifacts(root,{reference=new Date(),days=30}={}){
 const directory=resolve(root,'daily','global'),cutoff=dailyRetentionStart(reference,days),removed=[];
 try{if((await lstat(directory)).isSymbolicLink()||await realpath(directory)!==resolve(await realpath(root),'daily','global'))throw Error('Report archive must not escape its root through symlinks');}catch(error){if(error.code==='ENOENT')return {removed};throw error;}
 for(const entry of await readdir(directory,{withFileTypes:true})){
  if(!entry.isDirectory()||entry.isSymbolicLink()||!/^\d{4}-\d{2}-\d{2}$/.test(entry.name)||entry.name>=cutoff)continue;
  const folder=join(directory,entry.name);let manifest;
  try{const m=join(folder,'manifest.json');if((await lstat(m)).isSymbolicLink())continue;manifest=JSON.parse(await readFile(m,'utf8'));}catch{continue;}
  if(manifest.overall_status!=='COMPLETE')continue;
  const names=new Set(['report.pdf','report.html','report.json']);
  for(const image of [...(manifest.capture_results||[]),...(manifest.selected_images||[])]){const name=image.relative_path;if(typeof name==='string'&&/^images\/[a-zA-Z0-9_.-]+$/.test(name)&&!name.includes('..'))names.add(name);}
  names.add('manifest.json');
  for(const name of names){const path=join(folder,...name.split('/'));try{if(name.startsWith('images/')&&(await lstat(join(folder,'images'))).isSymbolicLink())continue;const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink())continue;await unlink(path);removed.push({date:entry.name,name,bytes:info.size});}catch(error){if(error.code!=='ENOENT')throw error;}}
 }
 return {cutoff,removed};
}
