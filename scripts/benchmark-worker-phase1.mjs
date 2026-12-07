// Local synthetic inputs only. Never imports the worker entry point or a DB client.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import inspector from 'node:inspector';
import {aggregateEventQuality} from '../apps/worker/src/event-quality.js';
import {resolveSourceProfile} from '../apps/shared/source-quality-policy.js';
import {earliestConflictDate} from '../apps/shared/conflict-retention.js';
import {CONFLICT_RETENTION_MS} from '../apps/shared/conflict-retention.js';
import {mergeEventQuality} from '../apps/worker/src/event-quality.js';
import {compactConflictPayload,sameConflictPayload} from '../apps/worker/src/conflict-storage-change.js';
const {parse}=createRequire(import.meta.url)('@babel/parser');
const root=path.resolve(import.meta.dirname,'..');
const before=JSON.parse(fs.readFileSync(path.join(root,'apps/worker/test/fixtures/worker-phase1-before.json')));
export async function variant(label) {
    const source=p=>label==='before'?before[p]:fs.readFileSync(path.join(root,p),'utf8');
    async function module(p){const require=createRequire(path.join(root,p));let s=source(p);
        s=s.replace(/(from\s+)(["'])([^"']+)\2/g,(_all,prefix,quote,spec)=>{
            const resolved=require.resolve(spec);return prefix+quote+(resolved.startsWith('node:')||!path.isAbsolute(resolved)?spec:pathToFileURL(resolved).href)+quote;
        });return import('data:text/javascript;base64,'+Buffer.from(s).toString('base64'));
    }
    const ais=await module('apps/worker/src/tracking/naval/providers/aisstream.js'),merge=await module('apps/worker/src/tracking/merge.js'),normalizer=await module('apps/worker/src/intelligence-normalizer.js');
    const s=source('apps/worker/src/conflict-feed-runner.js'),ast=parse(s,{sourceType:'module'});
    const end=ast.program.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name==='dedupeConflictItems').end;
    const context=vm.createContext({resolveEventLocation:normalizer.resolveEventLocation,aggregateEventQuality,resolveSourceProfile,earliestConflictDate,URL});
    for(const n of ast.program.body.filter(n=>n.end<=end&&['FunctionDeclaration','VariableDeclaration'].includes(n.type)))vm.runInContext(s.slice(n.start,n.end),context);
    vm.runInContext('let count=0;const compareOriginal=areNearDuplicateItems;areNearDuplicateItems=(a,b)=>{count++;return compareOriginal(a,b)};',context);
    const writerSource=source('apps/worker/src/conflict-supabase-writer.js'),writerAst=parse(writerSource,{sourceType:'module'});
    let normalizationCount=0;
    const writerContext=vm.createContext({supabase:null,console,Date,earliestConflictDate,CONFLICT_RETENTION_MS,mergeEventQuality,compactConflictPayload,sameConflictPayload,safeDate:normalizer.safeDate,
        normalizeConflictFeedItemForStorage:item=>{normalizationCount++;return normalizer.normalizeConflictFeedItemForStorage(item);}});
    for(const n of writerAst.program.body.filter(n=>n.type==='FunctionDeclaration'))vm.runInContext(writerSource.slice(n.start,n.end),writerContext);
    return {ais,merge,normalizer,async writer(rows){normalizationCount=0;const stored=[];
        const db={from:()=>({select:()=>({in:async()=>({data:[]})}),upsert:items=>({select:async()=>{stored.push(...items);return {data:items};}})})};
        const result=await writerContext.upsertConflictFeedItems(rows,{db});return {result,stored,normalizationCount};
    },dedupe(rows){context.input=rows;return vm.runInContext('count=0;(()=>{const rows=dedupeConflictItems(input);return {rows,count};})()',context,{timeout:10000});}};
}
async function measure(name,fn,iterations){
    global.gc?.();const memory=process.memoryUsage(),session=new inspector.Session();session.connect();
    const post=(method,params={})=>new Promise((r,j)=>session.post(method,params,(e,v)=>e?j(e):r(v)));
    await post('HeapProfiler.startSampling',{samplingInterval:16384,includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true});
    const cpu=process.cpuUsage(),start=performance.now();let value;
    for(let i=0;i<iterations;i++)value=fn();
    const elapsedMs=performance.now()-start,used=process.cpuUsage(cpu),peak=process.memoryUsage();
    const {profile}=await post('HeapProfiler.stopSampling');session.disconnect();
    const allocated=n=>n.selfSize+n.children.reduce((sum,c)=>sum+allocated(c),0);
    global.gc?.();const retained=process.memoryUsage();
    return {name,iterations,elapsedMs,cpuMs:(used.user+used.system)/1000,heapUsedDeltaBytes:peak.heapUsed-memory.heapUsed,rssDeltaBytes:peak.rss-memory.rss,externalDeltaBytes:peak.external-memory.external,arrayBuffersDeltaBytes:peak.arrayBuffers-memory.arrayBuffers,retainedHeapDeltaBytes:retained.heapUsed-memory.heapUsed,retainedExternalDeltaBytes:retained.external-memory.external,sampledAllocationBytes:allocated(profile.head),count:value?.count};
}
export async function benchmark(){
 const now=Date.parse('2026-12-05T00:00:00Z'),output={environment:'LOCAL_SYNTHETIC_NOT_PRODUCTION',node:process.version,platform:process.platform,architecture:process.arch,results:{}};
 for(const label of ['before','after']){
  const v=await variant(label),rows=[];
  class CountedMap extends Map{visits=0;*[Symbol.iterator](){for(const entry of super[Symbol.iterator]()){this.visits++;yield entry;}}}
  const initial=()=>Array.from({length:50000},(_,i)=>[String(366000001+i),{updatedAt:now}]);
  const cache=new Map(initial());
  const message={MessageType:'PositionReport',MetaData:{MMSI:366000001,time_utc:new Date(now).toISOString()},Message:{PositionReport:{UserID:366000001,Latitude:24,Longitude:65,Sog:12,Cog:90}}};
  v.ais.processAisStreamMessage(message,{now,cache});cache.visits=0;
  const ais=await measure('AIS 50k cache',()=>v.ais.processAisStreamMessage(message,{now,cache}),500);
  const counted=new CountedMap(initial());v.ais.processAisStreamMessage(message,{now,cache:counted});counted.visits=0;
  for(let i=0;i<500;i++)v.ais.processAisStreamMessage(message,{now,cache:counted});ais.cacheEntryVisits=counted.visits;rows.push(ais);
  const observations=Array.from({length:10000},(_,i)=>({source:'fixture',mmsi:String(366000001+i),latitude:24,longitude:65,observed_at:new Date(now).toISOString(),priority:1}));
  const merge=label==='after'?v.merge.createNavalSnapshotMerger():v.merge.mergeNavalObservations;merge(observations);
  rows.push(await measure('unchanged naval snapshot 10k',()=>merge(observations),10));
  const reports=Array.from({length:400},(_,i)=>({source_id:'fixture',title:'Synthetic incident site'+i,summary:'Synthetic report site'+i,url:'https://example.org/'+i,published_at:new Date(now).toISOString()}));
  rows.push(await measure('dedupe 400',()=>v.dedupe(reports),1));
  const report={...reports[0],title:'Drone intercepted over Riyadh, Saudi Arabia',is_conflict_relevant:true};v.normalizer.normalizeConflictFeedItemForStorage(report);
  rows.push(await measure('normalize short report',()=>v.normalizer.normalizeConflictFeedItemForStorage(report),1000));
  const written=await v.writer(reports);rows.push({name:'writer normalization',normalizationExecutions:written.normalizationCount,input:reports.length,output:written.stored.length});
  rows.push(await measure('AIS cold index 50k',()=>v.ais.processAisStreamMessage(message,{now,cache:new Map(initial())}),1));
  output.results[label]=rows;
 }
 output.improvements=output.results.before.map((b,i)=>{const a=output.results.after[i];return {name:b.name,...Object.fromEntries(['elapsedMs','cpuMs','sampledAllocationBytes'].map(k=>[k+'ReductionPercent',b[k] && a[k] > 0 ? (b[k]-a[k])/b[k]*100 : null]))};});
 return output;
}
if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 const json=JSON.stringify(await benchmark(),null,2)+'\n';
 if(process.argv[2]) fs.writeFileSync(process.argv[2],json); else process.stdout.write(json);
}
