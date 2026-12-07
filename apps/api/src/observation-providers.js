// Public preview services only. Adding a catalogue is not evidence of usable imagery.
export const OBSERVATION_PROVIDERS = Object.freeze([
  {id:'copernicus',name:'Copernicus',kind:'existing',collections:['sentinel-2-l2a','sentinel-1-grd'],attribution:'Contains modified Copernicus Sentinel data',license:'Copernicus Sentinel data terms'},
  {id:'planetary-computer',name:'Microsoft Planetary Computer',kind:'stac',base:'https://planetarycomputer.microsoft.com/api/stac/v1',collections:['sentinel-2-l2a','naip'],attribution:'Copernicus Sentinel / USDA NAIP; accessed via Microsoft Planetary Computer',license:'Underlying Sentinel / USDA dataset terms; Microsoft preview terms'},
  {id:'asf',name:'Alaska Satellite Facility',kind:'asf',collections:['Sentinel-1'],attribution:'Contains Copernicus Sentinel data, accessed through ASF DAAC',license:'Copernicus Sentinel data terms; ASF citation requirements'},
  {id:'inpe',name:'INPE / CBERS',kind:'stac',base:'https://data.inpe.br/bdc/stac/v1',collections:['CBERS4-WFI-16D-2','CBERS4-MUX-2M-1','mosaic-cbers4a-paraiba-3m-1'],attribution:'INPE / Brazil Data Cube',license:'CC BY 4.0'},
  {id:'usgs',name:'USGS',kind:'stac',base:'https://landsatlook.usgs.gov/stac-server',collections:['landsat-c2l2-sr','landsat-c2l1'],blocked:'authentication_required',reason:'Public catalogue verified; browse access redirects to Earthdata/USGS login. Authenticated browse delivery is not configured.'},
  {id:'earth-search',name:'Element 84',kind:'stac',base:'https://earth-search.aws.element84.com/v1',collections:['sentinel-2-l2a','sentinel-2-c1-l2a'],attribution:'Contains modified Copernicus Sentinel data; accessed via Element 84 Earth Search',license:'Copernicus Sentinel data terms'},
  {id:'gibs',name:'NASA GIBS',kind:'gibs',collections:['MODIS_Terra_CorrectedReflectance_TrueColor','MODIS_Aqua_CorrectedReflectance_TrueColor','VIIRS_SNPP_CorrectedReflectance_TrueColor'],attribution:'NASA EOSDIS GIBS / MODIS / VIIRS',license:'NASA Earth science data use and acknowledgment guidance'},
  {id:'eumetsat',name:'EUMETSAT',kind:'restricted',collections:[],blocked:'usage_restricted',reason:'Collection-specific commercial display licence and account entitlement need verification.'},
  {id:'ssec',name:'SSEC',kind:'restricted',collections:[],blocked:'configuration_required',reason:'Free MCFETCH registration/API key and collection-specific redistribution permission required; adapter not enabled.'},
]);

function bounded(value,fallback,min,max){const n=Number(value);return value!==undefined&&Number.isFinite(n)?Math.max(min,Math.min(max,Math.floor(n))):fallback;}
export function observationConfig(env=process.env){
  return {timeoutMs:bounded(env.SATELLITE_OBSERVATION_TIMEOUT_MS,10000,1000,20000),cacheMs:bounded(env.SATELLITE_OBSERVATION_CACHE_SECONDS,300,30,900)*1000,
    concurrency:bounded(env.SATELLITE_OBSERVATION_CONCURRENCY,3,1,4),requestsPerMinute:bounded(env.SATELLITE_OBSERVATION_REQUESTS_PER_MINUTE,60,5,120),
    providers:OBSERVATION_PROVIDERS.map(p=>({...p,enabled:!p.blocked&&!/^(false|0|off)$/i.test(env[`SATELLITE_OBSERVATION_${p.id.replace(/-/g,'_').toUpperCase()}_ENABLED`]||'true')}))};
}

export function safeObservationUrl(value,provider,{catalogue=false}={}){
  try{
    const u=new URL(value);if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash)return false;
    const paths={
      copernicus:[['catalogue.dataspace.copernicus.eu',/^\/odata\/v1\/Assets\([a-f0-9-]{36}\)\/\$value$/i]],
      'planetary-computer':[['planetarycomputer.microsoft.com',/^\/api\/(data|stac)\/v1\//],['naipeuwest.blob.core.windows.net',/^\/naip\/.*[.]jpg$/i]],
      'earth-search':[['earth-search.aws.element84.com',/^\/v1\//],['sentinel-cogs.s3.us-west-2.amazonaws.com',/^\/sentinel-s2-l2a-cogs\/.*\/preview[.]jpg$/],['e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com',/^\/.*\/preview[.]jpg$/]],
      inpe:[['data.inpe.br',/^\/(bdc\/stac\/v1\/|bdc\/data\/.*[.]png$)/]],
      asf:[['api.daac.asf.alaska.edu',/^\/services\/search\/param$/],['datapool.asf.alaska.edu',/^\/BROWSE\/.*[.]jpg$/i],['sentinel1.asf.alaska.edu',/^\/BROWSE\/.*[.]jpg$/i],['dy4owt9f80bz7.cloudfront.net',/^\/.*[.]jpg$/i]],
      gibs:[['gibs.earthdata.nasa.gov',/^\/wms\/epsg4326\/best\/wms[.]cgi$/]],
    };
    if(!(paths[provider]||[]).some(([host,path])=>u.hostname===host&&path.test(u.pathname)))return false;
    if(!catalogue&&/\/stac\/|\/v1\/collections|\/services\/search/.test(u.pathname))return false;
    // No raw objects, signed S3 requests or requester-pays access are ever requested.
    return ![...u.searchParams.keys()].some(k=>/^(x-amz-|requestpayer|request-payer)/i.test(k));
  }catch{return false;}
}
