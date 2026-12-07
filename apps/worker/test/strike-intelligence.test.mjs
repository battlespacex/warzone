import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {classifyStrikeIntelligence,classifyEventReplay} from '../../../dev/assets/js/warzone-event-replay-policy.js';
const base={id:'report',lat:25,lon:40,location_precision:'LOCAL',source_url:'https://example.org/report',occurred_at:'2026-01-01',confidence:99,weapon_type:'missile'};

test('reported location effects distinguish interceptions, uncertainty and actual reported ground impacts',()=>{
 for(const title of ['Air defences intercept Houthi drone over Riyadh','Missile intercepted at sea','Unconfirmed missile hit reported','Drone launched over city','Intercepted drone debris hit a building']){
  const info=classifyEventReplay({...base,title});assert.equal(info.intelligence.visualizationEffect,'reported-location',title);assert.match(info.classification,/no observed trajectory/);
 }
 assert.equal(classifyStrikeIntelligence({...base,title:'Cruise missile struck a building'}).visualizationEffect,'reported-impact');
 const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-globe.js',import.meta.url),'utf8'),{parse}=createRequire(import.meta.url)('@babel/parser');
 const fn=parse(source,{sourceType:'module'}).program.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name==='getEventMarkerText');
 const context=vm.createContext({classifyStrikeIntelligence,getEventDomain:()=> 'MISSILE'});vm.runInContext(source.slice(fn.start,fn.end),context);
 assert.equal(context.getEventMarkerText({...base,title:'Air defences intercept Houthi drone over Riyadh'}),'drone interception');
 assert.equal(context.getEventMarkerText({...base,title:'Unconfirmed missile hit'}),'Unconfirmed incident');
});
test('origin, nationality and event confidence remain independent across international contexts',()=>{
 for(const [title,country]of [['Russian missiles struck Ukraine','RU'],['Iranian missiles intercepted in Israel','IR'],['Pakistani missiles struck India','PK'],['Israeli missiles struck Iran','IL']]){
  const event={...base,title},before=JSON.stringify(event),info=classifyStrikeIntelligence(event);
  assert.equal(info.originStatus,'Inferred',title);assert.equal(info.associatedCountry,country);assert.equal(info.reportedOrigin,null);assert.equal(info.geographicalConfidence,null);assert.equal(info.visualizationType,'incident-only');assert.equal(JSON.stringify(event),before);
 }
 const unknown=classifyStrikeIntelligence({...base,title:'Iran-backed Houthis report missile attacks on Saudi Arabia'});assert.equal(unknown.reportedOrigin,null);
 const regional=classifyStrikeIntelligence({...base,reported_origin_country:'Yemen',origin_location_precision:'REGIONAL'});assert.equal(regional.originStatus,'Reported');assert.equal(regional.reportedOrigin,null);assert.equal(regional.associatedCountry,null);assert.equal(regional.sources[0].url,base.source_url);
 const known=classifyStrikeIntelligence({...base,title:'Missile struck target',reported_origin:{lat:24,lon:41},geographical_confidence:.8});assert.equal(known.originStatus,'Reported');assert.equal(known.geographicalConfidence,.8);assert.equal(known.visualizationType,'reported-endpoint-relationship');
});
test('debris and interceptions do not become direct strike trajectories even with origin fields',()=>{
 for(const [title,expected]of [['Intercepted missile debris hit a building','Reported debris incident'],['Drone intercepted over city','Reported drone interception'],['Missile intercepted at sea','Reported missile interception'],['Unconfirmed missile strike','Unconfirmed strike report'],['Explosion heard, cause unidentified','Reported explosion — cause unidentified']]){
  const info=classifyStrikeIntelligence({...base,weapon_type:'unknown',title,reported_origin:{lat:24,lon:41}});assert.equal(info.incidentType,expected);assert.equal(info.visualizationType,'incident-only');
 }
 const info=classifyEventReplay({...base,title:'Cruise missile attack',original_source_content:'Authorities say fragments of an intercepted missile caused the damage.'});assert.equal(info.intelligence.incidentType,'Reported debris incident');
});
test('replay information tooltip supports focus, touch, dismissal and viewport clamping without layout flow',()=>{
 const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-event-replay.js',import.meta.url),'utf8'),{parse}=createRequire(import.meta.url)('@babel/parser'),ast=parse(source,{sourceType:'module'}),fn=ast.program.body.find(n=>n.declaration?.id?.name==='mountReplayInformation').declaration;
 class Element{constructor(){this.children=[];this.style={};this.events={};this.attrs={};}append(...v){this.children.push(...v);}setAttribute(k,v){this.attrs[k]=v;}addEventListener(k,f){this.events[k]=f;}getBoundingClientRect(){return this.attrs.role==='tooltip'?{width:250,height:120}:{left:290,top:440,bottom:460};}showPopover(){}hidePopover(){}}
 const context=vm.createContext({document:{activeElement:null,createElement:()=>new Element(),createTextNode:t=>t},window:{innerWidth:320,innerHeight:480}});vm.runInContext(source.slice(fn.start,fn.end),context);const row=new Element();context.mountReplayInformation(row);const [button,tip]=row.children;
 assert.equal(button.children[1],'Illustrative Visualization');assert.match(tip.textContent,/not a verified reconstruction/);assert.match(tip.textContent,/does not establish a ground impact/);assert.equal(tip.attrs.role,'tooltip');
 button.events.focus();assert.equal(tip.style.display,'block');assert.equal(tip.style.left,'62px');assert.equal(tip.style.top,'312px');button.events.blur();assert.equal(tip.style.display,'none');button.events.click();assert.equal(tip.style.display,'block');button.events.keydown({key:'Escape'});assert.equal(tip.style.display,'none');
});

test('explicit launch text preserves country precision and source without geocoding; denials remain unknown',()=>{
 const info=classifyStrikeIntelligence({...base,title:'Missiles launched from Yemen towards Saudi Arabia.'});assert.equal(info.originStatus,'Reported');assert.equal(info.reportedOriginCountry,'YE');assert.equal(info.reportedOrigin,null);assert.equal(info.visualizationType,'incident-only');
 const denied=classifyStrikeIntelligence({...base,title:'Missiles were not launched from Yemen.'});assert.equal(denied.originStatus,'Unknown');assert.equal(denied.reportedOrigin,null);
});
