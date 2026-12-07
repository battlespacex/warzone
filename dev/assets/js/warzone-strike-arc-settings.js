import {STRIKE_ARC_PROFILES} from './warzone-strike-arc-profile.js';
export const ARC_FIELDS=Object.freeze({'min-height':50,'max-height':500000,'height-multiplier':1,smoothness:48,'line-width':5,color:'',opacity:1,'hover-width':7,'hover-brightness':1.3});
export const ARC_INTERACTION=Object.freeze({'origin-opacity':0,'impact-opacity':1,'button-scale':1,'button-opacity':1,'button-offset':18,'hover-duration':200,'button-fade-duration':200,'popup-fade-duration':350,'background-fade-duration':400,'restore-duration':500,'popup-restore-duration':350,'show-all':1,'show-hover-play':1,'highlight-hover':1,'isolate-playback':1,'restore-arcs':1,'restore-popup':1});
export const ARC_DEFAULTS=Object.freeze(Object.fromEntries([
    ...Object.entries(STRIKE_ARC_PROFILES).flatMap(([category,values])=>[...values.map((v,i)=>[`arc-${category}-band-${i}`,v]),...Object.entries(ARC_FIELDS).map(([key,v])=>[`arc-${category}-${key}`,v])]),
    ...Object.entries(ARC_INTERACTION).map(([key,value])=>['interaction-'+key,value]),
]));
const property=key=>key.startsWith('interaction-')?'--warzone-strike-'+key.slice(12):'--warzone-replay-'+key;
const storage='stratops-strike-arc-settings-v1';let values={};
export function setStrikeArcSetting(key,value,{save=true}={}){
    if(!Object.hasOwn(ARC_DEFAULTS,key))return false;
    if(typeof ARC_DEFAULTS[key]==='number'){value=Number(value);if(!Number.isFinite(value)||value<0||value>10000000)return false;}
    else if(typeof value!=='string'||value.length>100||value && !CSS.supports('color',value))return false;
    if(value==='')document.documentElement.style.removeProperty(property(key));else document.documentElement.style.setProperty(property(key),String(value));
    values[key]=value;
    if(save){try{localStorage.setItem(storage,JSON.stringify(values));}catch{}document.dispatchEvent(new Event('wz:strike-settings'));}
    return true;
}
export function readStrikeArcSetting(key){const raw=getComputedStyle(document.documentElement).getPropertyValue(property(key)).trim();return raw===''?ARC_DEFAULTS[key]:typeof ARC_DEFAULTS[key]==='number'?Number(raw):raw;}
export function resetStrikeArcCategory(category){for(const key of Object.keys(ARC_DEFAULTS))if(key.startsWith('arc-'+category+'-')){delete values[key];document.documentElement.style.removeProperty(property(key));}try{localStorage.setItem(storage,JSON.stringify(values));}catch{}document.dispatchEvent(new Event('wz:strike-settings'));}
if(typeof document!=='undefined'){try{const saved=JSON.parse(localStorage.getItem(storage)||'{}');for(const [key,value]of Object.entries(saved))setStrikeArcSetting(key,value,{save:false});}catch{}}
