import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesEventCountryMembership} from '../../shared/event-region-membership.js';
import {normalizeConflictFeedItemForStorage} from '../src/intelligence-normalizer.js';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {toPublicIntelWireItem} from '../../api/src/intel-source-sanitizer.js';

test('incident country is distinct from publisher country and fetch rectangle',()=>{
  const africa=new Set(['EG','ZA']),southAsia=new Set(['IN','PK']);
  for(const country of ['Saudi Arabia','Iran','Iraq']){
    const event={event_country:country,source_country:'South Africa'};
    assert.equal(matchesEventCountryMembership(event,africa),false);
    assert.equal(matchesEventCountryMembership(event,southAsia),false);
  }
  assert.equal(matchesEventCountryMembership({event_country:'Egypt'},africa),true);
  assert.equal(matchesEventCountryMembership({country_code:'PK'},southAsia),true);
  assert.equal(matchesEventCountryMembership({source_country:'Iran'},southAsia),true,'source geography cannot decide membership');
  assert.equal(matchesEventCountryMembership({event_country:'Iran'},undefined),true,'existing boundary fallback until catalogue loads');
});
test('normalized storage exposes supported incident geography while retaining precision and provenance',()=>{
  const raw={title:'Drone strike reported in Kharkiv',summary:'Buildings damaged in Kharkiv, Ukraine after a drone strike.',source_id:'fixture',source_name:'Fixture',url:'https://example.org/report',published_at:'2026-12-05T12:00:00Z',is_conflict_relevant:true};
  const result=normalizeConflictFeedItemForStorage(raw);
  assert.ok(result.raw._event_location.country);
  assert.equal(result.country,result.raw._event_location.country);
  assert.equal(result.region,result.raw._event_location.region);
  assert.equal(result.raw._event_location.precision,'LOCAL');
  assert.equal(result.url,raw.url);
  assert.ok(result.raw._event_location.method);
  assert.ok(result.raw._event_location.confidence>0);
  assert.ok(Object.hasOwn(result.raw._event_location,'reference'),'missing reference stays explicit, not invented');
});

test('actual regional country catalogue rejects Middle Eastern membership in African/South Asian envelopes',()=>{
  const source=readFileSync(new URL('../../../dev/assets/js/warzone-region-selector.js',import.meta.url),'utf8');
  const context=vm.createContext({});
  for(const name of ['REGION_EXPLICIT_ISO2','REGION_CONTINENT_MATCH','REGION_SUBREGION_MATCH'])vm.runInContext(source.match(new RegExp('const '+name+' = [\\s\\S]*?\\n};'))[0],context);
  for(const name of ['normalizeGeoKey','isFeatureInRegion'])vm.runInContext(source.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0],context);
  const countries=JSON.parse(readFileSync(new URL('../../../dev/assets/data/ne_110m_admin_0_countries.geojson',import.meta.url),'utf8')).features;
  const codes=id=>new Set(countries.filter(f=>context.isFeatureInRegion(f,id)).map(f=>f.properties.ISO_A2_EH||f.properties.ISO_A2));
  for(const region of ['africa','south_asia'])for(const country of ['Iran','Saudi Arabia','Iraq'])assert.equal(matchesEventCountryMembership({event_country:country},codes(region)),false,region+' '+country);
});

test('existing regional reports remain informational with normalized geography and no invented point',()=>{
  const report=toPublicIntelWireItem({id:'fixture',title:'Regional report',country:null,region:null,published_at:'2026-12-05T12:00:00Z',raw:{_event_location:{country:'Iran',region:'Middle East',precision:'REGIONAL',confidence:60}}});
  assert.equal(report.country,'Iran');assert.equal(report.region,'Middle East');assert.equal(report.location_precision,'REGIONAL');assert.equal(report.location_confidence,60);
  assert.equal(report.lat,undefined);assert.equal(report.lon,undefined);
});
