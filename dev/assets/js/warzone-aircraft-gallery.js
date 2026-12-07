import * as Cesium from 'cesium';
import '../css/warzone-model-tuner.css';
import {getAircraftModelGalleryAssets,getLiveTrackModelDescriptor,getAircraftFocusedModelScaleForTuner,flyToAircraftModelFocus} from './warzone-live-airforce.js';
import {getAssetFocusController} from './warzone-asset-focus-controller.js';
import {openStrikePreviewTuner} from './warzone-strike-preview-tuner.js';
import {readReplayStyle,REPLAY_MODELS,isReplayModelAvailable} from './warzone-event-replay.js';
import {readGlbSizing,applyGlbDistanceSizing} from './warzone-glb-distance-sizing.js';
import {CALIBRATION_PREVIEW_ANCHOR} from './warzone-replay-geography.js';

let root,viewer,entries=[],selected='',focused='',names=false;
let generation=0,spawnPromise=null;
const entities=new Map(),overrides=new Map();
const fields=['scale','scale-min','scale-max','min-pixel-size','focused-size','focused-min-pixel-size','heading','pitch','roll','altitude-offset'];
const modelFields=entry=>fields.filter(field=>field!=='altitude-offset'||entry?.modelCode==='Transport-A400');
const property=(field,entry=definition())=>field==='altitude-offset' ? '--warzone-live-aircraft-model-altitude-offset-transport-a400' : entry?.replayKind ? `--warzone-replay-${entry.replayKind}-model-${field==='focused-size'?'scale':field==='focused-min-pixel-size'?'min-pixel-size':field}` : `--warzone-live-aircraft-model-${({heading:'heading-offset-default',pitch:'pitch-offset-default',roll:'roll-offset-default'})[field] || field}`;
const definition=()=>entries.find(e=>e.modelCode===selected);
function config(entry){
    if(entry.replayKind){const c=readReplayStyle(entry.replayKind);return {...c,'focused-size':c.scale,'focused-min-pixel-size':c['min-pixel-size']};}
    const css=getComputedStyle(document.documentElement),track={model_code:entry.modelCode,__wzModelTunerCategory:entry.category};
    const descriptor=getLiveTrackModelDescriptor(track),read=(field,fallback)=>{
        const n=parseFloat(css.getPropertyValue(property(field,entry)));return Number.isFinite(n)?n:fallback;
    };
    return {scale:descriptor.scale,'scale-min':read('scale-min',0),'scale-max':read('scale-max',descriptor.maximum_scale),'min-pixel-size':descriptor.minimum_pixel_size,
        'focused-size':getAircraftFocusedModelScaleForTuner(entry.category),'focused-min-pixel-size':read('focused-min-pixel-size',descriptor.minimum_pixel_size),
        heading:read('heading',0),pitch:read('pitch',0),roll:read('roll',0),'altitude-offset':entry.modelCode==='Transport-A400'?read('altitude-offset',0):0};
}
function refresh(){
    for(const entry of entries){const entity=entities.get(entry.modelCode);if(!entity)continue;
        const cfg={...config(entry),...overrides.get(entry.modelCode)},isFocused=focused===entry.modelCode;
        if(entry.modelCode==='Transport-A400' && entity.__calibrationBasePosition){
            const anchor=Cesium.Cartographic.fromCartesian(entity.__calibrationBasePosition);
            entity.position.setValue(Cesium.Cartesian3.fromRadians(anchor.longitude,anchor.latitude,anchor.height+cfg['altitude-offset']));
        }
        entity.model.scale=Math.max(cfg['scale-min'],Math.min(cfg['scale-max'],cfg[isFocused?'focused-size':'scale']));
        entity.model.minimumPixelSize=cfg[isFocused?'focused-min-pixel-size':'min-pixel-size'];entity.model.maximumScale=cfg['scale-max'];
        if(!entry.replayKind && Number.isFinite(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--warzone-live-aircraft-model-scale-min')))) {
            const css=getComputedStyle(document.documentElement),local=overrides.get(entry.modelCode)||{};
            const read=(key,fallback)=>{
                const field=key.replace('--warzone-live-aircraft-model-','').replace(new RegExp(`-${entry.category}$`),'');
                const n=Number.parseFloat(local[field]??css.getPropertyValue(key));return Number.isFinite(n)?n:fallback;
            };
            const sizing=readGlbSizing(read,'aircraft',entry.category);
            if(Number.isFinite(local.scale) && !Number.isFinite(local['scale-min']))sizing.farSize=Math.max(.01,local.scale);
            if(isFocused && Number.isFinite(local['focused-size']))sizing.farSize=sizing.nearSize=Math.max(.01,local['focused-size']);
            if(isFocused && Number.isFinite(local['focused-min-pixel-size']))sizing.minimum=Math.max(0,local['focused-min-pixel-size']);
            applyGlbDistanceSizing(entity,sizing,viewer);
        }
        entity.orientation=Cesium.Transforms.headingPitchRollQuaternion(entity.position.getValue(Cesium.JulianDate.now()),new Cesium.HeadingPitchRoll(...['heading','pitch','roll'].map(k=>Cesium.Math.toRadians(cfg[k]))));
        entity.label.show=names;entity.model.silhouetteSize=entry.modelCode===selected?1:0;
        const category=root.querySelector('[data-gallery-category]').value;
        entity.show=(!category||category===entry.category)&&(root.querySelector('[data-gallery-mode]').value!=='individual'||entry.modelCode===selected);
    }
    const entry=definition();if(entry){
        const base=config(entry),override=overrides.get(selected)||{};
        root.querySelector('[data-gallery-path]').textContent=entry.modelUri;
        for(const input of root.querySelectorAll('[data-gallery-field]')){const key=input.dataset.galleryField;input.closest('label').hidden=!modelFields(entry).includes(key);input.value=override[key]??'';input.placeholder=String(base[key]);input.title=`${property(key)} — production ${base[key]}`;}
        root.querySelector('[data-gallery-values]').value=modelFields(entry).map(k=>`${property(k)}: ${base[k]} (override: ${override[k]??'none'})`).join('\n');
    }
    root.querySelector('[data-gallery-viewport]').textContent=`${innerWidth} × ${innerHeight} CSS px — ${innerWidth<=767?'≤767':innerWidth<=1920?'768–1920':innerWidth<=2560?'1921–2560':innerWidth<=3839?'2561–3839':'≥3840'}`;
    viewer.scene.requestRender();
}
function clear(){
    generation++;spawnPromise=null;
    if(focused)getAssetFocusController().exitFocus('gallery-clear');
    focused='';for(const e of entities.values())viewer.entities.remove(e);entities.clear();viewer.scene.requestRender();
}
function spawn(){
    if(entities.size)return;
    if(spawnPromise)return spawnPromise;
    const current=++generation;
    const pending=(async()=>{
    const available=await Promise.all(entries.map(entry=>entry.replayKind?isReplayModelAvailable(entry.replayKind):true));
    if(current!==generation)return;
    entries.forEach((entry,i)=>{if(!available[i])return;const position=Cesium.Cartesian3.fromDegrees(CALIBRATION_PREVIEW_ANCHOR.lon+(i%8)*0.012,CALIBRATION_PREVIEW_ANCHOR.lat+Math.floor(i/8)*0.012,12000);
        const entity=viewer.entities.add({id:`wz-air-gallery-${entry.modelCode}`,name:`SYNTHETIC PREVIEW ${entry.modelCode}`,position,
            model:{uri:entry.modelUri},label:{text:entry.modelCode,pixelOffset:new Cesium.Cartesian2(0,-35)}});if(entry.modelCode==='Transport-A400')entity.__calibrationBasePosition=position;entities.set(entry.modelCode,entity);
    });refresh();
    })().finally(()=>{if(spawnPromise===pending)spawnPromise=null;});
    spawnPromise=pending;return pending;
}
function focus(){
    const entry=definition(),entity=entities.get(selected);if(!entry||!entity)return;
    const controller=getAssetFocusController();
    if(focused)controller.exitFocus('gallery-switch');
    if(!controller.enterFocus({assetType:'aircraft-preview',assetId:entity.id,mode:'preview'}))return;
    focused=selected;controller.registerCleanup(()=>{focused='';refresh();});refresh();
    flyToAircraftModelFocus(viewer,entity.position.getValue(Cesium.JulianDate.now()),{altitudeFt:12000/0.3048,complete:()=>{
        if(focused!==entry.modelCode)return;
        const position=entity.position.getValue(Cesium.JulianDate.now());
        const local=Cesium.Matrix4.multiplyByPoint(Cesium.Matrix4.inverseTransformation(Cesium.Transforms.eastNorthUpToFixedFrame(position),new Cesium.Matrix4()),viewer.camera.positionWC,new Cesium.Cartesian3());
        viewer.camera.lookAt(position,local);
    }});
}
export function openAircraftGallery(target=window.__warzoneViewer){
    if(!target)return;
    if(root){root.hidden=false;refresh();return;}
    viewer=target;entries=[...getAircraftModelGalleryAssets(),...Object.entries(REPLAY_MODELS).map(([replayKind,file])=>({modelCode:file.slice(0,-4),category:'replay',replayKind,modelUri:`/assets/images/models/air/${file}`}))];selected=entries[0].modelCode;
    root=document.createElement('section');root.id='wz-aircraft-tuner';root.className='wz-model-tuner';
    root.innerHTML=`<header class="wz-model-tuner__header"><strong>AIRCRAFT TUNER</strong><button type="button" data-gallery-close>Close</button></header>
        <p>SYNTHETIC MODEL PREVIEWS — not operational assets</p><small data-gallery-viewport></small>
        <select data-gallery-mode><option value="all">All Models</option><option value="individual">Individual Model</option></select>
        <select data-gallery-category><option value="">All Categories</option>${[...new Set(entries.map(e=>e.category))].map(c=>`<option>${c}</option>`).join('')}</select>
        <select data-gallery-model>${entries.map(e=>`<option>${e.modelCode}</option>`).join('')}</select>
        <small data-gallery-path></small><div class="wz-model-tuner__actions">${['Previous','Next','Focus','Unfocus','Reset Camera','Enable Preview','Clear Preview','3D Strike Animation'].map((s,i)=>`<button type="button" data-gallery-action="${i}">${s}</button>`).join('')}</div>
        <label>Show Model Names <input type="checkbox" data-gallery-names></label>
        ${fields.map(field=>`<label class="wz-model-tuner__field"><span>${field}</span><input type="number" step="any" data-gallery-field="${field}"><button type="button" data-gallery-reset="${field}">Reset</button></label>`).join('')}
        <textarea readonly rows="8" data-gallery-values></textarea>
        <div>${['Reset Selected Model','Reset All Overrides','Copy CSS Configuration'].map((s,i)=>`<button type="button" data-gallery-config="${i}">${s}</button>`).join('')}</div>`;
    document.body.append(root);
    root.querySelector('[data-gallery-close]').onclick=()=>root.hidden=true;
    root.querySelector('[data-gallery-model]').onchange=e=>{selected=e.target.value;refresh();};
    root.querySelector('[data-gallery-mode]').onchange=refresh;
    root.querySelector('[data-gallery-category]').onchange=e=>{
        for(const option of root.querySelector('[data-gallery-model]').options)option.hidden=!!e.target.value&&entries.find(x=>x.modelCode===option.value).category!==e.target.value;
        const first=[...root.querySelector('[data-gallery-model]').options].find(o=>!o.hidden);if(first){selected=first.value;root.querySelector('[data-gallery-model]').value=selected;}refresh();
    };
    root.querySelector('[data-gallery-names]').onchange=e=>{names=e.target.checked;refresh();};
    root.querySelectorAll('[data-gallery-action]').forEach(b=>b.onclick=()=>{
        const i=Number(b.dataset.galleryAction);
        if(i<2){selected=entries[(entries.findIndex(e=>e.modelCode===selected)+(i===0?-1:1)+entries.length)%entries.length].modelCode;root.querySelector('[data-gallery-model]').value=selected;refresh();}
        if(i===2)focus();if(i===3){if(focused)getAssetFocusController().exitFocus('gallery-unfocus');focused='';refresh();}
        if(i===4)viewer.flyTo([...entities.values()]);if(i===5)spawn();if(i===6)clear();if(i===7)openStrikePreviewTuner(viewer);
    });
    root.querySelectorAll('[data-gallery-field]').forEach(input=>input.oninput=()=>{const n=Number(input.value);if(!Number.isFinite(n))return;overrides.set(selected,{...overrides.get(selected),[input.dataset.galleryField]:n});refresh();});
    root.querySelectorAll('[data-gallery-reset]').forEach(b=>b.onclick=()=>{const value={...overrides.get(selected)};delete value[b.dataset.galleryReset];overrides.set(selected,value);refresh();});
    root.querySelectorAll('[data-gallery-config]').forEach(b=>b.onclick=()=>{
        const i=Number(b.dataset.galleryConfig);if(i===0)overrides.delete(selected);if(i===1)overrides.clear();
        if(i===2){const value={...config(definition()),...overrides.get(selected)},text=`/* ${selected}: ${innerWidth} CSS px */\n:root {\n${modelFields(definition()).map(f=>`  ${property(f)}: ${value[f]};`).join('\n')}\n}`;root.querySelector('[data-gallery-values]').value=text;navigator.clipboard?.writeText(text).catch(()=>{});return;}refresh();
    });
    const picking=new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    picking.setInputAction(event=>{const picked=viewer.scene.pick(event.position)?.id;const match=entries.find(e=>entities.get(e.modelCode)===picked);if(!match)return;selected=match.modelCode;root.querySelector('[data-gallery-model]').value=selected;refresh();},Cesium.ScreenSpaceEventType.LEFT_CLICK);
    window.addEventListener('resize',refresh);window.addEventListener('pagehide',()=>{clear();picking.destroy();window.removeEventListener('resize',refresh);},{once:true});void spawn().then(()=>viewer.flyTo([...entities.values()]));
}
