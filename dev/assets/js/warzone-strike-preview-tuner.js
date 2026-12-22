import { createEventReplay, currentReplayStage, readReplayStyle, REPLAY_FIELDS, REPLAY_MODELS, isReplayModelAvailable } from './warzone-event-replay.js';
import {getAssetFocusController} from './warzone-asset-focus-controller.js';
import {ARC_DEFAULTS,readStrikeArcSetting,setStrikeArcSetting,resetStrikeArcCategory} from './warzone-strike-arc-settings.js';
import {isRegionTransitionInFlight} from './warzone-region-selector.js';

let panel,renderer,selected='drone';
const overrides=new Map();
const values=()=>overrides.get(selected)||{};
const name=field=>`${selected}-model-${field}`;
const presentation=['animation-duration','line-color','line-width','line-opacity','line-fade-duration','impact-scale','impact-opacity','impact-duration','camera-distance','camera-transition-duration','impact-camera-distance','post-camera-altitude-ft','post-camera-transition-duration','demo-flight-ms','demo-hold-ms','demo-fade-ms','demo-speed','demo-trail-width','demo-trail-opacity','demo-trail-glow','demo-trail-tail-fade','demo-trail-length','demo-chase-distance','demo-chase-height','demo-completion-radius','demo-completion-color','demo-completion-opacity','demo-completion-glow'];
const isColorField=field=>field.endsWith('-color');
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
    const automatic=panel.querySelector('[data-strike-auto-camera]');if(automatic)automatic.checked=style['auto-camera-restore']>=.5;
    const profile=panel.querySelector('[data-strike-arc-profile]');if(profile)profile.value=values()['arc-category']||(selected==='missile'?'unknown':selected);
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
        <div class="wz-model-tuner__actions">${['Play','Pause','Resume','Reset','Restart','Stop'].map(a=>`<button type="button" data-strike-action="${a==='Resume'?'play':a==='Reset'?'stop':a.toLowerCase()}">${a}</button>`).join('')}</div>
        <label>Automatic camera restoration <input type="checkbox" checked data-strike-auto-camera></label>
        <label>Loop <input type="checkbox" data-strike-loop></label>
        <label>Timeline <input type="range" min="0" max="100" step="0.1" value="0" data-strike-timeline></label>
        <label>Speed multiplier <input type="number" min="0.01" step="0.1" value="1" data-strike-speed></label>
        ${[...REPLAY_FIELDS,...presentation].map(field=>`<label class="wz-model-tuner__field"><span>${field}</span><input data-strike-field="${field}" type="${isColorField(field)?'text':'number'}" step="any"></label>`).join('')}
        ${['model','line','impact'].map(field=>`<label>Show ${field} <input type="checkbox" checked data-strike-show="${field}"></label>`).join('')}
        <div class="wz-model-tuner__actions">${['Reset Selected Model','Reset All Three Models','Copy Selected Model CSS','Copy All Three Models CSS','Clear Animation Preview'].map((label,i)=>`<button type="button" data-strike-config="${i}">${label}</button>`).join('')}</div>
        <textarea rows="8" readonly data-strike-css></textarea><output data-strike-state>Stopped</output>`;
    const arcControls=document.createElement('div');
    const previewProfile=document.createElement('select');previewProfile.dataset.strikeArcProfile='';previewProfile.setAttribute('aria-label','Illustrative arc preview profile');
    for(const name of ['drone','cruise','ballistic','unknown']){const option=document.createElement('option');option.value=name;option.textContent=name;previewProfile.append(option);}
    previewProfile.addEventListener('change',()=>{overrides.set(selected,{...values(),'arc-category':previewProfile.value});renderer?.configure(values());});arcControls.append(previewProfile);
    const names={drone:'Kamikaze Drone',cruise:'Cruise Missile',ballistic:'Ballistic Missile',unknown:'Unknown Strike',interaction:'Interaction and Playback'};
    for(const [category,label]of Object.entries(names)){
        const section=document.createElement('details'),summary=document.createElement('summary');summary.textContent=label;section.append(summary);
        const prefix=category==='interaction'?'interaction-':`arc-${category}-`;
        for(const key of Object.keys(ARC_DEFAULTS).filter(key=>key.startsWith(prefix))){
            const field=document.createElement('label');field.className='wz-model-tuner__field';const caption=document.createElement('span');caption.textContent=key.slice(prefix.length).replaceAll('-',' ');
            const input=document.createElement('input');input.dataset.strikeArcSetting=key;
            const check=category==='interaction'&&/^(?:show|highlight|isolate|restore)-(?!duration)/.test(key.slice(prefix.length))&&!key.endsWith('duration');
            input.type=check?'checkbox':typeof ARC_DEFAULTS[key]==='number'?'number':'text';input.step='any';
            if(check)input.checked=readStrikeArcSetting(key)>=.5;else input.value=readStrikeArcSetting(key);
            input.addEventListener('change',()=>{setStrikeArcSetting(key,check?Number(input.checked):input.value);renderer?.configure(values());});field.append(caption,input);section.append(field);
        }
        if(category!=='interaction'){const reset=document.createElement('button');reset.textContent='Reset category defaults';reset.addEventListener('click',()=>{resetStrikeArcCategory(category);for(const input of section.querySelectorAll('input'))input.value=readStrikeArcSetting(input.dataset.strikeArcSetting);renderer?.configure(values());});section.append(reset);}
        arcControls.append(section);
    }
    panel.append(arcControls);document.body.append(panel);
    const status = panel.querySelector('[data-strike-state]');
    renderer.subscribe(state=>{panel.querySelector('[data-strike-timeline]').value=state.progress*100;status.textContent=state.failed ? state.error : state.completed?'Complete':state.playing?'Playing':'Paused';});
    let loaded=false;
    let generation=0;
    const load=async()=>{
        const kind=selected,current=++generation;
        status.textContent='Loading model…';
        if(!await isReplayModelAvailable(kind)){
            if(current===generation)status.textContent=`Missing or unavailable asset: ${REPLAY_MODELS[kind]}`;
            return false;
        }
        if(current!==generation||kind!==selected)return false;
        const presentationAnchor=currentReplayStage(viewer);
        if(!presentationAnchor){status.textContent='Bring the globe into view to start the preview.';return false;}
        renderer.load(kind,null,{preview:true,presentationAnchor});
        renderer.configure(values());loaded=true;return true;
    };
    const frame = () => {
        const controller = getAssetFocusController();
        if (controller.getState().assetType === 'aircraft-preview') controller.exitFocus('strike-preview');
        if (!controller.getState().assetId && !isRegionTransitionInFlight()) renderer.frame();
    };
    panel.querySelector('[data-strike-kind]').addEventListener('change',e=>{
        selected=e.target.value;loaded=false;
        const change=++generation;
        renderer.restoreCamera(()=>{if(change===generation)load();});
        renderer.clear({keepRecovery:true});sync();
    });
    panel.querySelector('[data-strike-close]').addEventListener('click',()=>{panel.hidden=true;});
    panel.querySelectorAll('[data-strike-action]').forEach(b=>b.addEventListener('click',async()=>{
        const action = b.dataset.strikeAction;
        if (action === 'stop') {
            generation++;
            renderer.restoreCamera(); renderer.clear({keepRecovery:true}); loaded=false; status.textContent='Stopped'; return;
        }
        if (action === 'pause') { generation++; renderer.pause(); status.textContent='Paused'; return; }
        if (!loaded && !await load()) return;
        const state = renderer.getState();
        if (action === 'play' && state.playing) return;
        renderer[action]();
        if (action === 'restart' || state.progress === 0 || state.progress >= 1 || state.error) frame();
        status.textContent = 'Playing';
    }));
    panel.querySelector('[data-strike-timeline]').addEventListener('input',async e=>{const position=e.target.value/100;if(!loaded&&!await load())return;renderer.pause();renderer.seek(position);});
    panel.querySelector('[data-strike-loop]').addEventListener('change',e=>renderer.presentation({loop:e.target.checked}));
    panel.querySelector('[data-strike-auto-camera]').addEventListener('change',e=>{overrides.set(selected,{...values(),'auto-camera-restore':Number(e.target.checked)});renderer.configure(values());});
    panel.querySelector('[data-strike-speed]').addEventListener('input',e=>renderer.presentation({speed:e.target.value}));
    panel.querySelectorAll('[data-strike-show]').forEach(b=>b.addEventListener('change',()=>renderer.presentation({[b.dataset.strikeShow]:b.checked})));
    panel.querySelectorAll('[data-strike-field]').forEach(input=>input.addEventListener('input',()=>{
        const field=input.dataset.strikeField,value=isColorField(field)?input.value:Number(input.value);
        if(!isColorField(field)&&!Number.isFinite(value))return;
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
