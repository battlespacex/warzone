import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {classifyEventReplay} from '../../../dev/assets/js/warzone-event-replay-policy.js';
import {CALIBRATION_PREVIEW_ANCHOR,replayPresentationPoint,replayPresentationAttitude} from '../../../dev/assets/js/warzone-replay-geography.js';
import {cleanReportMarkupFragments} from '../../../dev/assets/js/warzone-report-text.js';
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
    const context=vm.createContext({createReplayOrientation:()=>({}),CALIBRATION_PREVIEW_ANCHOR,replayPresentationPoint,replayPresentationAttitude,REPLAY_MODELS:{drone:'Drone-Kamikazi.glb',cruise:'Missile-Tomahawk.glb',missile:'Missile-ICBM.glb'},REPLAY_FIELDS:['scale','scale-min','scale-max','min-pixel-size','heading','pitch','roll'],
        document:{documentElement:{},addEventListener:(k,f)=>listeners.add(f),removeEventListener:(k,f)=>listeners.delete(f)},window:{addEventListener:(k,f)=>listeners.add(f),removeEventListener:(k,f)=>listeners.delete(f)},
        MutationObserver:function(){listeners.add(observer);return observer;},getComputedStyle:()=>{reads++;return{getPropertyValue:k=>css[k]||''};},
        registerAnimationTask:(key,callback)=>tasks.set(key,callback),unregisterAnimationTask:key=>tasks.delete(key),
        Cesium:{CallbackProperty:class{constructor(callback){this.getValue=callback;}},Cartesian3:class {constructor(x,y,z){Object.assign(this,{x,y,z});}static fromDegrees(lon,lat,height){return {lon,lat,height};}},Cartesian2:class{},Math:{toRadians:n=>n*Math.PI/180},HeadingPitchRoll:class{},Matrix4:{IDENTITY:{}},Transforms:{eastNorthUpToFixedFrame:p=>p,headingPitchRollQuaternion:(p,h)=>({p,h})},Color:{WHITE:color,fromCssColorString:()=>color}}});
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
    css.walkAtRules('media',m=>{count++;const root=m.nodes.find(n=>n.selector===':root');assert.equal(root.nodes.filter(n=>n.prop?.startsWith('--warzone-replay-')).length,35);});assert.equal(count,5);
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
    assert.equal(info.originRegion,null);assert.equal(info.responsibleParty,null);assert.match(info.classification,/unknown/);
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
    const loads=[],anchor={country:'IR',name:'Iran',lon:54.931495,lat:32.166225};
    const viewer={trackedEntity:{id:'live-aircraft'},__warzone:{getReplayCountryAnchor:async country=>{assert.equal(country,'IR');return anchor;}}};
    const context=vm.createContext({classifyEventReplay,controls:new WeakMap(),playGeneration:0,activeEventId:'',historical:null,
        document:{createElement:tag=>new Element(tag),createTextNode:text=>({textContent:text})},window:{__warzoneViewer:viewer},
        isReplayModelAvailable:async()=>true,createEventReplay:()=>({load:(...args)=>loads.push(args),play(){},subscribe(){}})});
    vm.runInContext(source.slice(node.start,node.end),context);
    const report={...event,id:'kuwait-selected',weapon_type:'unknown',category:'strike',title:'Iranian suicide drones intercepted in Kuwait',lat:29.37,lon:47.98};
    for(const compact of [false,true]){
        const host=new Element('div');host.hidden=true;
        const row=context.mountEventReplayAction(host,report,{compact}),button=row.children[0];
        assert.equal(host.hidden,false);assert.equal(button['aria-label'],'Play Event Replay');assert.equal(button.children[0].className,'stratops-ico-next-1');
        await button.events.click();
        assert.equal(loads.at(-1)[0],'drone');assert.deepEqual({...loads.at(-1)[1]},{lon:47.98,lat:29.37});assert.equal(loads.at(-1)[2].origin,anchor);
        context.mountEventReplayAction(host,report,{compact});assert.equal(host.children.length,1);
    }
    const group=new Element('div');assert.equal(context.mountEventReplayAction(group,{...report,clusterCount:2}),null);assert.equal(group.children.length,0);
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
