// Graphical relationship styling only: never weapon capabilities or flight telemetry.
export const STRIKE_ARC_PROFILES = Object.freeze({
    drone: Object.freeze([.10,.15,.20,.25,.30,.35]),
    cruise: Object.freeze([.15,.20,.25,.30,.35,.40]),
    ballistic: Object.freeze([.25,.35,.45,.55,.65,.75]),
    unknown: Object.freeze([.15,.20,.25,.30,.35,.40]),
});
export const STRIKE_ARC_BANDS = Object.freeze([100,300,500,1000,2000]);
export function strikeArcCategory(event={}) {
    const categoryOf=value=>{
        const text=String(value||'').replace(/[_-]/g,' ');
        if(/\bcruise\b|\btomahawk\b/i.test(text))return 'cruise';
        if(/\bkamikaz\w*|\bsuicide drone|\bone[ -]way[ -](?:attack|drone|uav)|\bloitering munition|\bshahed[ -]*(?:131|136)\b/i.test(text))return 'drone';
        return /\bballistic\b|\bicbm\b|\bsrbm\b|\bmrbm\b|\birbm\b/i.test(text)?'ballistic':null;
    };
    return categoryOf(event.weapon_type||event.weaponType||event.metadata?.weapon_type)||categoryOf([event.subcategory,event.category,event.title,event.display_title,event.summary,event.display_summary].filter(Boolean).join(' '))||'unknown';
}
export function strikeArcDistance(start,end) {
    const rad=Math.PI/180,delta=((end.lon-start.lon+540)%360)-180;
    const h=Math.sin((end.lat-start.lat)*rad/2)**2+Math.cos(start.lat*rad)*Math.cos(end.lat*rad)*Math.sin(delta*rad/2)**2;
    return 6371008.8*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
export function strikeArcHeight(start,end,category='unknown',read=(_key,fallback)=>fallback) {
    const distance=strikeArcDistance(start,end);if(!Number.isFinite(distance)||distance<1)return 0;
    const values=STRIKE_ARC_PROFILES[category]||STRIKE_ARC_PROFILES.unknown;
    const multipliers=values.map((value,index)=>Math.max(0,read('band-'+index,value)));
    const km=distance/1000;let multiplier=multipliers[0];
    // Smooth transitions around each boundary retain the flat profile within bands.
    for(let i=0;i<STRIKE_ARC_BANDS.length;i++){
        const edge=STRIKE_ARC_BANDS[i],width=edge*.1;
        if(km>=edge+width)multiplier=multipliers[i+1];
        else if(km>edge-width){const t=(km-edge+width)/(width*2),s=t*t*(3-2*t);multiplier=multipliers[i]+(multipliers[i+1]-multipliers[i])*s;break;}
        else break;
    }
    const minimum=Math.max(0,read('min-height',50)),maximum=Math.max(minimum,read('max-height',500000));
    // Even the minimum cannot force a short relationship into a vertical spike.
    return Math.min(distance*.8,maximum,Math.max(minimum,distance*multiplier*Math.max(0,read('height-multiplier',1))));
}
export function reportedStrikeOrigin(event={}) {
    // Only explicit reported coordinates. Country centres, attribution, headlines
    // and destination regions cannot create missing launch endpoints.
    const point=event.reported_origin || event.metadata?.reported_origin;
    const method=String(point?.location_method||point?.method||event.origin_location_method||event.metadata?.origin_location_method||'');
    const precision=String(point?.location_precision||point?.precision||event.origin_location_precision||event.metadata?.origin_location_precision||'');
    if(/country_cent(?:er|roid)|synthetic|estimated|inferred|publisher|source_location/i.test(method)||/^(?:REGIONAL|COUNTRY|REGION|UNKNOWN)$/i.test(precision)||point?.is_estimated===true)return null;
    const pair=[[point?.lat,point?.lon],[event.reported_origin_lat,event.reported_origin_lon],
        [event.metadata?.reported_origin_lat,event.metadata?.reported_origin_lon],[event.origin_lat,event.origin_lon],
        [event.metadata?.origin_lat,event.metadata?.origin_lon]].find(([lat,lon])=>lat!=null||lon!=null)||[];
    const [lat,lon]=pair;
    if(lat==null||lon==null||typeof lat==='boolean'||typeof lon==='boolean'||String(lat).trim()===''||String(lon).trim()==='')return null;
    const a=Number(lat),b=Number(lon);
    return Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a)<=90&&Math.abs(b)<=180?{lat:a,lon:b}:null;
}
