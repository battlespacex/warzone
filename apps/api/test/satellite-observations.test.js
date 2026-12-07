import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { observationConfig, safeObservationUrl } from '../src/observation-providers.js';
import { createSatelliteObservationService, normalizeStacObservation, deduplicateObservations, observationQuery } from '../src/satellite-observation-service.js';
import { createSatelliteObservationsHandler } from '../src/routes.events.js';
import { navigableObservations } from '../../../dev/assets/js/warzone-observation-controls.js';

const png=Buffer.from([137,80,78,71,13,10,26,10,...new Array(30).fill(0)]);
const preview='https://planetarycomputer.microsoft.com/api/data/v1/item/preview.png?collection=sentinel-2-l2a&item=scene';
const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
const event={id:'11111111-1111-4111-8111-111111111111',lat:37.7,lon:-122.4,occurred_at:'2024-06-10T12:00:00Z'};
const collection={id:'sentinel-2-l2a',license:'proprietary',summaries:{gsd:[10,20,60]},providers:[{name:'ESA',roles:['producer']}]};
const item={id:'scene',collection:'sentinel-2-l2a',bbox:[-123,37,-122,38],properties:{'s2:product_uri':'S2B_product.SAFE',datetime:'2024-06-08T12:00:00Z',platform:'Sentinel-2B','eo:cloud_cover':null},assets:{preview:{type:'image/png',href:preview}}};
function config(ids=['planetary-computer']){const c=observationConfig({});c.providers=c.providers.filter(p=>ids.includes(p.id)).map(p=>({...p,collections:p.id==='planetary-computer'?['sentinel-2-l2a']:p.collections}));return c;}
function fakeFetch(extra={}){const calls=[];const fetchImpl=async(url,options)=>{calls.push(String(url));if(extra.handler){const r=await extra.handler(url,options);if(r)return r;}if(String(url).includes('/search'))return json({features:[item]});if(String(url).includes('/collections/'))return json(collection);return new Response(png,{headers:{'Content-Type':'image/png'}});};return {fetchImpl,calls};}

test('central registry exposes nine providers without enabling restricted services',()=>{
  const c=observationConfig({SATELLITE_OBSERVATION_SSEC_ENABLED:'true',SATELLITE_OBSERVATION_CONCURRENCY:'99'});
  assert.equal(c.providers.length,9);assert.equal(c.concurrency,4);for(const id of ['usgs','eumetsat','ssec'])assert.equal(c.providers.find(p=>p.id===id).enabled,false);
  assert.equal(observationConfig({SATELLITE_OBSERVATION_ASF_ENABLED:'false'}).providers.find(p=>p.id==='asf').enabled,false);
});
test('URL boundary excludes arbitrary proxies, raw assets, credentials and requester pays',()=>{
  assert.equal(safeObservationUrl(preview,'planetary-computer'),true);
  for(const u of ['http://127.0.0.1/a','https://planetarycomputer.microsoft.com.evil.test/api/data/v1/a','https://a:b@planetarycomputer.microsoft.com/api/data/v1/a','https://sentinel-cogs.s3.us-west-2.amazonaws.com/file.tif','s3://requester-pays/file','https://planetarycomputer.microsoft.com/api/data/v1/item/preview.png?X-Amz-Signature=secret'])assert.equal(safeObservationUrl(u,'planetary-computer'),false);
});
test('null metadata stays null; native and displayed resolution are separate',()=>{
  const o=normalizeStacObservation(item,config().providers[0],collection);assert.equal(o.cloudCover,null);assert.equal(o.nativeResolution,null);assert.deepEqual(o.nativeResolutions,[10,20,60]);assert.equal(o.previewResolution,null);assert.equal(o.producer,'ESA');assert.equal(o.publicationTime,null);
});
test('SAR never becomes zero-cloud optical imagery and composites have interval times',()=>{
  const radar=normalizeStacObservation({...item,collection:'sentinel-1-grd',properties:{...item.properties,'eo:cloud_cover':0,'sar:polarizations':['VV','VH']}},config().providers[0],collection);
  assert.equal(radar.cloudCover,null);assert.equal(radar.imageryType,'SAR radar');assert.deepEqual(radar.polarization,['VV','VH']);
  const composite=normalizeStacObservation({...item,properties:{...item.properties,start_datetime:'2024-06-01T00:00:00Z',end_datetime:'2024-06-16T00:00:00Z'}},config().providers[0],{...collection,'bdc:type':'cube'});assert.equal(composite.acquisitionTime,null);assert.ok(composite.acquisitionEnd);
});
test('dedupe preserves alternate sources without collapsing distinct products',()=>{
  const first=normalizeStacObservation(item,config().providers[0],collection);const other={...first,providerId:'earth-search',provider:'Element 84',imageUrl:'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/tile/preview.jpg'};
  const unique=deduplicateObservations([first,other,{...first,id:'different',uniqueKey:'different'}]);assert.equal(unique.length,2);assert.equal(unique[0].alternativeSources.length,1);assert.equal(first.alternativeSources.length,0);
  assert.equal(navigableObservations([...unique,...unique]).length,2);assert.equal(navigableObservations(unique,new Set([first.imageUrl])).length,0);
});
test('queries require real bounded coordinates/time and do not substitute a location',()=>{
  assert.throws(()=>observationQuery({...event,lat:null}),/location/);assert.throws(()=>observationQuery({...event,occurred_at:'bad'}),/time/);
  const q=observationQuery(event);assert.deepEqual(q.point,[-122.4,37.7]);assert.match(q.datetime,/2024-05-11.*\/2024-06-17/);
});
test('search verifies image bytes, shares in-flight work and reuses bounded cache',async()=>{
  const f=fakeFetch(),s=createSatelliteObservationService({...f,config:config()});const [a,b]=await Promise.all([s.search(event),s.search(event)]);assert.deepEqual(a,b);assert.equal(a.providers[0].status,'operational');assert.equal(a.observations.length,1);assert.equal(f.calls.length,3);await s.search(event);assert.equal(f.calls.length,3);
});
test('HTML pretending to be a PNG is not marked operational',async()=>{
  const f=fakeFetch({handler:u=>String(u).includes('/preview.png')?new Response('<html>login</html>',{headers:{'Content-Type':'image/png'}}):null});const p=await createSatelliteObservationService({...f,config:config()}).search(event);assert.equal(p.observations.length,0);assert.equal(p.providers[0].status,'preview_unavailable');
});
test('untrusted redirects are stopped without following login or internal URLs',async()=>{
  const f=fakeFetch({handler:u=>String(u).includes('/preview.png')?new Response(null,{status:302,headers:{location:'http://127.0.0.1/private'}}):null});const p=await createSatelliteObservationService({...f,config:config()}).search(event);assert.equal(p.providers[0].status,'authentication_required');assert.equal(f.calls.some(u=>u.includes('127.0.0.1')),false);
});
test('provider failures stay isolated; no automatic retry or raw product fetch',async()=>{
  const f=fakeFetch({handler:u=>String(u).includes('api.daac')?new Response(null,{status:429}):null});const p=await createSatelliteObservationService({...f,config:config(['asf','planetary-computer'])}).search(event);assert.equal(p.providers.find(p=>p.id==='asf').status,'rate_limited');assert.equal(p.providers.find(p=>p.id==='planetary-computer').status,'operational');assert.equal(f.calls.filter(u=>u.includes('api.daac')).length,1);
});
test('network concurrency is bounded across simultaneous event searches',async()=>{
  let active=0,peak=0;const f=fakeFetch({handler:async()=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,3));active--;}});const cfg=config();cfg.concurrency=2;const s=createSatelliteObservationService({...f,config:cfg});await Promise.all([1,2,3,4].map(n=>s.search({...event,id:String(n)})));assert.ok(peak<=2);
});
test('aborting one consumer does not cancel another; aborting all cancels upstream',async()=>{
  let aborts=0;const f=fakeFetch({handler:(url,{signal})=>String(url).includes('/search')?new Promise((resolve,reject)=>{const abort=()=>{clearTimeout(timer);aborts++;reject(signal.reason);};const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve(json({features:[item]}));},20);signal.addEventListener('abort',abort,{once:true});}):null});const s=createSatelliteObservationService({...f,config:config()});const c=new AbortController();const a=s.search(event,{signal:c.signal});const b=s.search(event);c.abort();await assert.rejects(a);assert.equal((await b).observations.length,1);assert.equal(aborts,0);
  const d=new AbortController();const last=s.search({...event,id:'another'},{signal:d.signal});await new Promise(r=>setTimeout(r,2));d.abort();await assert.rejects(last);await new Promise(r=>setTimeout(r,2));assert.equal(aborts,1);
});
test('GIBS uses documented capability dates and does not invent acquisition times',async()=>{
  const cfg=config(['gibs']);cfg.providers[0].collections=['MODIS_Terra_CorrectedReflectance_TrueColor'];const f=fakeFetch({handler:u=>String(u).includes('GetCapabilities')?new Response('<Layer><Name>MODIS_Terra_CorrectedReflectance_TrueColor</Name><Dimension name="time" units="ISO8601"/><Extent name="time">2024-01-01/2024-12-31/P1D</Extent></Layer>'):null});const result=await createSatelliteObservationService({...f,config:cfg}).search(event);assert.equal(result.observations.length,1);assert.equal(result.observations[0].acquisitionTime,null);assert.equal(result.observations[0].acquisitionDate,'2024-06-10');assert.equal(result.observations[0].imageryType,'Meteorological');
});
test('event observation route preserves the event lookup boundary and combines existing Copernicus',async()=>{
  const source='https://catalogue.dataspace.copernicus.eu/odata/v1/Assets(2fb65e32-21ba-423b-ab39-959fe37e4c81)/$value';let calls=0;const supabase={from:()=>({select(){return this;},eq(){return this;},maybeSingle:async()=>({data:event})})};const service={search:async()=>{calls++;return {providers:[{id:'copernicus'}],observations:[]};}};
  const handler=createSatelliteObservationsHandler({getSupabaseClient:()=>supabase,service,attachSatellite:async(_,rows)=>[{...rows[0],satellite_context:{id:'cop',status:'available',provider:'Copernicus',imageUrl:source,productId:'S2scene'}}]});
  function response(){const r=new EventEmitter();r.status=n=>(r.code=n,r);r.set=()=>r;r.json=p=>(r.payload=p,r);return r;}
  let res=response();await handler({params:{id:event.id}},res);assert.equal(res.payload.observations.length,1);assert.equal(res.payload.providers[0].status,'operational');
  res=response();await handler({params:{id:'bad'}},res);assert.equal(res.code,400);assert.equal(calls,1);
});
