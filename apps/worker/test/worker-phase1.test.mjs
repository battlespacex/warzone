import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {variant} from '../../../scripts/benchmark-worker-phase1.mjs';
import {pollingDelay,ExpiringCache} from '../src/runtime-bounds.js';
import {maintainAisCache,indexAisCache} from '../src/tracking/naval/providers/ais-expiry.js';
import {createAircraftLivePoller, readAircraftLivePollConfig} from '../src/aircraft-live-poller.js';
import {createNavalLivePoller, readNavalLivePollConfig} from '../src/naval-live-poller.js';
const {parse}=createRequire(import.meta.url)('@babel/parser');
const old=await variant('before'),current=await variant('after');
const report=(i)=>({title:`Drone strike site${i}`,summary:'Strike reported in Riyadh, Saudi Arabia.',url:`https://example.org/${i}`,published_at:'2026-12-05T00:00:00Z',source_id:'fixture'});
const plain=value=>JSON.parse(JSON.stringify(value));
function withoutGeography(value) {
 const result=plain(value);
 for(const key of ['lat','lon','country','region'])delete result[key];
 if(result.raw) {
  delete result.raw._event_location;
  delete result.raw._geography_provenance;
 }
 return result;
}
test('deduplication preserves exact output and group ordering for corrected URLs, aliases, empty fields and corroborating reports',()=>{
 const rows=Array.from({length:100},(_,i)=>report(i));rows.push({...rows[3],url:rows[3].url+'?utm_source=test'}, {...rows[8],url:'https://example.org/corroboration',source_id:'second'}, {title:'',url:''});
 assert.deepEqual(plain(current.dedupe(rows).rows),plain(old.dedupe(rows).rows));
 const disjoint=Array.from({length:100},(_,i)=>({...report(i),title:`unique${i}`,summary:''}));
 assert.equal(old.dedupe(disjoint).count,4950);assert.equal(current.dedupe(disjoint).count,0);
});
test('precompiled matchers preserve normalization outputs across repeated calls and source changes',()=>{
 for(let repeat=0;repeat<3;repeat++)for(const title of ['Drone intercepted over Riyadh, Saudi Arabia','Strike in Kharkiv, Ukraine','Officials in Iran discuss a strike in Kuwait','No reliable geographic information']){
  const row={...report(1),title,is_conflict_relevant:true,raw:{},fetched_at:'2026-12-05T00:00:00Z'};
  const normalized=current.normalizer.normalizeConflictFeedItemForStorage(row);
  assert.deepEqual(withoutGeography(normalized),withoutGeography(old.normalizer.normalizeConflictFeedItemForStorage(row)));
  if(title.includes('Kharkiv'))assert.equal(normalized.lat,null,'Conflicting headline and summary locations are withheld');
 }
});
test('writer normalizes each report once while preserving stored payloads',async()=>{
 const titles=['Drone strike in Riyadh, Saudi Arabia','Strike reported in Kharkiv, Ukraine','Officials in Iran discuss events in Kuwait','No reliable location'];
 const rows=Array.from({length:20},(_,i)=>({...report(i),title:titles[i%titles.length],published_at:i%3?report(i).published_at:null,fetched_at:'2026-12-05T00:00:00Z',is_conflict_relevant:true,raw:i%2?{_original_occurred_at:'2026-12-04T23:00:00Z'}:{}}));
 const a=await old.writer(rows),b=await current.writer(rows);
 assert.equal(a.result.ok,true);assert.equal(b.result.ok,true);assert.equal(a.normalizationCount,40);assert.equal(b.normalizationCount,20);
 assert.deepEqual(b.stored.map(withoutGeography),a.stored.map(withoutGeography));
});
test('indexed AIS cache matches legacy TTL and capacity results across mixed position/static messages',()=>{
 const a=new Map(),b=new Map(),base=Date.parse('2026-12-05T00:00:00Z');
 for(let i=0;i<300;i++){
  const now=base+i,mmsi=366000001+((i*17)%30),type=i%3?'PositionReport':'ShipStaticData';
  const message={MessageType:type,MetaData:{MMSI:mmsi,time_utc:new Date(now).toISOString()},Message:{[type]:{UserID:mmsi,Latitude:24,Longitude:65,Sog:12,Cog:90,Name:'Synthetic fixture'}}};
  old.ais.processAisStreamMessage(message,{now,cache:a,cacheTtlMs:20,cacheMaxEntries:16});old.ais.pruneAisStreamCache(a,now,20,16);
  current.ais.processAisStreamMessage(message,{now,cache:b,cacheTtlMs:20,cacheMaxEntries:16});
  assert.deepEqual([...b],[...a]);
 }
});
test('AIS expiry is exact at the TTL boundary and repeated updates cannot expire a fresh record',()=>{
 const cache=new Map([['a',{updatedAt:10}],['b',{updatedAt:20}]]);maintainAisCache(cache,30,20,2);assert.equal(cache.has('a'),false);assert.ok(cache.has('b'));
 const fresh={updatedAt:35};cache.set('b',fresh);maintainAisCache(cache,35,20,2,['b',fresh]);maintainAisCache(cache,40,20,2);assert.equal(cache.get('b'),fresh);
 maintainAisCache(cache,55,20,2);assert.equal(cache.size,0);
});
test('AIS admission enforces capacity immediately, preserves stable timestamp ties and bounds stale heap nodes',()=>{
 const cache=new Map([['a',{updatedAt:1}],['b',{updatedAt:1}]]);indexAisCache(cache);
 const c={updatedAt:2};cache.set('c',c);maintainAisCache(cache,2,100,2,['c',c]);assert.deepEqual([...cache.keys()],['b','c']);
 for(let i=0;i<1000;i++){const state={updatedAt:3+i};cache.set('c',state);maintainAisCache(cache,3+i,10000,2,['c',state]);}
 assert.ok(indexAisCache(cache).length<=64);cache.clear();maintainAisCache(cache,2000,10,2);assert.equal(indexAisCache(cache).orders.size,0);
});
test('Naval snapshot reuse invalidates on content, provider expiry, ordering and configuration without changing merge results',()=>{
 const merge=current.merge.createNavalSnapshotMerger(),rows=[{source:'fixture',mmsi:'366000001',latitude:24,longitude:65,observed_at:'2026-12-05T00:00:00Z'}];
 const first=merge(rows);assert.equal(merge(rows),first);assert.deepEqual(merge(structuredClone(rows)),first);assert.deepEqual(first,old.merge.mergeNavalObservations(rows));
 rows[0].longitude=66;const updated=merge(rows);assert.notEqual(updated,first);assert.deepEqual(updated,old.merge.mergeNavalObservations(rows));
 assert.notEqual(merge(rows,{maxSpeedKts:60}),updated);assert.deepEqual(merge([]),[]);
 const withUndefined=merge([{...rows[0],metadata:{optional:undefined}}]);
 const without=merge([{...rows[0],metadata:{}}]);assert.notEqual(without,withUndefined);
 assert.notEqual(merge([{...rows[0],metadata:{optional:NaN}}]),merge([{...rows[0],metadata:{optional:null}}]));
 const unsupported=[{...rows[0],metadata:{callback:()=>{}}}];assert.notEqual(merge(unsupported),merge(unsupported));
});
test('timer validation preserves valid cadence and rejects all dangerous Node delays',()=>{
 for(const value of [undefined,null,'',0,-1,'no','20oops',NaN,Infinity,2147483648])assert.equal(pollingDelay(value,1500),1500,String(value));
 for(const value of [1,1500,'5000',2147483647])assert.equal(pollingDelay(value,1500),Number(value));
});
test('naval snapshots invalidate on source removal and order changes and skip oversized signatures', () => {
 const merge = current.merge.createNavalSnapshotMerger();
 const first = {source:'a', mmsi:'366000001', latitude:24, longitude:65, observed_at:'2026-12-05T00:00:00Z'};
 const second = {...first, source:'b', priority:2};
 const both = [first, second];
 const original = merge(both);
 assert.equal(original[0].source_count, 2);
 assert.notEqual(merge([second, first]), original);
 assert.deepEqual(merge([first]), old.merge.mergeNavalObservations([first]));
 assert.equal(merge([first])[0].source_count, 1);

 const oversized = [{...first, metadata:{description:'x'.repeat(16 * 1024 * 1024)}}];
 const firstOversized = merge(oversized);
 const repeatedOversized = merge(oversized);
 assert.notEqual(firstOversized, repeatedOversized);
 assert.deepEqual(firstOversized, repeatedOversized);
});
test('invalid intervals fall back at both live poller entry points', () => {
 const scheduled = [];
 const timers = {
  runCycle:async () => {},
  logger:{log() {}},
  setIntervalFn:(_fn, delay) => { scheduled.push(delay); return 1; },
  clearIntervalFn() {},
  setTimeoutFn:() => 1,
  clearTimeoutFn() {},
 };
 for (const value of [0, -5, 'bad', '12oops', 2147483648]) {
  assert.equal(readAircraftLivePollConfig({AIRCRAFT_LIVE_POLL_INTERVAL_MS:value}).intervalMs, 5000);
  assert.equal(readNavalLivePollConfig({NAVAL_PROVIDER_TICK_MS:value}).tickMs, 5000);
  createAircraftLivePoller({...timers, intervalMs:value}).start();
  createNavalLivePoller({...timers, tickMs:value}).start();
 }
 assert.deepEqual(scheduled, Array(10).fill(5000));
});
test('bounded caches expire entries, preserve cached null values, cap capacity and clear expiry metadata',()=>{
 let clock=0;const cache=new ExpiringCache({capacity:2,ttlMs:10,now:()=>clock});cache.set('a',null);cache.set('b',2);assert.equal(cache.has('a'),true);cache.set('c',3);assert.equal(cache.has('a'),false);
 clock=10;assert.equal(cache.has('b'),false);assert.equal(cache.get('c'),undefined);cache.clear();assert.equal(cache.expiry.size,0);
});
test('OREF overlap guard releases on both success and failure without changing its timer',async()=>{
 const source=fs.readFileSync(new URL('../src/warzone-siren-poller.js',import.meta.url),'utf8'),ast=parse(source,{sourceType:'module'}),fn=ast.program.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name==='pollOref');let done,calls=0;
 const context=vm.createContext({axios:{get:()=>{calls++;return new Promise(resolve=>done=resolve);}},OREF_URL:'https://example.org',OREF_HEADERS:{},process:{env:{}},console,processOrefAlert:async()=>{}});
 vm.runInContext('let orefRunning=false;'+source.slice(fn.start,fn.end),context);const pending=context.pollOref();await context.pollOref();assert.equal(calls,1);done({data:null});await pending;const again=context.pollOref();assert.equal(calls,2);done({data:null});await again;
 context.console={warn:()=>{}};context.axios.get=async()=>{calls++;throw new Error('synthetic failure');};
 await context.pollOref();await context.pollOref();assert.equal(calls,4);
});
test('OREF does not start another fetch while the previous response is still being processed', async () => {
 const source = fs.readFileSync(new URL('../src/warzone-siren-poller.js', import.meta.url), 'utf8');
 const fn = parse(source, {sourceType:'module'}).program.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'pollOref');
 let calls = 0;
 let finishProcessing;
 const processing = new Promise(resolve => { finishProcessing = resolve; });
 const context = vm.createContext({
  axios:{get:async () => { calls++; return {data:{id:'fixture'}}; }},
  OREF_URL:'https://example.org',
  OREF_HEADERS:{},
  process:{env:{}},
  processOrefAlert:() => processing,
 });
 vm.runInContext('let orefRunning=false;'+source.slice(fn.start, fn.end), context);
 const pending = context.pollOref();
 await Promise.resolve();
 await context.pollOref();
 assert.equal(calls, 1);
 finishProcessing();
 await pending;
 await context.pollOref();
 assert.equal(calls, 2);
});
test('OREF startup is idempotent and can restart after an explicit stop',()=>{
 const source=fs.readFileSync(new URL('../src/warzone-siren-poller.js',import.meta.url),'utf8'),ast=parse(source,{sourceType:'module'});
 let polls=0,timers=0,clears=0;const context=vm.createContext({console:{log:()=>{}},OREF_ENABLED:true,OREF_POLL_MS:1500,pollOref:()=>polls++,setInterval:(_fn,delay)=>{assert.equal(delay,1500);timers++;return {};},clearInterval:()=>clears++});
 vm.runInContext('let _orefPollTimer=null;'+ast.program.body.filter(n=>n.type==='FunctionDeclaration'&&['startOrefPoller','stopOrefPoller'].includes(n.id.name)).map(n=>source.slice(n.start,n.end)).join('\n'),context);
 context.startOrefPoller();context.startOrefPoller();assert.equal(timers,1);assert.equal(polls,1);context.stopOrefPoller();context.startOrefPoller();assert.equal(timers,2);assert.equal(polls,2);assert.equal(clears,1);
});
test('English alert cache retains its ten-minute expiry without per-entry timers',async()=>{
 const source=fs.readFileSync(new URL('../src/warzone-siren-poller.js',import.meta.url),'utf8'),ast=parse(source,{sourceType:'module'});
 let now=0,calls=0;const Cache=class extends ExpiringCache{constructor(options){super({...options,now:()=>now});}};
 const context=vm.createContext({ExpiringCache:Cache,cleanStructuredPlace:value=>value,axios:{get:async()=>{calls++;return {data:[{id:'other',data:'Unrelated city'},{id:'fixture',data:'Synthetic city'}]};}},OREF_HISTORY:'https://example.org',OREF_HEADERS:{},process:{env:{}}});
 const nodes=ast.program.body.filter(n=>(n.type==='VariableDeclaration'&&n.declarations.some(d=>d.id.name==='_englishCityCache'))||(n.type==='FunctionDeclaration'&&n.id.name==='fetchEnglishCityNames'));
 vm.runInContext(nodes.map(n=>source.slice(n.start,n.end)).join('\n'),context);
 assert.deepEqual(plain(await context.fetchEnglishCityNames('fixture')),['Synthetic city']);await context.fetchEnglishCityNames('fixture');assert.equal(calls,1);now=600000;await context.fetchEnglishCityNames('fixture');assert.equal(calls,2);
});
test('worker dependency manifests no longer reference the containing frontend package',()=>{
 for(const name of ['package.json','package-lock.json']){const value=fs.readFileSync(new URL('../'+name,import.meta.url),'utf8');assert.doesNotMatch(value,/"warzone-frontend"/);}
});
