import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {classifyEventReplay} from '../../../dev/assets/js/warzone-event-replay-policy.js';
import {CALIBRATION_PREVIEW_ANCHOR,replayPresentationPoint,replayPresentationAttitude} from '../../../dev/assets/js/warzone-replay-geography.js';
import {cleanReportMarkupFragments} from '../../../dev/assets/js/warzone-report-text.js';
import {strikeArcHeight,strikeArcDistance} from '../../../dev/assets/js/warzone-strike-arc-profile.js';
const {parse}=createRequire(import.meta.url)('@babel/parser');
const event={id:'one',weapon_type:'cruise_missile',occurred_at:'2026-01-01T00:00:00Z',source_url:'https://example.org/report',lat:25,lon:40,location_precision:'LOCAL'};
test('replay evidence retains unknown origins and disputed attribution independently',()=>{
    const result=classifyEventReplay({...event,verification_state:'DISPUTED'});
    assert.equal(result.kind,'cruise');assert.equal(result.available,true);assert.equal(result.verification,'DISPUTED');
    assert.equal(result.originRegion,null);assert.equal(result.responsibleParty,null);
    assert.match(result.classification,/no observed trajectory/);
});
test('ordinary explosions, artillery, future/undated or unsourced reports do not become aerial replay events',()=>{
    for(const patch of [{weapon_type:'explosion'},{weapon_type:'artillery'},{occurred_at:null},{occurred_at:'2100-01-01'},{source_url:null},{is_simulation:true}])assert.equal(classifyEventReplay({...event,...patch}).eligible,false,JSON.stringify(patch));
});
test('reported border and airspace incidents can use the popup area mode without enabling an aerial replay',()=>{
    const report = {...event, weapon_type:null, category:'recon', title:'A reported airspace violation near a city'};
    assert.equal(classifyEventReplay(report).eligible,false);
    const illustration=classifyEventReplay(report,Date.now(),{allowIncidentArea:true});
    assert.equal(illustration.kind,'neutral');assert.equal(illustration.available,true);
    assert.equal(illustration.reportedOrigin,null);
});
test('missing, synthetic and regional coordinates yield summaries without guessed positions',()=>{
    for(const patch of [{lat:null},{lon:undefined},{location_precision:'REGIONAL'},{location_method:'country_centroid'},{location_method:'synthetic'}]){
        const info=classifyEventReplay({...event,...patch});assert.equal(info.available,false,JSON.stringify(patch));assert.equal(info.impact,null);
    }
});
function harness(){
    const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-event-replay.js',import.meta.url),'utf8'),ast=parse(source,{sourceType:'module'});
    const tasks=new Map(),entities=new Set(),listeners=new Set();let next=0,reads=0;
    const css={'--warzone-replay-model-scale':'2','--warzone-replay-model-scale-min':'0.1','--warzone-replay-model-scale-max':'20','--warzone-replay-model-min-pixel-size':'24','--warzone-replay-line-color':'#ff0753','--warzone-replay-animation-duration':'1s','--warzone-replay-impact-duration':'1ms'};
    const observer={observe(){},disconnect(){listeners.delete(observer);}};
    const color={withAlpha(alpha){return {alpha,withAlpha:this.withAlpha};}};
    const context=vm.createContext({strikeArcHeight,strikeArcDistance,createReplayOrientation:()=>({}),CALIBRATION_PREVIEW_ANCHOR,replayPresentationPoint,replayPresentationAttitude,REPLAY_MODELS:{drone:'Drone-Kamikazi.glb',cruise:'Missile-Tomahawk.glb',missile:'Missile-ICBM.glb'},REPLAY_FIELDS:['scale','scale-min','scale-max','min-pixel-size','heading','pitch','roll'],
        document:{documentElement:{},addEventListener:(k,f)=>listeners.add(f),removeEventListener:(k,f)=>listeners.delete(f)},window:{addEventListener:(k,f)=>listeners.add(f),removeEventListener:(k,f)=>listeners.delete(f)},
        MutationObserver:function(){listeners.add(observer);return observer;},getComputedStyle:()=>{reads++;return{getPropertyValue:k=>css[k]||''};},
        registerAnimationTask:(key,callback)=>tasks.set(key,callback),unregisterAnimationTask:key=>tasks.delete(key),
        Cesium:{BoundingSphere:class{constructor(center,radius){Object.assign(this,{center,radius});}},HeadingPitchRange:class{constructor(heading,pitch,range){Object.assign(this,{heading,pitch,range});}},Cartographic:{fromDegrees:(lon,lat)=>({lon,lat})},CallbackProperty:class{constructor(callback){this.getValue=callback;}},Cartesian3:class {constructor(x,y,z){Object.assign(this,{x,y,z});}static fromDegrees(lon,lat,height){return {lon,lat,height};}},Cartesian2:class{},Math:{toRadians:n=>n*Math.PI/180},HeadingPitchRoll:class{},Matrix4:{IDENTITY:{}},Transforms:{eastNorthUpToFixedFrame:p=>p,headingPitchRollQuaternion:(p,h)=>({p,h})},Color:{WHITE:color,fromCssColorString:()=>color}}});
    for(const name of ['readReplayStyle','createEventReplay']){const n=ast.program.body.find(n=>n.declaration?.id?.name===name).declaration;vm.runInContext(source.slice(n.start,n.end),context);}
    const viewer={scene:{requestRender(){}},entities:{add:e=>{e.number=++next;entities.add(e);return e;},remove:e=>entities.delete(e)}};
    const replay=context.createEventReplay(viewer,'test');return{replay,viewer,tasks,entities,listeners,css,reads:()=>reads,tick:now=>{for(const cb of [...tasks.values()])cb(now);}};
}
test('pause/resume/seek and property edits retain the same visible model and exact progress',()=>{
    const h=harness();h.replay.load('drone',null,{preview:true});h.replay.play();h.tick(100);h.tick(200);h.replay.pause();
    const before=h.replay.getState().progress,model=[...h.entities][0],count=h.entities.size;
    h.tick(10000);assert.equal(h.replay.getState().progress,before);
    h.replay.configure({'drone-model-scale':7,'drone-model-heading':45});assert.equal(model.model.scale,7);assert.equal(h.entities.size,count);
    h.replay.play();h.tick(20000);assert.equal(h.replay.getState().progress,before);h.tick(20100);assert.ok(h.replay.getState().progress>before);
    h.replay.pause();h.replay.seek(0.6);assert.equal(h.replay.getState().progress,0.6);assert.equal([...h.entities][0],model);
    h.replay.stop();assert.equal(h.replay.getState().progress,0);assert.equal(h.tasks.size,0);h.replay.dispose();assert.equal(h.entities.size,0);assert.equal(h.listeners.size,0);
});
test('historical illustrations create no path, duplicate starts reuse one scheduler task and CSS is not read per frame',()=>{
    const h=harness();h.replay.load('cruise',{lon:40,lat:25});assert.equal(h.entities.size,2);assert.ok([...h.entities].every(e=>!e.polyline));
    h.replay.play();h.replay.play();assert.equal(h.tasks.size,1);const reads=h.reads();for(let i=0;i<30;i++)h.tick(i*100);assert.equal(h.reads(),reads);assert.equal(h.tasks.size,0);
    h.replay.load('drone',null,{preview:true});assert.equal(h.entities.size,3);h.replay.clear();assert.equal(h.entities.size,0);
});
test('all existing responsive roots contain the complete replay controls',()=>{
    const css=createRequire(import.meta.url)('postcss').parse(fs.readFileSync(new URL('../../../dev/assets/css/root.css',import.meta.url),'utf8'));let count=0;
    const inherited=new Set(css.nodes.filter(n=>n.selector===':root').flatMap(n=>n.nodes.map(d=>d.prop)));
    css.walkAtRules('media',m=>{count++;const root=m.nodes.find(n=>n.selector===':root'),available=new Set([...inherited,...root.nodes.map(n=>n.prop)]);
        for(const field of ['animation-duration','impact-duration','camera-distance','impact-camera-distance','post-camera-transition-duration','auto-camera-restore'])assert.ok(available.has('--warzone-replay-'+field));});assert.equal(count,5);
});
test('production impact-ring factory is reused and all its entities are owned and cleaned',()=>{
    const h=harness();let calls=0;
    h.viewer.__warzone={createReplayImpactRings(lon,lat){calls++;assert.equal(lon,40);assert.equal(lat,25);return [0,1,2].map(()=>h.viewer.entities.add({billboard:{}}));}};
    h.replay.load('cruise',{lon:40,lat:25});assert.equal(calls,1);assert.equal(h.entities.size,4);
    h.replay.seek(0.5);assert.ok([...h.entities].filter(e=>e.billboard).every(e=>e.billboard.scale>0));
    h.replay.clear();assert.equal(h.entities.size,0);
});
test('Kuwait report text supplies a drone replay and an explicitly illustrative Iran anchor',()=>{
    const report={...event,weapon_type:'unknown',category:'strike',title:'2 Italians killed after Iranian suicide drones intercepted in Kuwait',summary:'KPC headquarters hit by an Iranian unmanned aerial vehicle attack in Kuwait City.'};
    const info=classifyEventReplay(report);
    assert.equal(info.eligible,true);assert.equal(info.kind,'drone');assert.equal(info.illustrativeCountry.country,'IR');
    assert.equal(info.originRegion,null);assert.equal(info.responsibleParty,null);assert.equal(info.reportedOrigin,null);assert.match(info.classification,/no observed trajectory/);
    const unknown=classifyEventReplay({...report,title:'Drone intercepted in Kuwait',summary:'A drone hit a building in Kuwait.'});
    assert.equal(unknown.illustrativeCountry,null);
    const missile=classifyEventReplay({...report,title:'Iranian missile hit in Kuwait',summary:''});
    assert.equal(missile.kind,'missile');assert.equal(missile.illustrativeCountry.country,'IR');
});
test('a labelled country-centre arc starts at its illustrative anchor and ends on the selected event with an attached trail',()=>{
    const h=harness(),origin={lon:54.931495,lat:32.166225},impact={lon:47.98,lat:29.37};
    h.replay.load('drone',impact,{origin});
    const model=[...h.entities].find(e=>e.model),line=[...h.entities].find(e=>e.polyline);
    assert.ok(line);assert.ok(Math.abs(model.position.lon-origin.lon)<1e-9);assert.equal(model.position.lat,origin.lat);
    assert.match(model.label.text,/UNKNOWN/);
    h.replay.seek(0.5);assert.ok(model.position.height>0);assert.deepEqual(line.polyline.positions.getValue().at(-1),model.position);
    h.replay.seek(1);assert.ok(Math.abs(model.position.lon-impact.lon)<1e-9);assert.equal(model.position.lat,impact.lat);
    h.replay.clear();assert.equal(h.entities.size,0);
});
test('all calibration grid slots and synthetic strike positions are inland Saudi Arabia',()=>{
    const world=JSON.parse(fs.readFileSync(new URL('../../../dev/assets/data/ne_110m_admin_0_countries.geojson',import.meta.url),'utf8'));
    const country=world.features.find(f=>f.properties.ADM0_A3==='SAU');
    function inRing(lon,lat,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){
        const [xi,yi]=ring[i],[xj,yj]=ring[j];if((yi>lat)!==(yj>lat)&&lon<(xj-xi)*(lat-yi)/(yj-yi)+xi)inside=!inside;
    }return inside;}
    const polygons=country.geometry.type==='Polygon'?[country.geometry.coordinates]:country.geometry.coordinates;
    const inland=(lon,lat)=>polygons.some(rings=>inRing(lon,lat,rings[0])&&!rings.slice(1).some(r=>inRing(lon,lat,r)));
    for(let i=0;i<64;i++)assert.equal(inland(CALIBRATION_PREVIEW_ANCHOR.lon+(i%8)*.012,CALIBRATION_PREVIEW_ANCHOR.lat+Math.floor(i/8)*.012),true);
    for(let i=0;i<=80;i++){const p=replayPresentationPoint(CALIBRATION_PREVIEW_ANCHOR,{lon:CALIBRATION_PREVIEW_ANCHOR.lon+.2,lat:CALIBRATION_PREVIEW_ANCHOR.lat},i/80);assert.equal(inland(p.lon,p.lat),true);}
});
test('popup and compact hotspot Play actions select the exact report and keep an active tracking camera',async()=>{
    class Element {
        constructor(tag){this.tagName=tag;this.children=[];this.events={};this.isConnected=true;this.hidden=false;}
        append(...items){for(const item of items){this.children.push(item);if(typeof item==='object')item.parentNode=this;}}
        setAttribute(key,value){this[key]=value;}
        addEventListener(key,callback){this.events[key]=callback;}
        remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(c=>c!==this);this.parentNode=null;}
    }
    const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-event-replay.js',import.meta.url),'utf8');
    const ast=parse(source,{sourceType:'module'}),node=ast.program.body.find(n=>n.declaration?.id?.name==='mountEventReplayAction').declaration;
    const loads=[],order=[],anchor={country:'IR',name:'Iran',lon:54.931495,lat:32.166225};let assetChecks=0;
    const viewer={trackedEntity:{id:'live-aircraft'},__warzone:{getReplayCountryAnchor:async country=>{assert.equal(country,'IR');return anchor;}}};
    const context=vm.createContext({classifyEventReplay,readEventLocation:event=>event.metadata?.event_location||{},isUnsafeLocationMethod:()=>false,REGIONS:[{id:'middle_east',label:'Middle East & Gulf',bounds:{minLat:12,maxLat:42,minLon:28,maxLon:65}}],isRegionTransitionInFlight:()=>false,controls:new WeakMap(),playGeneration:0,activeEventId:'',historical:null,
        document:{createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text}),dispatchEvent(){}},CustomEvent:class{},finishHistoricalReplay(){context.activeEventId='';},window:{__warzoneViewer:viewer},
        getAssetFocusController:()=>({getState:()=>({assetId:''})}),mountReplayInformation(){},getComputedStyle:()=>({getPropertyValue:()=>''}),isReplayModelAvailable:async()=>{assetChecks++;return true;},createEventReplay:()=>({load:(...args)=>loads.push(args),frame(){order.push('frame');},play(){order.push('play');},presentation(){},subscribe(){}})});
    vm.runInContext(source.slice(node.start,node.end),context);
    const report={...event,id:'kuwait-selected',weapon_type:'unknown',category:'strike',title:'Iranian suicide drones intercepted in Kuwait',lat:29.37,lon:47.98};
    for(const compact of [false,true]){
        const host=new Element('div');host.hidden=true;
        const row=context.mountEventReplayAction(host,report,{compact}),button=row.children[0];
        assert.equal(host.hidden,false);assert.equal(button['aria-label'],'Visualize Event');assert.ok(button.children.some(child=>/\bstratops-ico-next-1\b/.test(child.className)));
        await button.events.click();
        assert.equal(loads.at(-1)[0],'neutral');assert.deepEqual({...loads.at(-1)[1]},{lon:47.98,lat:29.37});assert.equal(loads.at(-1)[2].effect,'reported-area');assert.equal(loads.at(-1)[2].origin,undefined);
        assert.equal(row.children.filter(child=>child.tagName==='button').length,1);
        context.mountEventReplayAction(host,report,{compact});assert.equal(host.children.length,1);
    }
    const group=new Element('div');assert.equal(context.mountEventReplayAction(group,{...report,clusterCount:2}),null);assert.equal(group.children.length,0);
    assert.equal(assetChecks,0,'unknown trajectories do not load unrelated flight models');
    viewer.trackedEntity=null;order.length=0;const host=new Element('div'),row=context.mountEventReplayAction(host,report);
    await row.children[0].events.click();assert.deepEqual(order,['frame','play'],'framing is synchronous before playback, with no late controller import');
    const unlocated={...report,lat:null,lon:null,metadata:{event_location:{precision:'REGIONAL',event_region:'Middle East'}}};
    context.mountEventReplayAction(new Element('div'),unlocated).children[0].events.click();
    assert.equal(loads.at(-1)[1],null);assert.equal(loads.at(-1)[2].bounds.minLat,12);
});
test('report text cannot override a specific structured weapon or infer launch country from a destination/manufacturer',()=>{
    assert.equal(classifyEventReplay({...event,title:'Iranian suicide drones intercepted in Kuwait'}).kind,'cruise');
    for(const title of ['Missile hit in Kuwait','Iranian-made drones struck a building','Cruise missile factory opens in Iran']){
        const info=classifyEventReplay({...event,title,weapon_type:'unknown',category:'news'});
        assert.equal(info.illustrativeCountry,null,title);
    }
});
test('orphaned source/style fragments are removed without removing the report caption',()=>{
    const text=cleanReportMarkupFragments('src " view of damage after Kuwait Petroleum Corporation was hit by an Iranian UAV attack. Stringer - Anadolu Agency " style "margin-bottom: 15px;" 0 "float:left"');
    assert.match(text,/Kuwait Petroleum/);assert.doesNotMatch(text,/\bsrc\b|\bstyle\b|margin-bottom|float:left/);
});
test('repeated strike playback keeps the trail behind the model and starts impact only after arrival',()=>{
    const h=harness();h.replay.load('drone',null,{preview:true});
    const model=[...h.entities].find(e=>e.model),line=[...h.entities].find(e=>e.polyline),ring=[...h.entities].find(e=>e.ellipse);
    for(let i=0;i<6;i++){
        h.replay.restart();h.tick(100);h.tick(200);assert.equal(h.tasks.size,1);
        h.replay.seek(.3);assert.equal(ring.show,false);assert.equal(model.label.show,false);
        assert.equal(line.polyline.positions.getValue().at(-1),model.position);assert.ok(line.polyline.positions.getValue().length<81);
        h.replay.seek(.9999);assert.equal(ring.show,true);h.replay.stop();assert.equal(h.tasks.size,0);assert.equal(model.show,true);
    }
});
test('path attitude follows ascent and descent while trail positions remain dynamic',()=>{
    const start={lon:45.9,lat:24.15},end={lon:46.1,lat:24.15};
    assert.ok(replayPresentationAttitude(start,end,.2,2000).pitch>0);
    assert.ok(replayPresentationAttitude(start,end,.8,2000).pitch<0);
    assert.ok(Math.abs(replayPresentationAttitude(start,end,.5).heading-90)<.01);
    const h=harness();h.replay.load('drone',null,{preview:true});
    const line=[...h.entities].find(e=>e.polyline),property=line.polyline.positions;
    h.replay.seek(.2);const before=property.getValue().length;h.replay.seek(.4);
    assert.equal(line.polyline.positions,property);assert.ok(property.getValue().length>before);
});
test('replay camera follows above the model, retains user offset changes, and releases on clear',()=>{
    const h=harness(),targets=[],frames=[];let released=0;
    let zoomOffset={z:900};
    h.viewer.camera={position:{clone:()=>({...zoomOffset})},positionWC:{clone:()=>({})},directionWC:{clone:()=>({})},upWC:{clone:()=>({})},
        lookAt:(p,offset)=>targets.push({p,offset}),lookAtTransform:(p,offset)=>frames.push({p,offset}),setView:()=>released++};
    h.replay.load('drone',null,{preview:true});h.replay.frame();
    assert.equal(targets.length,1);assert.ok(targets[0].offset.z>=2000*.3048&&targets[0].offset.z<=4000*.3048);
    assert.ok(targets[0].offset.x<0,'eastbound replay camera is behind the model');
    assert.ok(targets[0].offset.y<0,'eastbound replay camera is to the model right');
    h.replay.seek(.4);zoomOffset={z:1500};h.replay.seek(1);assert.equal(targets.length,1);assert.ok(frames.length>=2);
    assert.equal(frames.at(-1).offset.z,1500);
    assert.ok(Math.abs(frames.at(-1).p.lon-(CALIBRATION_PREVIEW_ANCHOR.lon+.2))<1e-9);
    h.replay.clear();assert.equal(released,1);
});

test('strike chase framing stays rear-right for every compass direction and respects CSS distances',()=>{
    for(const [lon,lat] of [[40,26],[41,25],[40,24],[39,25]]){
        const h=harness();let offset;
        h.css['--warzone-replay-camera-back-multiplier']='3';
        h.css['--warzone-replay-camera-right-multiplier']='1.5';
        h.viewer.camera={lookAt:(p,value)=>{offset=value;}};
        h.replay.load('cruise',{lon,lat},{origin:{lon:40,lat:25}});h.replay.frame();
        const heading=replayPresentationAttitude({lon:40,lat:25},{lon,lat},0).heading*Math.PI/180;
        const forward=offset.x*Math.sin(heading)+offset.y*Math.cos(heading);
        const right=offset.x*Math.cos(heading)-offset.y*Math.sin(heading);
        assert.ok(Math.abs(forward+offset.z*3)<1e-6);
        assert.ok(Math.abs(right-offset.z*1.5)<1e-6);
        assert.ok(Math.atan2(offset.z,Math.hypot(offset.x,offset.y))<Math.PI/6,'shallow chase angle');
    }
});
test('launch trail fades in and impact ring callback properties remain dynamic while visible',()=>{
    const h=harness();h.css['--warzone-replay-impact-duration']='1000ms';
    h.viewer.__warzone={createReplayImpactRings(lon,lat){return [0,1,2].map(()=>{
        const ring={__replayImpactAnchor:{lon,lat,height:20},ellipse:{},polyline:{}};
        ring.ellipse.semiMajorAxis={getValue:()=>ring.__replayRadius};ring.ellipse.semiMinorAxis=ring.ellipse.semiMajorAxis;
        ring.polyline.positions={getValue:()=>ring.__replayPositions || []};return h.viewer.entities.add(ring);
    });}};
    h.replay.load('drone',null,{preview:true});const line=[...h.entities].find(e=>e.id?.endsWith(':line'));
    assert.equal(line.polyline.material.alpha,0);h.replay.seek(.1);assert.ok(line.polyline.material.alpha>0&&line.polyline.material.alpha<1);
    const ring=[...h.entities].find(e=>e.__replayImpactAnchor),positions=ring.polyline.positions,radius=ring.ellipse.semiMajorAxis;
    h.replay.seek(.6);assert.equal(ring.show,true);assert.ok(ring.polyline.material.alpha>0);assert.equal(positions.getValue().length,49);
    h.replay.seek(.7);assert.equal(ring.polyline.positions,positions);assert.equal(ring.ellipse.semiMajorAxis,radius);assert.ok(radius.getValue()>1);
});

test('GPU model readiness holds the flight clock and arrival still plays after the model hides',()=>{
 const h=harness();h.replay.load('missile',null,{preview:true});const model=[...h.entities].find(e=>e.model),primitive={id:model,ready:false};
 h.viewer.scene.primitives={length:1,get:()=>primitive};h.replay.play();h.tick(100);h.tick(20000);assert.equal(h.replay.getState().progress,0);
 primitive.ready=true;h.tick(20100);h.tick(20200);assert.ok(h.replay.getState().progress>0);assert.ok(h.replay.getState().progress<.2);
 h.replay.seek(.9999);h.viewer.scene.primitives.length=0;h.tick(20300);h.tick(20400);assert.equal(h.replay.getState().playing,false);assert.equal(h.entities.size,0);
 h.replay.play();assert.equal(h.entities.size,3);assert.equal(h.replay.getState().progress,0);h.replay.dispose();
});

test('impact-only camera uses effect bounds and smoothly restores terrain-relative altitude',()=>{
 const h=harness(),flights=[],returns=[];h.viewer.scene.globe={getHeight:()=>400};
 h.viewer.camera={heading:.2,cancelFlight(){},flyToBoundingSphere:(sphere,options)=>flights.push({sphere,options}),flyTo:options=>returns.push(options)};
 h.replay.load('neutral',{lon:40,lat:25});h.replay.frame();assert.equal(flights.length,1);assert.ok(flights[0].options.offset.range>=7500);assert.ok(flights[0].options.duration>0);
 flights[0].options.complete();h.replay.play();for(let i=1;i<30;i++)h.tick(i*100);assert.equal(returns.length,1);assert.equal(returns[0].destination.height,400+2500*.3048);assert.ok(returns[0].duration>0);assert.equal(h.entities.size,0);
});

test('hiding a demonstration model does not hold its trail clock waiting for an invisible primitive',()=>{
 const h=harness();h.replay.load('cruise',null,{preview:true});h.viewer.scene.primitives={length:0,get(){}};h.replay.presentation({model:false});h.replay.play();h.tick(100);h.tick(200);assert.ok(h.replay.getState().progress>0);h.replay.dispose();
});

test('unknown-origin historical playback remains impact-only without an invented model route',()=>{const h=harness();h.replay.load('neutral',{lon:32.62,lat:46.64});assert.ok([...h.entities].every(e=>!e.polyline));h.replay.seek(.5);assert.ok([...h.entities].find(e=>e.ellipse).show);h.replay.dispose();});

function cameraHarness(h){
    const flights=[],returns=[],following=[];
    const snapshot={destination:{x:7000000,y:200,z:300},direction:{x:-1,y:0,z:0},up:{x:0,y:0,z:1}};
    const vector=value=>({...value,clone:()=>({...value})});
    h.viewer.camera={positionWC:vector(snapshot.destination),directionWC:vector(snapshot.direction),upWC:vector(snapshot.up),position:vector({x:1000,y:-2000,z:1000}),
        heading:0,cancelFlight(){},setView(){},lookAt(){},lookAtTransform:(...args)=>following.push(args),
        flyToBoundingSphere:(sphere,options)=>flights.push({sphere,options}),flyTo:options=>returns.push(options)};
    return {flights,returns,snapshot,following};
}

test('demonstration completion restores the configured terrain-relative altitude once and stale framing cannot run afterward',()=>{
    const h=harness(),c=cameraHarness(h),clock={shouldAnimate:false,multiplier:1};h.viewer.clock=clock;
    let complete=0;h.replay.subscribe(s=>{if(s.completed)complete++;});
    h.replay.load('drone',null,{preview:true});h.replay.frame();const delayed=c.flights[0].options.complete;
    h.replay.play();h.tick(100);h.tick(200);assert.equal(h.replay.getState().progress,0);delayed();h.tick(300);h.replay.seek(.9999);h.tick(400);h.tick(500);
    assert.equal(complete,1);assert.equal(c.returns.length,1);assert.equal(c.returns[0].destination.height,762);
    assert.ok(c.returns[0].duration>0);
    const before=c.following.length;delayed();h.replay.frame();h.replay.restoreCamera();assert.equal(c.following.length,before);assert.equal(c.flights.length,2,'initial and arrival only');assert.equal(c.returns.length,1);
    assert.equal(h.tasks.size,0);assert.equal(h.entities.size,0);assert.equal(h.viewer.clock,clock);assert.deepEqual(clock,{shouldAnimate:false,multiplier:1});h.replay.dispose();
});

test('reported interceptions keep a location indicator without a model, trajectory or ground impact',()=>{
    const h=harness();let impacts=0;h.viewer.__warzone={createReplayImpactRings(){impacts++;return [];}};
    h.replay.configure({'impact-duration':1000});h.replay.load('neutral',{lon:40,lat:25},{effect:'reported-location',label:'Reported drone interception'});
    assert.equal(impacts,0);assert.equal(h.entities.size,1);const marker=[...h.entities][0];
    assert.ok(marker.show);assert.ok(marker.label.show);assert.match(marker.label.text,/drone interception/);assert.match(marker.label.text,/altitude unknown/);
    assert.equal(marker.model,undefined);assert.equal(marker.ellipse,undefined);assert.equal(marker.polyline,undefined);
    h.replay.play();h.tick(100);h.tick(200);assert.ok(marker.show);assert.ok(h.replay.getState().progress<1);
    for(let i=3;i<15;i++)h.tick(i*100);assert.equal(h.entities.size,0);assert.equal(h.tasks.size,0);h.replay.dispose();
});

test('all three demonstration types play their full flight before impact and survive pause and background suspension',()=>{
    for(const kind of ['drone','cruise','missile']){
        const h=harness();h.css['--warzone-replay-impact-duration']='1000ms';h.replay.load(kind,null,{preview:true});
        const model=[...h.entities].find(e=>e.model),ring=[...h.entities].find(e=>e.ellipse);
        h.viewer.scene.primitives={length:1,get:()=>({id:model,ready:true})};h.replay.play();h.tick(100);h.tick(200);
        assert.ok(model.show);assert.equal(ring.show,false);const before=h.replay.getState().progress;
        h.replay.pause();h.tick(100000);assert.equal(h.replay.getState().progress,before);h.replay.play();h.tick(100100);assert.equal(h.replay.getState().progress,before);
        for(let i=1;i<8;i++)h.tick(100100+i*100);assert.ok(model.show);assert.equal(ring.show,false);
        [...h.listeners].find(fn=>fn.name==='visibility')();h.tick(9999999);assert.ok(model.show,'resume does not jump to impact');
        for(let i=1;i<15;i++)h.tick(9999999+i*100);assert.equal(h.entities.size,0);assert.equal(h.tasks.size,0);
        h.replay.play();assert.equal(h.entities.size,3);h.replay.dispose();assert.equal(h.entities.size,0);
    }
});

test('location framing retains the existing regional altitude instead of diving into a point',()=>{
    const h=harness(),c=cameraHarness(h);h.viewer.camera.positionCartographic={height:250000};
    h.replay.load('neutral',{lon:40,lat:25},{effect:'reported-location',label:'Reported drone interception'});h.replay.frame();
    assert.ok(c.flights[0].options.offset.range>=250000);h.replay.restoreCamera();assert.deepEqual(c.returns[0].destination,c.snapshot.destination);h.replay.dispose();
});

test('public regional pulse animates, restores its previous view, and removes its temporary geometry', () => {
    const h=harness(), c=cameraHarness(h);
    h.replay.load('neutral', {lon:40,lat:25}, {effect:'reported-area', label:'Reported drone interception'});
    const [area]=h.entities;
    assert.equal(h.entities.size,1);assert.equal(area.point.pixelSize,12);assert.equal(area.model,undefined);assert.equal(area.polyline,undefined);
    assert.match(area.label.text,/Illustrative area/);
    h.replay.frame();assert.ok(c.flights[0].options.offset.range>=90000);
    c.flights[0].options.complete();h.replay.play();h.tick(100);const initial=area.ellipse.material.alpha;
    for(let i=2;i<=13;i++)h.tick(i*100);assert.ok(area.ellipse.material.alpha>initial);
    for(let i=14;i<=26;i++)h.tick(i*100);
    assert.equal(h.entities.size,1);assert.equal(c.returns.length,0);
    for(let i=27;i<=67;i++)h.tick(i*100);
    assert.equal(h.entities.size,0);assert.equal(h.tasks.size,0);assert.equal(c.returns.length,1);assert.deepEqual(c.returns[0].destination,c.snapshot.destination);
});

test('historical completion restores selection only after camera settlement', () => {
    const source = fs.readFileSync(new URL('../../../dev/assets/js/warzone-event-replay.js', import.meta.url), 'utf8');
    const calls = [];
    let settle;
    const context = vm.createContext({ activeEventId: 'incident', playGeneration: 1,
        historical: { restoreCamera(callback) { settle = callback; }, clear() { calls.push('clear'); } },
        document: { dispatchEvent(event) { calls.push(event.detail.id); } },
        CustomEvent: class { constructor(_name, options) { this.detail = options.detail; } },
    });
    vm.runInContext(source.match(/function finishHistoricalReplay\([^]*?\n}/)[0], context);
    context.finishHistoricalReplay('incident');
    assert.deepEqual(calls, ['clear']);
    settle();
    assert.deepEqual(calls, ['clear', 'incident']);
});

test('user camera input or another asset focus yields ownership and prevents a later camera return',()=>{
    for(const target of ['canvas','focus']){
        const h=harness(),c=cameraHarness(h);h.viewer.scene.canvas={};
        h.replay.load('missile',null,{preview:true});h.replay.frame();
        const yieldCamera=[...h.listeners].find(fn=>fn.name==='yieldCamera');assert.ok(yieldCamera);
        yieldCamera(target==='canvas'?{target:h.viewer.scene.canvas}:{detail:{assetId:'live-aircraft'}});
        const before=c.flights.length;h.replay.seek(1);h.replay.restoreCamera();c.flights[0].options.complete();
        assert.equal(c.flights.length,before);assert.equal(c.returns.length,0);h.replay.clear();assert.equal(h.tasks.size,0);h.replay.dispose();assert.equal(h.listeners.size,0);
    }
});

test('failed GPU initialization terminates once without playing an impact and can be retried',()=>{
    const h=harness(),c=cameraHarness(h);let failures=0;h.replay.subscribe(state=>{if(state.failed)failures++;});
    h.viewer.scene.primitives={length:0,get(){}};h.replay.load('cruise',null,{preview:true});h.replay.frame();h.replay.play();
    h.tick(100);h.tick(30100);h.tick(40000);assert.equal(failures,1);assert.equal(h.entities.size,0);assert.equal(h.tasks.size,0);assert.equal(c.returns.length,1);assert.match(h.replay.getState().error,/initialization/);
    h.replay.play();const model=[...h.entities].find(e=>e.model);h.viewer.scene.primitives={length:1,get:()=>({id:model,ready:true})};
    h.tick(50000);h.tick(50100);assert.equal(h.replay.getState().error,null);assert.ok(h.replay.getState().progress>0);h.replay.dispose();
});

test('event popup restoration is independent of arc visibility and cannot reopen a different or dismissed event',()=>{
    const source=fs.readFileSync(new URL('../../../dev/assets/js/essential.js',import.meta.url),'utf8');
    const start=source.indexOf('    let replayPopupDetail=null;'),end=source.indexOf('    document.addEventListener("wz:satellite-imagery-selected"',start);
    assert.ok(start>=0&&end>start);const handlers=new Map(),classes=new Set(),shown=[];
    const context=vm.createContext({activePopupDetail:{id:'report'},popup:{classList:{add:c=>classes.add(c),remove:c=>classes.delete(c)},addEventListener(){}},
        positionPopupNearMarker:position=>shown.push(position),getPopupAnchorScreenPosition:()=>({x:20,y:30}),document:{addEventListener:(name,fn)=>handlers.set(name,fn)}});
    vm.runInContext(source.slice(start,end),context);
    handlers.get('wz:strike-playback-start')({detail:{id:'report',hidePopup:true}});assert.ok(classes.has('wz-strike-popup-faded'));
    handlers.get('wz:strike-playback-finish')({detail:{id:'report'}});assert.equal(classes.has('wz-strike-popup-faded'),false);assert.deepEqual(shown,[{x:20,y:30}]);
    handlers.get('wz:strike-popup-restore')({detail:{id:'report'}});assert.equal(shown.length,1,'duplicate arc restoration does not remount the popup');
    handlers.get('wz:strike-playback-start')({detail:{id:'report',hidePopup:false}});assert.equal(classes.has('wz-strike-popup-faded'),false);
    handlers.get('wz:strike-playback-start')({detail:{id:'report',hidePopup:true}});context.activePopupDetail={id:'another'};
    handlers.get('wz:strike-playback-finish')({detail:{id:'report'}});assert.equal(shown.length,1);
    context.activePopupDetail=null;handlers.get('wz:strike-popup-restore')({detail:{id:'report'}});assert.equal(shown.length,1);
});

test('existing synthetic demonstration GLBs are present and valid binary glTF assets',()=>{
    for(const name of ['Drone-Kamikazi.glb','Missile-Tomahawk.glb','Missile-ICBM.glb']){
        const bytes=fs.readFileSync(new URL('../../../dev/assets/images/models/air/'+name,import.meta.url));
        assert.equal(bytes.subarray(0,4).toString(),'glTF',name);assert.equal(bytes.readUInt32LE(4),2,name);assert.equal(bytes.readUInt32LE(8),bytes.length,name);
    }
});
