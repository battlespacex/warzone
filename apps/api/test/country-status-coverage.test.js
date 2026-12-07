import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createCountryStatusClassifier,evaluateCountryStatuses,toPublicStatusSignal,countryStatusTooltip} from '../../shared/status-signal-policy.js';
import {listLocalCountries,lookupLocalCountry} from '../../shared/country-reference.js';
import {parseEasaBulletins,parseIodaSummary,getOptionalStatusSources} from '../../worker/src/official-status-adapters.js';
import {normalizeStatusFeedItems,createStatusFeedCache} from '../../worker/src/status-feed-runner.js';
import {installCountryStatusTooltip} from '../../../dev/assets/js/warzone-country-status-tooltip.js';
const now=Date.parse('2026-12-05T12:00:00Z'),stamp=new Date(now).toISOString();
const advisory={id:'a',country:'SA',domain:'airspace',kind:'aviation_advisory',source_name:'EASA',source_url:'https://www.easa.europa.eu/en/domains/air-operations/czibs/fixture',published_at:'2026-09-30T00:00:00Z',fetched_at:stamp,coverage:'Specified operators and airspace',evidence:{authoritative:true,verified:true,confidence:'high',scope:'area',effective_until:'2027-01-01T00:00:00Z',impact:'advisory'}};
test('every ISO country and both domains receive explicit coverage evaluations without news',()=>{
  const values=evaluateCountryStatuses([],undefined,now);assert.equal(values.length,listLocalCountries().length*2);assert.ok(values.every(v=>v.countryCode&&v.status==='limited_data'&&v.sourceAvailability==='insufficient_data'));assert.ok(values.every(v=>v.evaluatedAt===stamp&&v.lastSuccessfulEvaluation===null));
});
test('all configured regional countries and global union are evaluated, including Congo and Korea aliases',()=>{
  const source=readFileSync(new URL('../../../dev/assets/js/essential.js',import.meta.url),'utf8'),declaration=source.match(/const REGION_COUNTRY_HINTS = \{[\s\S]*?\n\};/)[0];const regions=vm.runInNewContext(declaration+';REGION_COUNTRY_HINTS');const all=[...new Set(Object.values(regions).flat())];
  for(const [id,names]of Object.entries(regions)){const countries=id==='global'?all:names;assert.ok(countries.length);for(const name of countries)assert.ok(lookupLocalCountry(name),name);assert.equal(evaluateCountryStatuses([],countries,now).length,countries.length*2);}
  const classify=createCountryStatusClassifier();assert.equal(classify([advisory],'Saudi Arabia','airspace',now).status,'advisory');assert.equal(classify([advisory],'SAU','airspace',now).status,'advisory');assert.equal(lookupLocalCountry('DR Congo').alpha2,'CD');
});
test('last valid evidence stays distinct from unavailable sources, then becomes stale without becoming normal',()=>{
  const classify=createCountryStatusClassifier(),items=[advisory];const fresh=classify(items,'SA','airspace',now);assert.equal(fresh.status,'advisory');assert.equal(fresh.nextEvaluationAt,now+3600000);
  const stale=classify(items,'SA','airspace',now+3600001);assert.equal(stale.status,'stale_data');assert.equal(stale.lastSuccessfulEvaluation,stamp);assert.equal(stale.previousClassification,'advisory');assert.match(countryStatusTooltip(stale),/EASA.*UTC.*Coverage.*Confidence/);
  assert.equal(classify(items,'SA','airspace',Date.parse(advisory.evidence.effective_until)).status,'limited_data','a cached stale advisory must expire at its validity boundary');
  const expired={...advisory,evidence:{...advisory.evidence,effective_until:stamp}};assert.equal(classify([expired],'SA','airspace',now).status,'limited_data');
});
test('no NOTAMs, top-country traffic lists or outage counts establish normal or a malicious attack',()=>{
  const classify=createCountryStatusClassifier();assert.equal(classify([],'SA','airspace',now).status,'limited_data');
  const item={...advisory,domain:'cyber',kind:'network_activity',published_at:stamp,evidence:{confidence:'medium',scope:'country',impact:'reported'}};
  assert.equal(classify([item],'SA','cyber',now).status,'monitoring');
});
test('EASA preserves date-only publication and validity, rejects inactive rows and never closes a nation',()=>{
  const row=status=>`<tr><td class="field-easa-conflict-zone-up-date">30/09/2026</td><td class="field-easa-conflict-zone-revdate">16/11/2026</td><td class="field-easa-conflict-zone-until">31/01/2027</td><td><div class="cz-title">Airspace of Saudi Arabia</div><div class="cz-status-${status}"></div><a href="/en/domains/air-operations/czibs/czib-fixture">view</a></td></tr>`;
  const rows=parseEasaBulletins(row('Active')+row('Withdrawn'),{id:'easa-czib',name:'EASA'},now);assert.equal(rows.length,1);assert.equal(rows[0].published_at,'2026-11-16T00:00:00.000Z');assert.equal(rows[0].raw.status_signal.effective_until,'2027-02-01T00:00:00.000Z');
  assert.equal(normalizeStatusFeedItems(rows).items.length,1);const publicItem=toPublicStatusSignal(rows[0],now);assert.ok(publicItem);assert.equal(createCountryStatusClassifier()([publicItem],'SA','airspace',now).status,'advisory');
  assert.throws(()=>parseEasaBulletins('<html>changed</html>',{},now),/Invalid/);
});
test('IODA aggregate contract keeps causes unknown and does not turn an empty result into NORMAL',()=>{
  const payload={type:'outages.summary',metadata:{responseTime:stamp},requestParameters:{from:1,until:2},data:[{entity:{type:'country',code:'SA'},event_cnt:1,scores:{overall:100}}]};
  const rows=parseIodaSummary(payload,{id:'ioda-summary',name:'IODA'},now);assert.equal(rows.length,1);const item=toPublicStatusSignal(rows[0],now);assert.equal(item.kind,'network_activity');assert.equal(item.assessment.status,'monitoring');assert.match(item.coverage,/not comprehensive/);
  assert.deepEqual(parseIodaSummary({...payload,data:[]},{},now),[]);assert.equal(getOptionalStatusSources({IODA_ENABLED:'true'}).find(s=>s.id==='ioda-summary').enabled,false);assert.equal(getOptionalStatusSources({IODA_ENABLED:'true',IODA_USAGE_APPROVED:'true'}).find(s=>s.id==='ioda-summary').enabled,true);
});
test('cached source failures keep original retrieval time and are not immediately stale',()=>{
  const raw={title:'Advisory',url:advisory.source_url,country:'SA',category:'airspace',published_at:stamp,fetched_at:stamp,raw:{cache_reason:'last_known_valid',status_signal:{domain:'airspace',kind:'advisory',confidence:'high',authoritative:true,verified:true}}};
  const current=toPublicStatusSignal(raw,now);assert.equal(current.stale,false);assert.equal(current.sourceAvailability,'unavailable');assert.equal(current.fetched_at,stamp);
});
test('background cache retains a failed source at cycle completion rather than discarding it',async()=>{
  let clock=Date.now(),cycle=0;const raw={source_id:'easa-czib',title:'Fixture',guid:'fixture',url:advisory.source_url,published_at:new Date(clock).toISOString(),fetched_at:new Date(clock).toISOString(),raw:{status_signal:{domain:'airspace',kind:'aviation_advisory',authoritative:true,verified:true,effective_until:new Date(clock+86400000).toISOString()}}};
  const cache=createStatusFeedCache({now:()=>clock,fetchStatus:async({onSourceResult})=>{cycle++;onSourceResult({source:{id:'easa-czib'},ok:cycle===1,items:cycle===1?[raw]:[]});return {items:cycle===1?[raw]:[],failed_source_count:cycle===1?0:1};}});
  await cache.list();clock+=900001;await cache.list();await new Promise(r=>setImmediate(r));const result=await cache.list();assert.equal(result.items.length,1);assert.equal(result.items[0].fetched_at,raw.fetched_at);assert.equal(result.items[0].raw.cache_reason,'last_known_valid');cache.dispose();
});
test('status tooltip binds once and shares the existing tooltip design without extra icons',()=>{
  const handlers=new Map(),container={addEventListener:(name,fn)=>handlers.set(name,fn)};installCountryStatusTooltip(container);const first=handlers.get('pointerover');installCountryStatusTooltip(container);assert.equal(handlers.size,6);assert.equal(handlers.get('pointerover'),first);
});
