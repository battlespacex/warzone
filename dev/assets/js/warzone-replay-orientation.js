import * as Cesium from 'cesium';

// Asset axes after their embedded node transforms and Cesium's glTF Y-up conversion.
// These are coordinate corrections, not reported weapon attitude or CSS styling.
export const REPLAY_ASSET_AXES=Object.freeze({
    drone:{forward:[-1,0,0],up:[0,0,1]},
    cruise:{forward:[-1,0,0],up:[0,-0.3802839942,0.924869745]},
    missile:{forward:[0,0,1],up:[0.3817865587,0.9242505266,0]},
});
const corrections=new Map();
function correction(kind){
    if(corrections.has(kind))return corrections.get(kind);
    const axes=REPLAY_ASSET_AXES[kind] || {forward:[1,0,0],up:[0,0,1]};
    const forward=Cesium.Cartesian3.normalize(new Cesium.Cartesian3(...axes.forward),new Cesium.Cartesian3());
    const left=Cesium.Cartesian3.normalize(Cesium.Cartesian3.cross(new Cesium.Cartesian3(...axes.up),forward,new Cesium.Cartesian3()),new Cesium.Cartesian3());
    const up=Cesium.Cartesian3.cross(forward,left,new Cesium.Cartesian3());
    const basis=Cesium.Matrix3.fromColumns?Cesium.Matrix3.fromColumns(forward,left,up,new Cesium.Matrix3()):new Cesium.Matrix3(forward.x,left.x,up.x,forward.y,left.y,up.y,forward.z,left.z,up.z);
    const value=Cesium.Quaternion.fromRotationMatrix(Cesium.Matrix3.transpose(basis,new Cesium.Matrix3()));corrections.set(kind,value);return value;
}
export function createReplayOrientation(position,attitude,offsets,kind){
    // Cesium HPR's zero heading points +X east; geographic bearings start north.
    const path=Cesium.Transforms.headingPitchRollQuaternion(position,new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(attitude.heading-90),Cesium.Math.toRadians(attitude.pitch),0));
    return applyReplayModelOrientation(path, offsets, kind);
}

export function applyReplayModelOrientation(path, offsets, kind) {
    const visual=Cesium.Quaternion.fromHeadingPitchRoll(new Cesium.HeadingPitchRoll(...['heading','pitch','roll'].map(k=>Cesium.Math.toRadians(offsets[k] || 0))));
    return Cesium.Quaternion.multiply(Cesium.Quaternion.multiply(path,visual,new Cesium.Quaternion()),correction(kind),new Cesium.Quaternion());
}
