import { observationConfig, safeObservationUrl } from './observation-providers.js';

export const OBSERVATION_NOTICE='Satellite imagery is obtained from publicly available Earth observation sources. Acquisition times, geographical coverage, spatial resolution and processing levels vary by provider. Imagery may be historical, delayed, incomplete or displayed at reduced resolution. The presence of imagery does not independently confirm the associated reported event.';
const numeric=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
const date=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const text=v=>typeof v==='string'?v.slice(0,600):null;
export function normalizeStacObservation(item,provider,collection){
  const p=item.properties||{},radar=/sentinel-1/.test(item.collection||''),assets=Object.values(item.assets||{});
  const asset=assets.find(a=>/^image\/(png|jpeg)/.test(a.type||'')&&safeObservationUrl(a.href,provider.id)&&!a['storage:requester_pays']);
  if(!asset||!item.id)return null;
  const start=date(p.start_datetime),end=date(p.end_datetime),isComposite=collection['bdc:type']==='cube'||(start&&end&&Date.parse(end)-Date.parse(start)>86400000);
  const acquisitionTime=isComposite?null:date(p.datetime);
  const uri=text(p['s2:product_uri'])?.replace(/[.]SAFE$/i,'');
  // Cross-provider dedupe only with an authoritative full product identifier.
  const productId=uri||text(item.id),mission=text(p.platform)||text(collection.summaries?.platform?.[0]);
  const key=uri?`sentinel:${uri}`:`${provider.id}:${item.collection}:${productId}`;
  const rgb=asset.bands?[asset.bands.red,asset.bands.green,asset.bands.blue]:collection['bdc:bands_quicklook'];
  const colours=rgb?.map(name=>collection['eo:bands']?.find(b=>b.name===name)?.common_name);
  const compositeType=colours?.some(name=>/nir|near.*infrared/i.test(name||''))?'False-colour composite':colours?.join(',')==='red,green,blue'?'Natural-colour composite':'Provider composite (colour mapping not available)';
  const imageryType=radar?'SAR radar':provider.id==='inpe'?compositeType:item.collection==='naip'?'Aerial':'Optical';
  const bandRes=collection.summaries?.gsd;
  return {id:key,uniqueKey:key,status:'available',providerId:provider.id,provider:provider.name,collection:item.collection,productId,
    mission,producer:text(collection.providers?.find(p=>p.roles?.includes('producer'))?.name),acquisitionTime,acquisitionStart:start,acquisitionEnd:end,
    publicationTime:date(p.published),observationType:radar?'sar_radar':'optical',imageryType,
    cloudCover:radar?null:numeric(p['eo:cloud_cover']),polarization:radar?(p['sar:polarizations']||null):null,
    nativeResolution:numeric(p.gsd)??(bandRes?.length===1?numeric(bandRes[0]):null),nativeResolutions:Array.isArray(bandRes)?bandRes.filter(n=>numeric(n)!==null):[],
    approximateResolution:'Provider browse / reduced-resolution preview',previewResolution:null,processingLevel:text(p['processing:level'])||text(p['s2:product_type']),
    coverage:Array.isArray(item.bbox)?item.bbox:null,imageUrl:asset.href,previewAvailable:true,authentication:'Public preview',
    attribution:provider.attribution,license:text(collection.license)||provider.license,licenseUrl:collection.links?.find(l=>l.rel==='license'&&/^https:\/\//.test(l.href))?.href||null,
    originalProductReference:(item.links||[]).find(l=>l.rel==='self'&&safeObservationUrl(l.href,provider.id,{catalogue:true}))?.href||null,
    disclaimer:OBSERVATION_NOTICE,radarDisclaimer:radar?'Radar-derived browse imagery; not natural visible colour.':null,alternativeSources:[]};
}
export function deduplicateObservations(observations){
  const unique=new Map();
  for(const item of observations){if(!item?.imageUrl)continue;const key=item.uniqueKey||`${item.providerId}:${item.productId||item.id}`;const current=unique.get(key);
    if(!current)unique.set(key,{...item,alternativeSources:[...(item.alternativeSources||[])]});
    else if(current.providerId!==item.providerId&&!current.alternativeSources.some(s=>s.providerId===item.providerId))current.alternativeSources.push({providerId:item.providerId,provider:item.provider,collection:item.collection,imageUrl:item.imageUrl,productId:item.productId,originalProductReference:item.originalProductReference,attribution:item.attribution,license:item.license,licenseUrl:item.licenseUrl});
  }
  return [...unique.values()].sort((a,b)=>String(b.acquisitionTime||b.acquisitionStart||'').localeCompare(String(a.acquisitionTime||a.acquisitionStart||'')));
}
export function observationQuery(event){
  const lat=numeric(event.lat??event.latitude),lon=numeric(event.lon??event.longitude),time=date(event.occurred_at||event.created_at);
  if(lat===null||lon===null||Math.abs(lat)>89.8||Math.abs(lon)>179.8||!time)throw Object.assign(Error('Reliable location and event time required'),{status:422});
  const end=new Date(Math.min(Date.parse(time)+7*86400000,Date.now())),start=new Date(Date.parse(time)-30*86400000);
  return {bbox:[lon-.12,lat-.12,lon+.12,lat+.12],point:[lon,lat],datetime:`${start.toISOString()}/${end.toISOString()}`,day:time.slice(0,10),eventTime:time};
}

export function createSatelliteObservationService({config=observationConfig(),fetchImpl=globalThis.fetch,now=Date.now}={}){
  const cache=new Map(),pending=new Map(),collections=new Map();let active=0,minute=0,requests=0;const queue=[];
  const cachedCollection=key=>{const entry=collections.get(key);return entry&&entry.expires>now()?entry.value:null;};
  const rememberCollection=(key,value)=>collections.set(key,{value,expires:now()+config.cacheMs});
  async function slot(signal,work){
    signal?.throwIfAborted();
    if(active>=config.concurrency)await new Promise((resolve,reject)=>{const entry={resolve:()=>{signal?.removeEventListener('abort',abort);resolve();}};function abort(){const i=queue.indexOf(entry);if(i>=0)queue.splice(i,1);reject(signal.reason);}signal?.addEventListener('abort',abort,{once:true});queue.push(entry);});
    else active++;
    try{signal?.throwIfAborted();return await work();}finally{const next=queue.shift();if(next)next.resolve();else active--;}
  }
  async function request(url,provider,signal,{image=false}={}){
    if(!safeObservationUrl(url,provider.id,{catalogue:!image}))throw Error('invalid_provider_url');
    return slot(signal,async()=>{
      const combined=signal?AbortSignal.any([signal,AbortSignal.timeout(config.timeoutMs)]):AbortSignal.timeout(config.timeoutMs);
      let target=String(url);
      for(let hop=0;hop<4;hop++){
        const window=Math.floor(now()/60000);if(minute!==window){minute=window;requests=0;}if(requests>=config.requestsPerMinute)throw Error('rate_limited');requests++;
        const r=await fetchImpl(target,{signal:combined,redirect:'manual',headers:{Accept:image?'image/png,image/jpeg':'application/json'}});
        if([301,302,303,307,308].includes(r.status)){const location=r.headers.get('location');await r.body?.cancel();if(!location)throw Error('authentication_required');target=new URL(location,target).href;if(!safeObservationUrl(target,provider.id,{catalogue:!image}))throw Error('authentication_required');continue;}
        if(!r.ok){await r.body?.cancel();throw Error(r.status===429?'rate_limited':r.status===401||r.status===403?'authentication_required':'temporarily_unavailable');}
        const max=image?4*1024*1024:3*1024*1024;if(Number(r.headers.get('content-length'))>max){await r.body?.cancel();throw Error('response_too_large');}
        const reader=r.body.getReader(),chunks=[];let size=0;
        try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max)throw Error('response_too_large');chunks.push(Buffer.from(value));if(image&&size>=32)break;}}finally{await reader.cancel();}
        const bytes=Buffer.concat(chunks);
        if(image){const type=r.headers.get('content-type')||'';if(!/^image\/(png|jpeg)/.test(type)||!(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||bytes[0]===255&&bytes[1]===216))throw Error('preview_unavailable');return true;}
        if(provider.kind==='gibs')return bytes.toString('utf8');
        return JSON.parse(bytes.toString('utf8'));
      }throw Error('authentication_required');
    });
  }
  async function stac(provider,q,signal){
    const results=[];let failure=null;
    for(const id of provider.collections){
      try{
      const key=`${provider.id}:${id}`;let col=cachedCollection(key);
      if(!col){col=await request(`${provider.base}/collections/${id}`,provider,signal);if(col.id!==id)throw Error('unsupported_collection');if(provider.id==='inpe'&&!/Attribution-4[.]0|CC-BY-4[.]0/i.test(col.license||''))throw Error('usage_restricted');rememberCollection(key,col);}
      const bounds=col.extent?.spatial?.bbox?.[0];if(bounds&&(q.point[0]<bounds[0]||q.point[0]>bounds[2]||q.point[1]<bounds[1]||q.point[1]>bounds[3]))continue;
      const url=new URL(`${provider.base}/search`);url.searchParams.set('collections',id);url.searchParams.set('bbox',q.bbox.join(','));url.searchParams.set('datetime',q.datetime);url.searchParams.set('limit','2');
      const payload=await request(url,provider,signal);if(!Array.isArray(payload.features))throw Error('invalid_metadata');
      for(const item of payload.features.slice(0,2)){const normalized=normalizeStacObservation(item,provider,col);if(normalized)results.push(normalized);}
      }catch(error){signal?.throwIfAborted();failure=error;}
    }
    if(!results.length&&failure)throw failure;
    return results;
  }
  async function asf(provider,q,signal){
    const u=new URL('https://api.daac.asf.alaska.edu/services/search/param');Object.entries({platform:'Sentinel-1',processingLevel:'GRD_HD',intersectsWith:`POINT(${q.point.join(' ')})`,start:q.datetime.split('/')[0],end:q.datetime.split('/')[1],maxResults:'3',output:'geojson'}).forEach(([k,v])=>u.searchParams.set(k,v));
    const payload=await request(u,provider,signal);if(!Array.isArray(payload.features))throw Error('invalid_metadata');
    return payload.features.slice(0,3).flatMap(f=>{const p=f.properties||{},imageUrl=p.browse?.find(u=>safeObservationUrl(u,provider.id));if(!imageUrl||!p.sceneName)return [];
      const id=`sentinel:${p.sceneName}`;return [{id,uniqueKey:id,status:'available',providerId:provider.id,provider:provider.name,collection:'Sentinel-1 GRD',productId:p.sceneName,mission:p.platform,producer:'Copernicus / ESA',acquisitionTime:date(p.startTime),acquisitionEnd:date(p.stopTime),imageryType:'SAR radar',observationType:'sar_radar',cloudCover:null,polarization:p.polarization||null,processingLevel:p.processingLevel||null,nativeResolution:null,previewResolution:null,approximateResolution:'Provider SAR browse / reduced-resolution preview',imageUrl,previewAvailable:true,authentication:'Public browse; raw downloads may require Earthdata',attribution:provider.attribution,license:provider.license,originalProductReference:null,disclaimer:OBSERVATION_NOTICE,radarDisclaimer:'Radar-derived browse imagery; not natural visible colour.',alternativeSources:[]}];});
  }
  async function gibs(provider,q,signal){
    const base='https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';let caps=cachedCollection('gibs-capabilities');
    if(!caps){caps=await request(`${base}?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.1.1`,provider,signal);rememberCollection('gibs-capabilities',caps);}
    const result=[];
    for(const id of provider.collections){
      const block=caps.split('<Name>'+id+'</Name>')[1]?.split('</Layer>')[0];if(!block)continue;
      const extent=block.match(/<Extent[^>]*name="time"[^>]*>([^<]+)</i)?.[1]?.trim();if(!extent)continue;
      const supported=extent.split(',').some(part=>{const [a,b]=part.trim().split('/');return b?q.day>=a.slice(0,10)&&q.day<=b.slice(0,10):q.day===a.slice(0,10);});if(!supported)continue;
      const u=new URL(base);Object.entries({SERVICE:'WMS',REQUEST:'GetMap',VERSION:'1.1.1',LAYERS:id,STYLES:'',SRS:'EPSG:4326',BBOX:[q.point[0]-2,q.point[1]-2,q.point[0]+2,q.point[1]+2].join(','),WIDTH:'768',HEIGHT:'768',FORMAT:'image/png',TIME:q.day}).forEach(([k,v])=>u.searchParams.set(k,v));
      const key=`gibs:${id}:${q.day}:${q.point.join(',')}`;result.push({id:key,uniqueKey:key,status:'available',providerId:provider.id,provider:provider.name,collection:id,productId:null,mission:id.startsWith('VIIRS')?'Suomi NPP / VIIRS':id.includes('Terra')?'Terra / MODIS':'Aqua / MODIS',producer:'NASA',acquisitionTime:null,acquisitionDate:q.day,imageryType:'Meteorological',observationType:'regional_environmental',cloudCover:null,nativeResolution:null,previewResolution:null,approximateResolution:'Regional daily natural-colour mosaic (reduced resolution); not detailed incident imagery',imageUrl:u.href,coverage:[q.point[0]-2,q.point[1]-2,q.point[0]+2,q.point[1]+2],previewAvailable:true,authentication:'Public WMS',attribution:provider.attribution,license:provider.license,disclaimer:OBSERVATION_NOTICE,alternativeSources:[]});
    }return result;
  }
  async function discover(event,signal){
    const q=observationQuery(event);
    const providers=await Promise.all(config.providers.map(async provider=>{
      const state={id:provider.id,name:provider.name,enabled:provider.enabled,collections:provider.collections,status:provider.blocked||(!provider.enabled?'disabled':'unverified'),message:provider.reason||null};
      if(provider.kind==='existing')return {state:{...state,status:'existing'},items:[]};if(!provider.enabled)return {state,items:[]};
      try{
        const providerSignal=AbortSignal.any([signal,AbortSignal.timeout(config.timeoutMs*3)]);
        const items=await (provider.kind==='stac'?stac(provider,q,providerSignal):provider.kind==='asf'?asf(provider,q,providerSignal):gibs(provider,q,providerSignal));
        const verified=[];let failure=null;
        for(const item of items){try{await request(item.imageUrl,provider,providerSignal,{image:true});const t=item.acquisitionTime;verified.push({...item,eventTimeRelation:t?(t<q.eventTime?'before':t>q.eventTime?'after':'unknown'):'unknown'});}catch(e){failure=e.message;signal?.throwIfAborted();if(providerSignal.aborted)break;}}
        return {state:{...state,status:verified.length?'operational':failure||'no_imagery',message:verified.length?null:failure?'Preview unavailable for this product.':'No imagery available from this source.'},items:verified};
      }catch(e){signal?.throwIfAborted();return {state:{...state,status:['rate_limited','authentication_required','usage_restricted','unsupported_collection'].includes(e.message)?e.message:'temporarily_unavailable',message:'Provider temporarily unavailable.'},items:[]};}
    }));
    return {providers:providers.map(r=>r.state),observations:deduplicateObservations(providers.flatMap(r=>r.items)),disclaimer:OBSERVATION_NOTICE};
  }
  return {async search(event,{signal}={}){
    const q=observationQuery(event),key=JSON.stringify([event.id,q.point,q.eventTime]);const cached=cache.get(key);if(cached&&cached.expires>now())return cached.payload;
    let operation=pending.get(key);if(operation?.controller.signal.aborted)operation=null;
    if(!operation){if(pending.size>=24)throw Object.assign(Error('Observation service busy'),{status:429});const controller=new AbortController();operation={controller,users:0};operation.promise=discover(event,controller.signal).then(payload=>{cache.set(key,{payload,expires:now()+config.cacheMs});if(cache.size>100)cache.delete(cache.keys().next().value);return payload;}).finally(()=>{if(pending.get(key)===operation)pending.delete(key);});pending.set(key,operation);}
    operation.users++;let onAbort;
    try{signal?.throwIfAborted();return await Promise.race([operation.promise,new Promise((_,reject)=>{onAbort=()=>reject(signal.reason);signal?.addEventListener('abort',onAbort,{once:true});})]);}
    finally{signal?.removeEventListener('abort',onAbort);if(--operation.users===0)operation.controller.abort();}
  }};
}
