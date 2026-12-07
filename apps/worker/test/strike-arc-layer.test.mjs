import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {STRIKE_ARC_PROFILES,strikeArcHeight,strikeArcDistance,strikeArcCategory,reportedStrikeOrigin} from '../../../dev/assets/js/warzone-strike-arc-profile.js';
import {replayPresentationPoint} from '../../../dev/assets/js/warzone-replay-geography.js';
import {classifyEventReplay} from '../../../dev/assets/js/warzone-event-replay-policy.js';
const {parse}=createRequire(import.meta.url)('@babel/parser');
test('graphical profiles scale with distance, remain bounded and preserve smooth band boundaries',()=>{
 const a={lon:0,lat:0};
 for(const category of Object.keys(STRIKE_ARC_PROFILES)){
  let previous=0;
  for(const km of [1,10,50,99,100,101,200,299,300,301,500,1000,2000,3000,10000]){
   const b={lon:km/111.195,lat:0},height=strikeArcHeight(a,b,category);
   assert.ok(height>=previous);assert.ok(height<=500000);assert.ok(height<=strikeArcDistance(a,b)*.8);previous=height;
  }
  const before=strikeArcHeight(a,{lon:99.999/111.195,lat:0},category),after=strikeArcHeight(a,{lon:100.001/111.195,lat:0},category);
  assert.ok(Math.abs(after-before)<5);
 }
 assert.equal(strikeArcHeight(a,a),0);
 assert.ok(strikeArcHeight(a,{lon:1,lat:0},'drone')<strikeArcHeight(a,{lon:1,lat:0},'ballistic'));
 assert.ok(strikeArcDistance({lon:179,lat:0},{lon:-179,lat:0})<230000);
});
test('only explicit origin coordinates create relationships; attribution never creates endpoints',()=>{
 for(const event of [{title:'Iranian missiles hit Kuwait',reported_origin_country:'Iran'},{reported_origin_lat:null,reported_origin_lon:3},{reported_origin:{lat:'',lon:2}},{reported_origin:{lat:100,lon:2}}])assert.equal(reportedStrikeOrigin(event),null);
 assert.deepEqual(reportedStrikeOrigin({reported_origin:{lat:0,lon:0}}),{lat:0,lon:0});
 assert.deepEqual(reportedStrikeOrigin({origin_lat:10,origin_lon:20}),{lat:10,lon:20});
 assert.equal(reportedStrikeOrigin({origin_lat:10,origin_lon:20,origin_location_method:'country_centroid'}),null);
 assert.equal(reportedStrikeOrigin({reported_origin:{lat:10},origin_lon:20}),null);
 assert.equal(strikeArcCategory({weapon_type:'missile'}),'unknown');
 assert.equal(strikeArcCategory({weapon_type:'ballistic missile'}),'ballistic');
 assert.equal(strikeArcCategory({weapon_type:'Tomahawk cruise missile'}),'cruise');
 assert.equal(strikeArcCategory({weapon_type:'cruise_missile'}),'cruise');
 assert.equal(strikeArcCategory({weapon_type:'ballistic_missile',title:'Cruise missile reporting'}),'ballistic');
 assert.equal(strikeArcCategory({weapon_type:'one-way attack drone'}),'drone');
 const unknown=classifyEventReplay({id:'unknown',category:'strike',weapon_type:'unknown',occurred_at:'2026-01-01',source_url:'https://example.org/report',lat:20,lon:30,reported_origin:{lat:10,lon:20}});
 assert.equal(unknown.eligible,true);assert.equal(unknown.kind,'neutral');assert.equal(unknown.arcCategory,'unknown');
});
test('profile and interaction settings persist, reject unknown fields and reset independently',()=>{
 const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-strike-arc-settings.js',import.meta.url),'utf8'),ast=parse(source,{sourceType:'module'});
 let saved='{}';
 const make=()=>{
  const properties=new Map(),context=vm.createContext({STRIKE_ARC_PROFILES,CSS:{supports:()=>true},Event:class{},localStorage:{getItem:()=>saved,setItem:(_key,value)=>saved=value},document:{documentElement:{style:{setProperty:(key,value)=>properties.set(key,value),removeProperty:key=>properties.delete(key)}},dispatchEvent(){}},getComputedStyle:()=>({getPropertyValue:key=>properties.get(key)||''})});
  for(const node of ast.program.body){if(node.type==='ImportDeclaration')continue;const n=node.declaration||node;vm.runInContext(source.slice(n.start,n.end),context);}
  return context;
 };
 const first=make();assert.equal(first.setStrikeArcSetting('arc-drone-height-multiplier',.5),true);first.setStrikeArcSetting('arc-cruise-band-0',.23);first.setStrikeArcSetting('interaction-restore-popup',0);
 assert.equal(first.setStrikeArcSetting('arbitrary-unrelated-css',20),false);assert.equal(first.setStrikeArcSetting('arc-drone-height-multiplier',Infinity),false);
 const second=make();assert.equal(second.readStrikeArcSetting('arc-drone-height-multiplier'),.5);assert.equal(second.readStrikeArcSetting('interaction-restore-popup'),0);
 second.resetStrikeArcCategory('drone');assert.equal(second.readStrikeArcSetting('arc-drone-height-multiplier'),1);assert.equal(second.readStrikeArcSetting('arc-cruise-band-0'),.23);
});
test('native persistent arcs retain identity, schematics and playback geometry',()=>{
 const entities=new Set(),listeners=new Map();
 const viewer={scene:{globe:{getHeight:()=>100},requestRender(){}},entities:{add:e=>{entities.add(e);return e;},remove:e=>entities.delete(e)}};
 const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-strike-arc-layer.js',import.meta.url),'utf8'),ast=parse(source,{sourceType:'module'}),fn=ast.program.body.find(n=>n.declaration?.id?.name==='createStrikeArcLayer').declaration;
 const context=vm.createContext({layers:new WeakMap(),classifyEventReplay,strikeArcHeight,replayPresentationPoint,queueMicrotask,window:{addEventListener(){},removeEventListener(){}},document:{documentElement:{},addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:k=>listeners.delete(k),dispatchEvent(){}},CustomEvent:class{},MutationObserver:class{observe(){}disconnect(){}},getComputedStyle:()=>({getPropertyValue:()=>''}),Cesium:{ArcType:{NONE:0},Cartographic:{fromDegrees:(lon,lat)=>({lon,lat})},Cartesian3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}static fromDegrees(lon,lat,height){return {lon,lat,height};}},Transforms:{eastNorthUpToFixedFrame:p=>p},Matrix4:{multiplyByPoint:(_m,p)=>p},DistanceDisplayCondition:class{},Color:{fromCssColorString:()=>({withAlpha:alpha=>({alpha})})}}});
 const stops=[];context.Cesium.Color.fromCssColorString=()=>({withAlpha:alpha=>({toCssColorString:()=>String(alpha)})});
 context.Cesium.ImageMaterialProperty=class{constructor(options){Object.assign(this,options);}};
 context.document.createElement=()=>({getContext:()=>({createLinearGradient:()=>({addColorStop:(t,color)=>stops.push([t,color])}),fillRect(){}})});
 vm.runInContext(source.slice(fn.start,fn.end),context);const layer=context.createStrikeArcLayer(viewer);
 const event={id:'one',weapon_type:'cruise missile',occurred_at:'2026-01-01',lat:20,lon:20,location_precision:'LOCAL',source_url:'https://example.org/report',reported_origin:{lat:10,lon:10},summary:'Original information'};
 const input=[event,{...event,id:'impact',reported_origin:null}];layer.setEvents(input);assert.equal(entities.size,2);
 const [arc,schematic]=entities,points=arc.polyline.positions;assert.ok(points.length>16);assert.equal(arc.__strikeEvent.summary,event.summary);assert.equal(schematic.label,undefined);assert.ok(schematic.point);assert.equal(schematic.polyline.positions.length,0);assert.equal(schematic.__strikeEvent.reported_origin,null);
 assert.deepEqual(stops,[[0,'0'],[1,'1']]);assert.equal(arc.polyline.material.transparent,true);const material=arc.polyline.material;
 arc.__selectStrike();assert.equal(arc.polyline.width,7);layer.setEvents(input);assert.equal(arc.polyline.positions,points);assert.equal(arc.polyline.material,material);
 listeners.get('wz:strike-playback-start')({detail:{id:'one'}});assert.equal(arc.show,true);assert.equal(arc.polyline.positions,points);listeners.get('wz:strike-playback-finish')({detail:{id:'one'}});assert.equal(entities.size,2);
 layer.setEvents([event]);assert.equal(entities.size,1);layer.dispose();layer.dispose();assert.equal(entities.size,0);assert.equal(listeners.size,0);
});

test('arc synchronization follows intelligence filters independently of hotspot initialization and visibility',()=>{
 const source=fs.readFileSync(new URL('../../../dev/assets/js/essential.js',import.meta.url),'utf8'),ast=parse(source,{sourceType:'module'});
 const updates=[],sentinel=new Error('stop after arc synchronization');let intelligence=true;
 const context=vm.createContext({window:{__warzoneViewer:{__warzone:{setEventMarkersSuppressed(){throw sentinel;}}}},__hotspotLayer:null,__eventsCache:[],
  hasEnabledGlobeEventLayer:()=>intelligence,isLayerEnabled:()=>false,
  applyHotspotFilters:(events,options)=>{assert.equal(options.respectRegion,true);return events.filter(event=>event.inRegion);},
  isEventVisible:event=>event.enabled,syncStrikeEventArcs:(_viewer,events)=>updates.push(events)});
 for(const name of ['syncStrikeArcLayerEvents','syncHotspotLayerEvents','syncInitialEventsToGlobe']){
  const fn=ast.program.body.find(node=>node.type==='FunctionDeclaration'&&node.id.name===name);
  vm.runInContext(source.slice(fn.start,fn.end),context);
 }
 const visible={id:'visible',inRegion:true,enabled:true},events=[visible,{id:'other-region',inRegion:false,enabled:true},{id:'disabled',inRegion:true,enabled:false}];
 assert.throws(()=>context.syncInitialEventsToGlobe(events,{syncHotspots:false}),error=>error===sentinel);
 assert.deepEqual(Array.from(updates.at(-1)),[visible]);
 context.__eventsCache=[visible];context.syncStrikeArcLayerEvents([]);assert.deepEqual(Array.from(updates.at(-1)),[visible]);
 const count=updates.length;context.syncHotspotLayerEvents([]);assert.equal(updates.length,count);
 intelligence=false;context.syncStrikeArcLayerEvents(events);assert.equal(updates.at(-1).length,0);
});

test('native arc picking opens the existing exact event widget without starting playback',()=>{
 const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-globe.js',import.meta.url),'utf8');
 const a=source.indexOf('        if(picked?.id?.__strikeEvent){'),b=source.indexOf('        const satelliteEntity',a);
 assert.ok(a>=0&&b>a);const events=[];let selected=0;
 const report={id:'exact-report',title:'Original headline',summary:'Original description',source_url:'https://example.org/news',satellite_observation:{id:'image'}};
 const ctx={picked:{id:{__strikeEvent:report,__selectStrike:()=>selected++}},movement:{position:{x:3,y:4}},viewer:{scene:{requestRender(){}}},document:{dispatchEvent:e=>events.push(e)},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}}};
 vm.runInNewContext('(function(){'+source.slice(a,b)+'})()',ctx);assert.equal(selected,1);assert.equal(events.length,1);assert.equal(events[0].type,'wz:event-marker-selected');assert.equal(events[0].detail.id,report.id);assert.equal(events[0].detail.satellite_observation.id,'image');
});

test('multi-report hotspot groups do not render a row of ambiguous replay icons',()=>{
 const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-hotspots.js',import.meta.url),'utf8'),ast=parse(source,{sourceType:'module'}),fn=ast.program.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name==='mountClusterReplay');
 let mounted=0;class Element{constructor(){this.children=[];}appendChild(e){this.children.push(e);}replaceChildren(){this.children=[];}}
 const context=vm.createContext({document:{createElement:()=>new Element()},mountEventReplayAction:()=>{mounted++;return {querySelector:()=>({})};}});
 vm.runInContext(source.slice(fn.start,fn.end),context);const el={},root=new Element();context.mountClusterReplay(el,{items:[{id:'a'},{id:'b'}]},root);assert.equal(mounted,0);context.mountClusterReplay(el,{items:[{id:'a'}]},root);assert.equal(mounted,1);
});
