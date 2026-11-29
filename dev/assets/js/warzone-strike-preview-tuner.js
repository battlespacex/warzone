import { createEventReplay, readReplayStyle, REPLAY_FIELDS, REPLAY_MODELS, isReplayModelAvailable } from './warzone-event-replay.js';
import {getAssetFocusController} from './warzone-asset-focus-controller.js';

let panel,renderer,selected='drone';
const overrides=new Map();
const values=()=>overrides.get(selected)||{};
const name=field=>`${selected}-model-${field}`;
const presentation=['animation-duration','line-color','line-width','line-opacity','impact-scale','impact-opacity','impact-duration'];
function copyCss(all=false){
    const kinds=all?Object.keys(REPLAY_MODELS):[selected];
    const css=kinds.flatMap(kind=>{
        const style=readReplayStyle(kind,overrides.get(kind)||{});
        return REPLAY_FIELDS.map(field=>`  --warzone-replay-${kind}-model-${field}: ${style[field]};`);
    });
    css.push(...presentation.map(field=>`  --warzone-replay-${field}: ${readReplayStyle(selected,values())[field]};`));
    return `/* Viewport ${window.innerWidth} x ${window.innerHeight} CSS px */\n:root {\n${css.join('\n')}\n}`;
}
function sync(){
    const style=readReplayStyle(selected,values());
    for(const input of panel.querySelectorAll('[data-strike-field]')){
        const field=input.dataset.strikeField;
        input.value=style[REPLAY_FIELDS.includes(field)?field:field];
    }
    panel.querySelector('[data-strike-viewport]').textContent=`${window.innerWidth} × ${window.innerHeight} CSS px — ${window.innerWidth<=767?'≤767':window.innerWidth<=1920?'768–1920':window.innerWidth<=2560?'1921–2560':window.innerWidth<=3839?'2561–3839':'≥3840'}`;
    renderer?.configure(values());
}
export function openStrikePreviewTuner(viewer=window.__warzoneViewer){
    if(!viewer)return;
    if(panel){panel.hidden=false;sync();return;}
    renderer=createEventReplay(viewer,'synthetic-tuner');
    panel=document.createElement('section');panel.className='wz-model-tuner';panel.id='wz-strike-preview-tuner';
    panel.innerHTML=`<header class="wz-model-tuner__header"><strong>3D Strike Animation</strong><button type="button" data-strike-close>Close</button></header>
        <p>FICTIONAL SYNTHETIC PREVIEW — illustrative presentation only</p><small data-strike-viewport></small>
        <select data-strike-kind><option value="drone">Kamikaze Drone</option><option value="cruise">Cruise Missile</option><option value="missile">Missile</option></select>
        <div class="wz-model-tuner__actions">${['Play','Pause','Restart','Stop'].map(a=>`<button type="button" data-strike-action="${a.toLowerCase()}">${a}</button>`).join('')}</div>
        <label>Loop <input type="checkbox" data-strike-loop></label>
        <label>Timeline <input type="range" min="0" max="100" step="0.1" value="0" data-strike-timeline></label>
        <label>Speed multiplier <input type="number" min="0.01" step="0.1" value="1" data-strike-speed></label>
        ${[...REPLAY_FIELDS,...presentation].map(field=>`<label class="wz-model-tuner__field"><span>${field}</span><input data-strike-field="${field}" type="${field==='line-color'?'text':'number'}" step="any"></label>`).join('')}
        ${['model','line','impact'].map(field=>`<label>Show ${field} <input type="checkbox" checked data-strike-show="${field}"></label>`).join('')}
        <div class="wz-model-tuner__actions">${['Reset Selected Model','Reset All Three Models','Copy Selected Model CSS','Copy All Three Models CSS','Clear Animation Preview'].map((label,i)=>`<button type="button" data-strike-config="${i}">${label}</button>`).join('')}</div>
        <textarea rows="8" readonly data-strike-css></textarea><output data-strike-state>Stopped</output>`;
    document.body.append(panel);
    renderer.subscribe(state=>{panel.querySelector('[data-strike-timeline]').value=state.progress*100;panel.querySelector('[data-strike-state]').textContent=state.completed?'Complete':state.playing?'Playing':'Paused';});
    let loaded=false;
    let generation=0;
    const load=async()=>{const kind=selected,current=++generation;if(!await isReplayModelAvailable(kind)){if(current===generation)panel.querySelector('[data-strike-state]').textContent=`Missing or unavailable asset: ${REPLAY_MODELS[kind]}`;return;}if(current!==generation||kind!==selected)return;renderer.load(kind,null,{preview:true});renderer.configure(values());loaded=true;const controller=getAssetFocusController();if(controller.getState().assetType==='aircraft-preview')controller.exitFocus('strike-preview');if(!controller.getState().assetId)renderer.frame();};
    panel.querySelector('[data-strike-kind]').addEventListener('change',e=>{selected=e.target.value;loaded=false;renderer.clear();sync();load();});
    panel.querySelector('[data-strike-close]').addEventListener('click',()=>{panel.hidden=true;});
    panel.querySelectorAll('[data-strike-action]').forEach(b=>b.addEventListener('click',async()=>{if(!loaded)await load();if(!loaded)return;renderer[b.dataset.strikeAction]();panel.querySelector('[data-strike-state]').textContent=b.textContent;}));
    panel.querySelector('[data-strike-timeline]').addEventListener('input',async e=>{const position=e.target.value/100;if(!loaded)await load();if(!loaded)return;renderer.pause();renderer.seek(position);});
    panel.querySelector('[data-strike-loop]').addEventListener('change',e=>renderer.presentation({loop:e.target.checked}));
    panel.querySelector('[data-strike-speed]').addEventListener('input',e=>renderer.presentation({speed:e.target.value}));
    panel.querySelectorAll('[data-strike-show]').forEach(b=>b.addEventListener('change',()=>renderer.presentation({[b.dataset.strikeShow]:b.checked})));
    panel.querySelectorAll('[data-strike-field]').forEach(input=>input.addEventListener('input',()=>{
        const field=input.dataset.strikeField,value=field==='line-color'?input.value:Number(input.value);
        if(field!=='line-color'&&!Number.isFinite(value))return;
        overrides.set(selected,{...values(),[REPLAY_FIELDS.includes(field)?name(field):field]:value});renderer.configure(values());
        panel.querySelector('[data-strike-css]').value=copyCss();
    }));
    panel.querySelectorAll('[data-strike-config]').forEach(b=>b.addEventListener('click',()=>{
        const i=Number(b.dataset.strikeConfig);
        if(i===0)overrides.delete(selected);if(i===1)overrides.clear();
        if(i===2||i===3){const text=copyCss(i===3);panel.querySelector('[data-strike-css]').value=text;navigator.clipboard?.writeText(text).catch(()=>{});}
        if(i===4){generation++;renderer.clear();loaded=false;}sync();
    }));
    window.addEventListener('resize',sync);
    window.addEventListener('pagehide',()=>{generation++;renderer.dispose();window.removeEventListener('resize',sync);},{once:true});
    sync();
}
