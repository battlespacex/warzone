import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {isExcludedTrainerAircraftText as excluded} from '../../shared/aircraft-trainer-exclusions.js';
import {resolveSatelliteModelProfile as satellite,getOperationalSatelliteModelStyle as style,invalidateOperationalSatelliteStyles as invalidate,getSatelliteModelScale,STARTUP_MODEL_KEYS} from '../../../dev/assets/js/warzone-satellite-models.js';
const require=createRequire(import.meta.url),{parse}=require('@babel/parser'),postcss=require('postcss');
const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-live-airforce.js',import.meta.url),'utf8'),ast=parse(source,{sourceType:'module'});
const ctx=vm.createContext({getTrackMetadata:t=>t.metadata||{},LIVE_AIRCRAFT_ASSET_KEY_BY_ICON_CODE:{},LIVE_AIRCRAFT_MODEL_BASE_PATH:'/assets/images/models/air'});
for(const name of ['LIVE_AIRCRAFT_ASSET_FILES','LIVE_AIRCRAFT_EXACT_MODEL_RULES']){const n=ast.program.body.find(n=>n.type==='VariableDeclaration'&&n.declarations.some(d=>d.id.name===name));vm.runInContext(source.slice(n.start,n.end),ctx);}
for(const name of ['normalizeAircraftIconText','normalizeAircraftAssetKey','getAircraftAssetFile','hasAnyPattern','buildExactAircraftModelHaystack','isAirbusA400Aircraft','resolveExactAircraftModelAssetKey','getLiveAircraftModelUriForCode','isLiveAircraftModelCodeAvailable','resolveLiveTrackModelCode']){const n=ast.program.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name===name);vm.runInContext(source.slice(n.start,n.end),ctx);}
test('requested exclusions and bounded lookalikes',()=>{for(const s of ['Beech T-44AS','T 44 A','C-12V HURON PAT322','Northrop F-5N TIGER II','T-41 Mescalero','DG-1000S','TG-16','PC-6 B2-H4 FMMCA'])assert.equal(excluded(s),true,s);for(const s of ['KC-46 Pegasus','Airbus Tiger helicopter','PC-60','C-12 HURON','F-5E','PAT322 Boeing C17','FMMCA Cessna 172'])assert.equal(excluded(s),false,s);});
test('intentional models and final fallback preserve supplied identity',()=>{for(const [track,key]of [[{description:'BOEING E-7A WEDGETAIL'},'AWACS-E7'],[{description:'Boeing 737-700 AEW&C'},'AWACS-E7'],[{description:'Ilyushin IL-62'},'Tanker-A330-MRTT'],[{callsign:'HRON'},'ISR-Gulfstream'],[{callsign:'GAF512'},'Drone-MQ9'],[{description:'Eurocopter UH-72'},'Heli-NH90'],[{type:'NH90'},'Heli-NH90'],[{type:'F16',callsign:'GAF512'},'Fighter-F16'],[{type:'B737',callsign:'HRON'},'ISR-Gulfstream'],[{category:'military',type:'UNKNOWN'},'ISR-Gulfstream']]){const copy=JSON.stringify(track);assert.equal(ctx.resolveLiveTrackModelCode(track),key);assert.equal(JSON.stringify(track),copy);assert.ok(fs.existsSync(new URL('../../../dev/assets/images/models/air/'+key+'.glb',import.meta.url)));}});
test('station identifiers are precise, authoritative and isolated from entry models',()=>{assert.match(satellite({noradId:25544}).uri,/Sat-ISS/);assert.match(satellite({noradId:48274}).uri,/Sat-CSS/);for(const name of ['TIANGONG 1','TIANGONG 2','TIANHE MODULE','SHENZHOU','CSS SUPPLY'])assert.notEqual(satellite({name}).key,'css');assert.notEqual(satellite({noradId:99999,name:'ISS'}).key,'iss');for(const name of ['ISS (ZARYA)','International Space Station','ZARYA'])assert.equal(satellite({name}).key,'iss');assert.ok(!STARTUP_MODEL_KEYS.includes('iss'));});

test('satellite viewport scaling preserves normal and focused base settings and excludes pre-entry models', () => {
 const previousDocument = globalThis.document, previousStyle = globalThis.getComputedStyle;
 const values = {
  "--satellite-responsive-scale": ".8", "--aircraft-responsive-scale": ".2", "--warzone-satellite-model-scale": "2200",
  "--warzone-live-satellite-iss-model-scale": "10", "--warzone-live-satellite-iss-model-focused-size": "20",
  "--warzone-live-satellite-model-min-pixel-size": "25px", "--warzone-live-satellite-model-focused-min-pixel-size": "30px",
 };
 globalThis.document = { documentElement: {} };
 globalThis.getComputedStyle = () => ({ getPropertyValue: key => values[key] || "" });
 try {
  const station = { noradId: 25544 };
  invalidate();
  assert.equal(style(station).scale, 8);
  assert.equal(style(station).minimumPixelSize, 20);
  assert.equal(style(station, true).scale, 16);
  assert.equal(style(station, true).minimumPixelSize, 24);
  assert.equal(getSatelliteModelScale(), 2200);
  values["--satellite-responsive-scale"] = ".5";
  for (let i = 0; i < 3; i++) {
   invalidate();
   assert.equal(style(station).scale, 5);
   assert.equal(style(station, true).scale, 10);
  }
 } finally {
  invalidate();
  globalThis.document = previousDocument;
  globalThis.getComputedStyle = previousStyle;
 }
});
test('global and station overrides, cache invalidation, units and invalid numbers',()=>{const values={'--warzone-satellite-model-scale':'2200','--warzone-live-satellite-model-scale':'3','--warzone-live-satellite-model-scale-max':'10','--warzone-live-satellite-model-min-pixel-size':'25px','--warzone-live-satellite-model-heading':'45deg','--warzone-live-satellite-iss-model-scale':'5'};let reads=0;globalThis.document={documentElement:{}};globalThis.getComputedStyle=()=>{reads++;return {getPropertyValue:k=>values[k]||''}};invalidate();assert.equal(style({noradId:25544}).scale,5);assert.equal(style({noradId:48274}).scale,3);assert.equal(style({noradId:48274}).minimumPixelSize,25);assert.equal(style({noradId:48274}).heading,45);const before=reads;for(let i=0;i<1000;i++)style({noradId:25544});assert.equal(reads,before);values['--warzone-live-satellite-model-scale']='8';invalidate();assert.equal(style({noradId:48274}).scale,8);values['--warzone-live-satellite-css-model-scale']='NaN';invalidate();assert.equal(style({noradId:48274}).scale,8);});
test('all five responsive roots expose the full global/ISS/CSS control structure',()=>{const css=postcss.parse(fs.readFileSync(new URL('../../../dev/assets/css/root.css',import.meta.url),'utf8'));let count=0;css.walkDecls('--warzone-live-satellite-model-heading',d=>assert.equal(d.value,'var(--warzone-satellite-model-rotate-z-deg)'));css.walkAtRules('media',m=>{count++;const root=m.nodes.find(n=>n.selector===':root');for(const prefix of ['','iss-','css-'])for(const key of ['scale','scale-min','scale-max','min-pixel-size','focused-size','focused-min-pixel-size','heading','pitch','roll'])assert.ok(root.nodes.some(n=>n.prop===`--warzone-live-satellite-${prefix}model-${key}`),m.params+' '+key);});assert.equal(count,5);});
test('responsive refresh updates existing normal and selected model graphics without replacing entities',()=>{const values={'--warzone-live-satellite-model-scale':'3','--warzone-live-satellite-iss-model-scale':'5','--warzone-live-satellite-model-focused-size':'4'};globalThis.getComputedStyle=()=>({getPropertyValue:k=>values[k]||''});invalidate();const iss={id:'iss',noradId:25544},css={id:'css',noradId:48274},a={record:iss,point:{model:{uri:'ISS'}}},b={record:css,point:{model:{uri:'CSS'}}},selected={model:{uri:'selected CSS'}};const state={entities:new Map([['iss',a],['css',b]]),selectedId:'css',viewer:{entities:{getById:()=>selected},scene:{requestRender(){}}}};const c=vm.createContext({state,getSatelliteRecord:()=>css,getOperationalSatelliteModelStyle:style,invalidateOperationalSatelliteStyles:invalidate});const s=fs.readFileSync(new URL('../../../dev/assets/js/warzone-mil-sats.js',import.meta.url),'utf8');for(const name of ['operationalModelGraphics','refreshOperationalModelStyles']){const n=parse(s,{sourceType:'module'}).program.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name===name);vm.runInContext(s.slice(n.start,n.end),c);}c.refreshOperationalModelStyles();assert.equal(a.point.model.scale,5);assert.equal(b.point.model.scale,3);assert.equal(selected.model.scale,4);values['--warzone-live-satellite-model-scale']='7';c.refreshOperationalModelStyles();assert.equal(a.point.model.scale,5);assert.equal(b.point.model.scale,7);assert.equal(selected.model.uri,'selected CSS');assert.equal(state.entities.size,2);});


test('identified Heron and Tengden families use supplied assets without callsign inference', () => {
 const families = {
  'Drone-Heron': ['HERON','IAI HERON','HERON 1','HERON TP','MACHATZ-1','EITAN','SEARCHER II','IAI SEARCHER','HARFANG','EADS HARFANG','EAGLE SYSTEM I','CACADOR','CA\u00c7ADOR','HRON'],
  'Drone-Tengden': ['TENGDEN TB-001','TENGOEN TB-001','TB-001','TB001','TW-328','TW328','TWIN-TAILED SCORPION','TB-001A','TB-001B','SCORPION A','SCORPION B']
 };
 for (const [model, aliases] of Object.entries(families)) {
  for (const alias of aliases) {
   const track={metadata:{description:alias.toLowerCase()}},before=JSON.stringify(track);
   assert.equal(ctx.resolveLiveTrackModelCode(track),model,alias);
   assert.equal(JSON.stringify(track),before);
  }
  const asset=fs.readFileSync(new URL('../../../dev/assets/images/models/air/'+model+'.glb',import.meta.url));
  assert.equal(asset.toString('ascii',0,4),'glTF');assert.equal(asset.readUInt32LE(4),2);assert.equal(asset.readUInt32LE(8),asset.length);
 }
 for (const track of [{callsign:'HERON'},{callsign:'HRON'},{description:'TENGDEN'},{description:'Chinese UAV'},{type:'TB0010'},{type:'F16',callsign:'HRON'}]) {
  assert.ok(!['Drone-Heron','Drone-Tengden'].includes(ctx.resolveLiveTrackModelCode(track)),JSON.stringify(track));
 }
});
