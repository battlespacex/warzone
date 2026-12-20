import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesEventCountryMembership} from '../../shared/event-region-membership.js';
import {normalizeConflictFeedItemForStorage} from '../src/intelligence-normalizer.js';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {toPublicIntelWireItem} from '../../api/src/intel-source-sanitizer.js';
import {toPublicMapEvent} from '../../api/src/public-event-normalizer.js';
import {enrichConflictItem} from '../src/conflict-filter.js';
import {promoteConflictFeedItemsToEvents} from '../src/conflict-event-promoter.js';
import {upsertConflictFeedItems} from '../src/conflict-supabase-writer.js';
import {conflictDatabase} from './fixtures/conflict-database.js';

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

test('Asian fixture reports survive storage, deduplication, promotion, API projection and regional filtering', async () => {
  const files = readFileSync(new URL('../../../dev/assets/js/warzone-region-selector.js', import.meta.url), 'utf8');
  const context = vm.createContext({
    regionCountryMembership: new Map(), __regionCountryBoundsById: new Map(), matchesEventCountryMembership,
    isReportedConflictMapEvent: () => true,
  });
  for (const name of ['ASIA_EVENT_FALLBACK_BOUNDS', 'ASIA_FALLBACK_COUNTRIES']) {
    vm.runInContext(files.match(new RegExp(`const ${name} = [\\s\\S]*?\\n};`))[0], context);
  }
  for (const name of ['getRegionRequestBounds', 'filterEventsByRegion']) {
    vm.runInContext(files.match(new RegExp(`function ${name}\\([^]*?\\n}`))[0], context);
  }
  const south = {id:'south_asia'};
  context.__regionCountryBoundsById.set(south.id, {minLat:4.7,maxLat:39.7,minLon:59.1,maxLon:98.8});
  context.regionCountryMembership.set(south.id, new Set(['MV','IN','PK']));
  const maldives = {country_code:'MV',lat:-0.6,lon:73.1};
  const myanmar = {country_code:'MM',lat:18,lon:94};
  assert.deepEqual(context.filterEventsByRegion([maldives,myanmar],south),[maldives]);
  assert.equal(context.getRegionRequestBounds(south).maxLon,98.8);
  context.__regionCountryBoundsById.clear();
  context.regionCountryMembership.clear();
  const now = Date.parse('2026-12-05T13:00:00Z');
  const entries = [
    ['Peshawar', 'PK', 'south_asia'], ['Kabul', 'AF', 'south_asia'], ['New Delhi', 'IN', 'south_asia'], ['Dhaka', 'BD', 'south_asia'],
    ['Beijing', 'CN', 'east_asia'], ['Taipei', 'TW', 'east_asia'], ['Tokyo', 'JP', 'east_asia'], ['Pyongyang', 'KP', 'east_asia'],
    ['Seoul', 'KR', 'east_asia'], ['Yangon', 'MM', 'east_asia'], ['Manila', 'PH', 'east_asia'],
  ];
  const items = entries.map(([city], index) => enrichConflictItem({
    title: `Drone strike reported in ${city}`, summary: `A drone strike damaged buildings in ${city}.`,
    source_name: 'Synthetic fixture publisher', source_type: 'rss', url: `https://example.test/report/${index}`,
    published_at: '2026-12-05T12:00:00Z', fetched_at: '2026-12-05T12:10:00Z',
  }));
  assert.ok(items.every(item => item.is_conflict_relevant));
  const db = conflictDatabase();
  await upsertConflictFeedItems([...items, items[0]], { db, now });
  assert.equal(db.tables.conflict_feed_items.length, entries.length);
  const result = await promoteConflictFeedItemsToEvents(db.tables.conflict_feed_items, { db, now, logger: {} });
  assert.equal(result.promoted_count, entries.length);
  const rows = db.tables.events.map(toPublicMapEvent);
  for (const region of ['south_asia', 'east_asia']) {
    const expected = entries.filter(entry => entry[2] === region).map(entry => entry[1]);
    assert.deepEqual(Array.from(context.filterEventsByRegion(rows, { id: region }), event => event.country_code), expected);
  }
  assert.ok(rows.every(row => row.metadata.timeline.timestamp_basis === 'source_publication'));
  const unsupported = normalizeConflictFeedItemForStorage({ title: 'Beijing says a strike was reported in Bangladesh' });
  assert.equal(unsupported.country, 'Bangladesh');
  assert.equal(unsupported.lat, null);
});

test('GDELT indexing time is parsed without substituting current time or accepting invalid dates', () => {
  const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const context = vm.createContext({});
  vm.runInContext(source.match(/function parseGdeltTimestamp\([^]*?\n}/)[0], context);
  assert.equal(context.parseGdeltTimestamp('20261205T123000Z'), '2026-12-05T12:30:00.000Z');
  for (const value of [null, 'not a date', '20260230T000000Z', '20991205T123000Z']) {
    assert.equal(context.parseGdeltTimestamp(value), null);
  }
});
