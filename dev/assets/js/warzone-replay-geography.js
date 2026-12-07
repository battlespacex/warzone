import { strikeArcHeight } from './warzone-strike-arc-profile.js';
// Synthetic calibration area: inland Saudi Arabia. Never inserted into tracking data.
export const CALIBRATION_PREVIEW_ANCHOR = Object.freeze({lon:45.9,lat:24.15});


// Presentation interpolation only; neither this arc nor its height represents telemetry.
export function replayPresentationPoint(start, end, fraction, height = strikeArcHeight(start,end)) {
    const t=Math.max(0,Math.min(1,Number(fraction)||0));
    const delta=((end.lon-start.lon+540)%360)-180;
    const lon=((start.lon+delta*t+540)%360)-180;
    return {lon,lat:start.lat+(end.lat-start.lat)*t,height:height*Math.sin(Math.PI*t)};
}
export function replayPresentationAttitude(start,end,fraction,baseHeight=0,endHeight=0,height=strikeArcHeight(start,end)) {
    const lo=Math.max(0,fraction-.0001),hi=Math.min(1,fraction+.0001);
    const a=replayPresentationPoint(start,end,lo,height),b=replayPresentationPoint(start,end,hi,height);
    const east=(((b.lon-a.lon+540)%360)-180)*111320*Math.cos(a.lat*Math.PI/180),north=(b.lat-a.lat)*111320;
    return {heading:Math.atan2(east,north)*180/Math.PI,pitch:Math.atan2(b.height-a.height+(endHeight-baseHeight)*(hi-lo),Math.hypot(east,north))*180/Math.PI};
}
