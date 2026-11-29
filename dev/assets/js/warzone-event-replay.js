import * as Cesium from "cesium";
import { registerAnimationTask, unregisterAnimationTask } from "./warzone-animation-scheduler.js";
import { classifyEventReplay } from "./warzone-event-replay-policy.js";
import { CALIBRATION_PREVIEW_ANCHOR, replayPresentationPoint, replayPresentationAttitude } from "./warzone-replay-geography.js";
import { createReplayOrientation } from './warzone-replay-orientation.js';

export const REPLAY_MODELS = Object.freeze({drone:"Drone-Kamikazi.glb",cruise:"Missile-Tomahawk.glb",missile:"Missile-ICBM.glb"});
export const REPLAY_FIELDS = ["scale","scale-min","scale-max","min-pixel-size","heading","pitch","roll"];
const modelAvailability=new Map();
export async function isReplayModelAvailable(kind) {
    if(!REPLAY_MODELS[kind])return true;
    if(!modelAvailability.has(kind))modelAvailability.set(kind,(async()=>{
        try {
            const response=await fetch(`/assets/images/models/air/${REPLAY_MODELS[kind]}`,{signal:AbortSignal.timeout(10000)});
            if(!response.ok)return false;
            const bytes=new Uint8Array(await response.arrayBuffer());
            return bytes.length>=20&&bytes[0]===103&&bytes[1]===108&&bytes[2]===84&&bytes[3]===70;
        } catch{return false;}
    })());
    const available=await modelAvailability.get(kind);
    if(!available)modelAvailability.delete(kind);
    return available;
}
export function readReplayStyle(kind, overrides = {}) {
    const css=getComputedStyle(document.documentElement);
    const read=(key,fallback)=>{
        const raw=overrides[key] ?? css.getPropertyValue(`--warzone-replay-${key}`).trim();
        const n=parseFloat(raw);return Number.isFinite(n)?n:fallback;
    };
    const style={};
    for(const key of REPLAY_FIELDS) {
        const name=`${kind}-model-${key}`,global=`model-${key}`;
        style[key]=read(name,read(global,key==='scale-max'?1200:key==='min-pixel-size'?24:key==='scale'?1:0));
    }
    style['scale-min']=Math.max(0,style['scale-min']);style['scale-max']=Math.max(style['scale-min'],style['scale-max']);
    style['min-pixel-size']=Math.max(0,style['min-pixel-size']);
    style.scale=Math.max(style['scale-min'],Math.min(style['scale-max'],style.scale));
    for(const [key,fallback]of Object.entries({'line-width':5,'line-opacity':1,'animation-duration':9000,'impact-duration':2200,'impact-scale':1,'impact-opacity':0.4}))style[key]=read(key,fallback);
    for(const key of ['animation-duration','impact-duration']) {
        const raw=String(overrides[key] ?? css.getPropertyValue(`--warzone-replay-${key}`)).trim();
        if (/^[\d.]+s$/.test(raw)) style[key]*=1000;
        style[key]=Math.max(1,style[key]);
    }
    style['line-color']=overrides['line-color'] || css.getPropertyValue('--warzone-replay-line-color').trim();
    for(const [key,fallback] of Object.entries({'label-show':0,'path-base-height':2000,'impact-radius':2500,'impact-border-width':2,'impact-fill-opacity':0.05,'camera-clearance-ft':3000,'line-fade-duration':600}))style[key]=read(key,fallback);
    for(const [key,fallback] of Object.entries({'camera-back-multiplier':2,'camera-right-multiplier':1}))style[key]=read(key,fallback);
    style.labelFont=css.getPropertyValue('--warzone-replay-label-font').trim() || '500 11px Rajdhani, sans-serif';
    return style;
}

// Shared renderer. A country-centre arc is explicitly illustrative, never an observed route.
export function createEventReplay(viewer, key) {
    let entities=[],model,ring,line,rings=[],position,style,kind='neutral',progress=0,last=0,playing=false,synthetic=false,impact=null;
    let overrides={},loop=false,speed=1,showModel=true,showLine=true,showImpact=true;
    let listener=()=>{};
    let route=null,routeSamples=[];
    let trailPositions=[],following=false;
    const releaseCamera=()=>{if(!following)return;following=false;const p=viewer.camera.positionWC.clone(),d=viewer.camera.directionWC.clone(),u=viewer.camera.upWC.clone();viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);viewer.camera.setView({destination:p,orientation:{direction:d,up:u}});};
    const task=`event-replay:${key}`;
    const color=()=>Cesium.Color.fromCssColorString(style['line-color'] || '#ff0753').withAlpha(Math.max(0,Math.min(1,style['line-opacity'])));
    const draw=()=>{
        if(!model) return;
        const elapsed=progress*(style['animation-duration']+style['impact-duration']);
        const flight=route?Math.min(1,elapsed/style['animation-duration']):1;
        const impactProgress=route?Math.max(0,(elapsed-style['animation-duration'])/style['impact-duration']):progress;
        if(route && flight>=1){const height=viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(route.end.lon,route.end.lat));if(Number.isFinite(height))route.endHeight=height;}
        const point=route?replayPresentationPoint(route.start,route.end,flight):{...impact,height:0};
        if(route)point.height+=style['path-base-height']*(1-flight)+route.endHeight*flight;
        position=Cesium.Cartesian3.fromDegrees(point.lon,point.lat,point.height);
        model.position=position;
        const attitude=route?replayPresentationAttitude(route.start,route.end,flight,style['path-base-height'],route.endHeight):{heading:0,pitch:0};
        model.orientation=createReplayOrientation(position,attitude,style,kind);
        if(model.model)Object.assign(model.model,{scale:style.scale,minimumPixelSize:style['min-pixel-size'],maximumScale:style['scale-max']});
        model.show=showModel && (!route || flight<1);
        model.label.show=style['label-show']>=0.5;model.label.font=style.labelFont;
        ring.show=showImpact && (!route || elapsed>=style['animation-duration']);
        const radius=Math.max(1,style['impact-radius']*style['impact-scale']*(0.2+impactProgress));
        if(ring.ellipse){if(!ring.__replayImpactAnchor){ring.ellipse.semiMajorAxis=radius;ring.ellipse.semiMinorAxis=radius;}
            ring.ellipse.material=color().withAlpha(style['impact-fill-opacity']*(1-impactProgress));}
        rings.forEach((item,index)=>{item.show=ring.show;const phase=(impactProgress+index/3)%1;
            if(item.billboard){item.billboard.scale=style['impact-scale']*(0.02+0.18*phase);item.billboard.color=Cesium.Color.WHITE.withAlpha(Math.max(0,Math.min(1,style['impact-opacity']*(1-impactProgress))));}
            const ringRadius=Math.max(1,style['impact-radius']*style['impact-scale']*(0.2+phase));
            if(item.ellipse){if(item.__replayImpactAnchor)item.__replayRadius=ringRadius;else item.ellipse.semiMajorAxis=item.ellipse.semiMinorAxis=ringRadius;item.ellipse.outline=true;item.ellipse.outlineWidth=style['impact-border-width'];item.ellipse.outlineColor=color().withAlpha(style['impact-opacity']*(1-impactProgress));item.ellipse.material=color().withAlpha(style['impact-fill-opacity']*(1-impactProgress));}
            if(item.polyline && item.__replayImpactAnchor){const a=item.__replayImpactAnchor,r=ringRadius,points=[];
                if(item.show){const ground=viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(a.lon,a.lat));if(Number.isFinite(ground)){a.height=ground+20;item.ellipse.height=a.height;}}
                for(let i=0;i<=48;i++){const angle=i*Math.PI/24;points.push(Cesium.Cartesian3.fromDegrees(a.lon+r*Math.cos(angle)/(111320*Math.max(.01,Math.cos(a.lat*Math.PI/180))),a.lat+r*Math.sin(angle)/111320,a.height));}
                item.__replayPositions=points;item.polyline.width=style['impact-border-width'];item.polyline.material=color().withAlpha(style['impact-opacity']*(1-impactProgress));}
        });
        if(line){line.show=showLine;line.polyline.width=style['line-width'];line.polyline.material=color().withAlpha(style['line-opacity']*Math.min(1,elapsed/Math.max(1,style['line-fade-duration'])));trailPositions=[...routeSamples.slice(0,Math.min(80,Math.floor(flight*80)+1)),position];}
        if(following){const offset=viewer.camera.position.clone();viewer.camera.lookAtTransform(Cesium.Transforms.eastNorthUpToFixedFrame(position),offset);}
        viewer.scene.requestRender();
        listener({progress,playing,completed:progress>=1});
    };
    const pause=()=>{playing=false;last=0;unregisterAnimationTask(task);};
    const clear=()=>{pause();releaseCamera();for(const e of entities)viewer.entities.remove(e);entities=[];rings=[];route=null;routeSamples=[];trailPositions=[];model=ring=line=null;progress=0;};
    const play=()=>{
        if(!model)return false;
        if(progress>=1)progress=0;
        playing=true;last=0;
        registerAnimationTask(task,now=>{
            if(!playing)return false;
            // Background suspension must not advance the presentation by hours.
            if(last)progress=Math.min(1,progress+Math.min(100,Math.max(0,now-last))*speed/(style['animation-duration']+style['impact-duration']));
            last=now;draw();
            if(progress>=1){if(loop){progress=0;}else{pause();return false;}}
            return true;
        });return true;
    };
    const load=(nextKind,point,{preview=false,origin=null}={})=>{
        clear();kind=nextKind;impact=point;synthetic=preview;style=readReplayStyle(kind,overrides);
        const target=preview?{lon:CALIBRATION_PREVIEW_ANCHOR.lon+0.2,lat:CALIBRATION_PREVIEW_ANCHOR.lat}:point;
        route=preview?{start:CALIBRATION_PREVIEW_ANCHOR,end:target}:origin?{start:origin,end:target}:null;
        if(route){const height=viewer.scene.globe?.getHeight?.(Cesium.Cartographic.fromDegrees(target.lon,target.lat));route.endHeight=Number.isFinite(height)?height:0;}
        const anchor=Cesium.Cartesian3.fromDegrees(target.lon,target.lat,0);
        model=viewer.entities.add({id:`${task}:model`,position:anchor,name:preview?'FICTIONAL SYNTHETIC PREVIEW':'Historical event illustration',
            ...(REPLAY_MODELS[kind]?{model:{uri:`/assets/images/models/air/${REPLAY_MODELS[kind]}`}}:{}),
            label:{text:preview?'FICTIONAL SYNTHETIC PREVIEW':origin?'ILLUSTRATIVE COUNTRY CENTRE — ACTUAL LAUNCH SITE / TRAJECTORY UNKNOWN':'HISTORICAL ILLUSTRATION — NO OBSERVED TRAJECTORY',pixelOffset:new Cesium.Cartesian2(0,35)}});
        rings=viewer.__warzone?.createReplayImpactRings?.(target.lon,target.lat)||[];
        ring=rings[0]||viewer.entities.add({id:`${task}:impact`,position:anchor,ellipse:{semiMajorAxis:1,semiMinorAxis:1,material:color()}});
        entities=[model,...(rings.length?rings:[ring])];
        if(route){for(let i=0;i<=80;i++){const p=replayPresentationPoint(route.start,route.end,i/80);routeSamples.push(Cesium.Cartesian3.fromDegrees(p.lon,p.lat,p.height+style['path-base-height']*(1-i/80)+route.endHeight*i/80));}
            line=viewer.entities.add({id:`${task}:line`,polyline:{positions:new Cesium.CallbackProperty(()=>trailPositions,false),width:style['line-width'],material:color(),clampToGround:false}});entities.push(line);}
        draw();
    };
    const refresh=()=>{style=readReplayStyle(kind,overrides);draw();};
    const visibility=()=>{last=0;};
    window.addEventListener('resize',refresh);
    document.addEventListener('visibilitychange',visibility);
    const observer=new MutationObserver(()=>{if(model)refresh();});
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['style','class']});
    return {load,play,pause,clear,restart(){progress=0;draw();play();},stop(){pause();progress=0;draw();},seek(value){progress=Math.max(0,Math.min(1,Number(value)||0));last=0;draw();},
        frame(){
            if(!position)return;
            viewer.camera.cancelFlight?.();
            const clearance=Math.max(2000,Math.min(4000,style['camera-clearance-ft']))*.3048;
            const flight=Math.min(1,progress*(style['animation-duration']+style['impact-duration'])/style['animation-duration']);
            const heading=route?replayPresentationAttitude(route.start,route.end,flight,style['path-base-height'],route.endHeight).heading*Math.PI/180:0;
            const back=clearance*style['camera-back-multiplier'],right=clearance*style['camera-right-multiplier'];
            // ENU offset: behind and to the right of travel, independent of GLB calibration.
            viewer.camera.lookAt(position,new Cesium.Cartesian3(right*Math.cos(heading)-back*Math.sin(heading),-right*Math.sin(heading)-back*Math.cos(heading),clearance));
            following=true;
        },
        configure(values={}){overrides={...values};refresh();},
        presentation(options={}){loop=options.loop??loop;const n=Number(options.speed??speed);if(Number.isFinite(n))speed=Math.max(0.01,n);showModel=options.model??showModel;showLine=options.line??showLine;showImpact=options.impact??showImpact;draw();},
        getState(){return {progress,playing,kind,synthetic};},
        subscribe(callback){listener=callback || (()=>{});},
        dispose(){clear();observer.disconnect();window.removeEventListener('resize',refresh);document.removeEventListener('visibilitychange',visibility);}};
}

let historical;
let playGeneration=0,activeEventId='';
const controls=new WeakMap();
export function mountEventReplayAction(host,event,{compact=false}={}) {
    if(!host)return;
    const previous=controls.get(host);previous?.remove();
    if(Number(event.clusterCount)>1){controls.delete(host);return null;}
    if(event.clusterEvents?.length===1)event=event.clusterEvents[0];
    const info=classifyEventReplay(event);
    if(!info.eligible){controls.delete(host);return;}
    const row=document.createElement('div');row.className='wz-event-replay';
    host.hidden=false;
    const status=document.createElement('small');status.textContent=info.classification;
    const button=document.createElement('button');button.type='button';
    button.className=compact?'static-icon wzhs-event-replay':'btn-primary';
    button.title=`Play Event Replay — ${info.classification}`;
    button.setAttribute('aria-label','Play Event Replay');
    const icon=document.createElement('span');icon.className='stratops-ico-next-1';icon.setAttribute('aria-hidden','true');
    button.append(icon);
    if(!compact)button.append(document.createTextNode(info.available?' Play Event Replay':' Event Replay Summary'));
    status.hidden=compact;
    if(compact){row.addEventListener('click',e=>e.stopPropagation());row.addEventListener('keydown',e=>e.stopPropagation());}
    row.append(button,status);
    const actions=['Pause','Resume','Stop','Replay'];
    const buttons=actions.map(label=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.hidden=true;row.append(b);return b;});
    button.addEventListener('click',async()=>{
        const generation=++playGeneration;
        status.textContent=`${info.classification} | ${info.date} | ${info.verification} | Reported origin: ${info.originRegion || 'Unknown'} | Responsible party: ${info.responsibleParty || 'Unknown'}`;
        if(!info.available)return;
        if(!await isReplayModelAvailable(info.kind)){status.textContent+=' | Model unavailable; summary retained.';return;}
        if(generation!==playGeneration||!row.isConnected)return;
        const viewer=window.__warzoneViewer;if(!viewer)return;
        let origin=null;
        if(info.illustrativeCountry){
            try{origin=await viewer.__warzone?.getReplayCountryAnchor?.(info.illustrativeCountry.country);}catch{}
            if(generation!==playGeneration||!row.isConnected)return;
            status.textContent+=origin?` | Illustrative country anchor: ${origin.name}; ${info.illustrativeCountry.basis}`:' | Country anchor unavailable; impact-only illustration';
        }
        historical ||= createEventReplay(viewer,'historical');
        historical.load(info.kind,info.impact,{origin});historical.play();
        activeEventId=info.id;
        historical.subscribe(state=>{if(state.completed)status.textContent=`Complete — ${info.classification}`;});
        // Keep active operational tracking and its camera untouched.
        if(!viewer.trackedEntity){
            const {getAssetFocusController}=await import('./warzone-asset-focus-controller.js');
            if(generation!==playGeneration||!row.isConnected)return;
            if(!getAssetFocusController().getState().assetId)historical.frame();
        }
        buttons.forEach(b=>b.hidden=compact);
    });
    buttons.forEach((b,i)=>b.addEventListener('click',()=>{if(activeEventId===info.id)historical?.[['pause','play','stop','restart'][i]]();}));
    host.append(row);controls.set(host,row);
    return row;
}
globalThis.window?.addEventListener?.('pagehide',()=>{playGeneration++;historical?.dispose();historical=null;});
