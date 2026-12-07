// Explicit, read-only public service check. No database, S3 or provider credentials.
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createSatelliteObservationService } from '../apps/api/src/satellite-observation-service.js';
import { safeObservationUrl } from '../apps/api/src/observation-providers.js';

const output=resolve('.generated/satellite-observation-validation');
await mkdir(output,{recursive:true});
const service=createSatelliteObservationService();
const examples=[
  {id:'public-california-coast',lat:37.7,lon:-122.4,occurred_at:'2026-11-01T12:00:00Z'},
  {id:'public-brazil-urban-agricultural-region',lat:-23.55,lon:-46.63,occurred_at:'2026-10-15T12:00:00Z'},
];
const results=[],samples=new Set();
for(const example of examples){
  const started=performance.now();const payload=await service.search(example);
  const cachedStarted=performance.now();const cached=await service.search(example);
  const result={example:example.id,elapsedMs:Math.round(performance.now()-started),cachedMs:Number((performance.now()-cachedStarted).toFixed(2)),cacheReused:cached===payload,
    providers:payload.providers,uniqueImages:payload.observations.length,observations:payload.observations.map(({imageUrl,...metadata})=>metadata),samples:[]};
  const sources=payload.observations.flatMap(o=>[o,...(o.alternativeSources||[])]);
  for(const observation of sources){
    if(samples.has(observation.providerId))continue;
    let url=observation.imageUrl;
    for(let hop=0;hop<4;hop++){
      if(!safeObservationUrl(url,observation.providerId))throw Error('Unsafe sample URL');
      const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(20000)});
      if([301,302,303,307,308].includes(response.status)){url=new URL(response.headers.get('location'),url).href;await response.body?.cancel();continue;}
      if(!response.ok||!/^image\/(png|jpeg)/.test(response.headers.get('content-type')||'')){await response.body?.cancel();break;}
      const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>4*1024*1024)throw Error('Sample exceeds preview limit');
      const name=`${observation.providerId}.${bytes[0]===137?'png':'jpg'}`;await writeFile(join(output,name),bytes);result.samples.push({provider:observation.providerId,file:name,bytes:bytes.length});samples.add(observation.providerId);break;
    }
  }
  results.push(result);
}
const report={checkedAt:new Date().toISOString(),mode:'public catalogue and preview requests only',results};
await writeFile(join(output,'results.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({output,examples:results.map(r=>({example:r.example,elapsedMs:r.elapsedMs,cachedMs:r.cachedMs,uniqueImages:r.uniqueImages,providers:r.providers.map(p=>({id:p.id,status:p.status}))})),downloadedSampleProviders:[...samples]},null,2));
