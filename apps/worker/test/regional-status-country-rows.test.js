import {createCountryStatusClassifier,countryStatusTooltip} from '../../shared/status-signal-policy.js';
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createComponentDocument, installStatusBindings } from "./component-template-fixture.js";

const source = readFileSync(fileURLToPath(new URL("../../../dev/assets/js/essential.js", import.meta.url)), "utf8");
const hints = source.match(/const REGION_COUNTRY_HINTS = \{[\s\S]*?\n\};/)?.[0];
const priority = source.match(/function statusPriority\(status\) \{[\s\S]*?\n\}/)?.[0];
const rank = source.match(/function rankCountryRows\(events, type, max = 10\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(hints && priority && rank);

const context = vm.createContext({
  __statusFeedItemsCache: [], __statusFeedUnavailable: false, __statusFeedLoading:false, countryNameFromCode: () => '',
  getActiveRegion: () => ({ id: "middle_east" }),
  getStatusScopedEvents: (events) => events,
  deriveFocusCountries: () => [],
  getEventResolvedCountry: (event) => event.country,
  normalizeCountryName: (country) => String(country || "").trim(),
  deriveCountryStatus: (events, country) => events.find((event) => event.country === country)?.status || "unknown",
  getCountryMatchCount: (events, country) => events.filter((event) => event.country === country).length,
});
const classify=createCountryStatusClassifier(value=>String(value||'').trim());
context.classifyCountryIntelligence=(country,domain)=>classify(context.__statusFeedItemsCache,country,domain);
vm.runInContext(`${hints}\n${priority}\n${source.match(/function isCurrentStatusReport\([^]*?\n}/)[0]}\n${rank}`, context);

test("all selectable regions retain independently evaluated limited-data rows when signals are absent", () => {
  const regionIds = ["middle_east", "levant", "ukraine", "central_asia", "south_asia", "europe", "north_america", "latin_america", "south_america", "east_asia", "oceania", "africa"];
  for (const id of regionIds) {
    context.getActiveRegion = () => ({ id });
    for (const domain of ["cyber", "airspace"]) {
      const rows = vm.runInContext(`rankCountryRows([], "${domain}")`, context);
      assert.ok(rows.length > 0, `${id} ${domain}`);
      assert.ok(rows.every((row) => row.status === "limited_data"), `${id} must not imply normal status`);
    }
  }
});

test("an unsupported legacy status cannot promote a country while other countries remain unknown", () => {
  context.getActiveRegion = () => ({ id: "middle_east" });
  const rows = vm.runInContext('rankCountryRows([{ country: "Saudi Arabia", status: "restricted" }], "airspace")', context);
  assert.equal(rows.find((row) => row.label === "Saudi Arabia").status, "limited_data");
  assert.equal(rows.find((row) => row.label === "Qatar").status, "limited_data");
});
test('country report references and stale evidence never turn into a national incident rating',()=>{
  context.getActiveRegion=()=>({id:'middle_east'});context.__statusFeedItemsCache=[{domain:'cyber',country:'Qatar',kind:'threat_intelligence',published_at:new Date().toISOString(),fetched_at:new Date().toISOString()}];
  let rows=context.rankCountryRows([],'cyber');assert.equal(rows.find(r=>r.label==='Qatar').status,'limited_data');assert.equal(rows.find(r=>r.label==='Qatar').evidenceLabel,'Reports');
  context.__statusFeedItemsCache[0].stale=true;rows=context.rankCountryRows([],'cyber');assert.equal(rows.find(r=>r.label==='Qatar').evidenceLabel,'Stale');
  context.__statusFeedItemsCache[0].kind='vulnerability';rows=context.rankCountryRows([],'cyber');assert.equal(rows.find(r=>r.label==='Qatar').evidenceLabel,'');context.__statusFeedItemsCache=[];
});
test('ISO identifiers resolve South Asian countries and global reports stay outside unrelated regional country rows',()=>{
  const c=vm.createContext({getActiveRegion:()=>({id:'south_asia'}),getStatusScopedEvents:()=>[],deriveFocusCountries:()=>[],getEventResolvedCountry:e=>e.country,
    deriveCountryStatus:()=> 'unknown',getCountryMatchCount:()=>0,__statusFeedUnavailable:false,__statusFeedLoading:false,
    __statusFeedItemsCache:['IN','PK','US'].map(country=>({domain:'cyber',country,kind:'network_activity',published_at:new Date().toISOString(),fetched_at:new Date().toISOString()}))});
  vm.runInContext(hints+'\n'+source.match(/const COUNTRY_NAME_ALIASES = \{[^]*?\n};/)[0]+'\n'+
    ['normalizeCountryName','countryNameFromCode','isCurrentStatusReport'].map(name=>source.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0]).join('\n')+'\n'+priority+'\n'+rank,c);
  const classify=createCountryStatusClassifier(value=>c.normalizeCountryName(c.countryNameFromCode(value)||value));c.classifyCountryIntelligence=(country,domain)=>classify(c.__statusFeedItemsCache,country,domain);
  const rows=c.rankCountryRows([],'cyber');assert.equal(rows.find(r=>r.label==='India').evidenceLabel,'Reports');assert.equal(rows.find(r=>r.label==='Pakistan').evidenceLabel,'Reports');assert.equal(rows.some(r=>r.label==='United States'),false);
});

test('status summaries and reports have independent parents and reported colors without invented severity',()=>{
  for(const domain of ['cyber','airspace']){
    const document = createComponentDocument();
    const container = document.createElement("div");
    container.id = domain + "-status-list";
    document.body.append(container);
    const c=vm.createContext({document,installCountryStatusTooltip:()=>{},countryStatusTooltip,isLayerEnabled:()=>true,rankCountryRows:()=>[{status:'limited_data',label:'Qatar',evidenceLabel:'Reports',assessment:{reason:'Insufficient monitoring coverage',evidence:[]}}],
      __statusFeedItemsCache:[{domain,kind:'reported_signal',title:'Reported fixture',country:'Qatar',published_at:new Date().toISOString(),fetched_at:new Date().toISOString()}],
      __statusFeedUnavailable:false,__statusFeedPartial:true,__statusFeedLoading:false,getActiveRegion:()=>({id:'middle_east'}),getRegionCountryWhitelist:()=>new Set(['Qatar']),normalizeCountryName:x=>x,countryNameFromCode:x=>x,escapeHtml:String,URL});
    installStatusBindings(c, source);
    c[domain==='cyber'?'renderCyberStatus':'renderAirspaceStatus']([]);
    assert.ok(container.querySelector(".wz-status-summary"));
    assert.ok(container.querySelector(".wz-status-details"));
    const pill = container.querySelector(".status-pill--limited_data");
    assert.ok(pill);
    assert.equal(container.querySelector(".status-pill--critical"), null);
    assert.match(pill.dataset.countryStatusTooltip, /Status feed coverage is partial/);
    if (domain === "cyber") assert.match(container.querySelector(".wz-cyber-status-icon").getAttribute("src"), /cyber-status.svg/);
  }
});

test('identical status reports preserve disclosure DOM and expired reports are removed',()=>{
  const document = createComponentDocument();
  const container = document.createElement("div");
  const c=vm.createContext({document,__statusFeedItemsCache:[{domain:'cyber',kind:'reported_signal',title:'Fixture',country:'Qatar',published_at:new Date().toISOString(),fetched_at:new Date().toISOString()}],
    __statusFeedUnavailable:false,getActiveRegion:()=>({id:'middle_east'}),getRegionCountryWhitelist:()=>new Set(['Qatar']),normalizeCountryName:x=>x,countryNameFromCode:x=>x,escapeHtml:String,URL});
  installStatusBindings(c, source);
  const rows = [{ label: "Qatar", status: "limited_data", explanation: "", count: 0 }];
  c.renderStatusFeedRows(container, "cyber", rows);
  const report = container.querySelector(".wz-status-details");
  assert.ok(report);
  for (let i = 0; i < 100; i++) c.renderStatusFeedRows(container, "cyber", rows);
  assert.equal(container.querySelector(".wz-status-details"), report);
  report.querySelector("details").open = true;
  container.scrollTop = 61;
  c.__statusFeedItemsCache[0].summary = "Updated text";
  c.renderStatusFeedRows(container, "cyber", rows);
  assert.equal(container.querySelector(".wz-status-details details").open, true);
  assert.equal(container.scrollTop, 61);
  c.__statusFeedItemsCache = [];
  c.renderStatusFeedRows(container, "cyber", rows);
  assert.equal(container.querySelector(".wz-status-details"), null);
});

test('classification expiry updates the widgets without issuing a provider/API request',()=>{
  let now=Date.now(),renders=0,sequence=0;const timers=new Map();
  class Clock extends Date{static now(){return now;}}
  const c=vm.createContext({Date:Clock,createCountryStatusClassifier,normalizeCountryName:x=>x,countryNameFromCode:x=>x,
    __statusFeedItemsCache:[{id:'fixture',domain:'airspace',country:'India',kind:'advisory',source_url:'https://example.org',published_at:new Date(now).toISOString(),fetched_at:new Date(now).toISOString(),evidence:{confidence:'high',verified:true,authoritative:true,scope:'area',impact:'restricted',effective_until:new Date(now+1000).toISOString()}}],
    isLayerEnabled:()=>true,__lastStatusWidgetSignature:'old',__eventsCache:[],debouncedRenderUI(){renders++;},setTimeout(fn){timers.set(++sequence,fn);return sequence;},clearTimeout(id){timers.delete(id);}});
  vm.runInContext('let __countryStatusClassifier=null,__statusAssessmentExpiryTimer=0,__statusAssessmentExpiryAt=Infinity;'+['scheduleStatusAssessmentExpiry','classifyCountryIntelligence'].map(name=>source.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0]).join('\n'),c);
  assert.equal(c.classifyCountryIntelligence('India','airspace').status,'restricted');assert.equal(timers.size,1);
  now+=1001;const callbacks=[...timers.values()];timers.clear();callbacks.forEach(fn=>fn());assert.equal(renders,1);assert.equal(c.__lastStatusWidgetSignature,null);
  assert.equal(c.classifyCountryIntelligence('India','airspace').status,'limited_data');
});

test('currently valid aviation bulletins remain visible in source reports despite old publication dates',()=>{
  const item={kind:'aviation_advisory',published_at:'2026-01-01T00:00:00Z',evidence:{authoritative:true,effective_until:new Date(Date.now()+86400000).toISOString()}};
  assert.equal(context.isCurrentStatusReport(item,'airspace'),true);
  assert.equal(context.isCurrentStatusReport({...item,evidence:{...item.evidence,effective_until:'2026-01-02T00:00:00Z'}},'airspace'),false);
});
