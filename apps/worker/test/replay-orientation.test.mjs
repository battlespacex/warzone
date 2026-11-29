import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from 'cesium';
import fs from 'node:fs';
import {createReplayOrientation,REPLAY_ASSET_AXES} from '../../../dev/assets/js/warzone-replay-orientation.js';
import {classifyEventReplay} from '../../../dev/assets/js/warzone-event-replay-policy.js';

test('each calibrated GLB nose follows ascent/descent and all compass directions',()=>{
    const position=C.Cartesian3.fromDegrees(45.9,24.15,12000),enu=C.Transforms.eastNorthUpToFixedFrame(position);
    for(const kind of Object.keys(REPLAY_ASSET_AXES))for(const heading of [0,45,90,180,270])for(const pitch of [-60,0,35]){
        const q=createReplayOrientation(position,{heading,pitch},{heading:0,pitch:0,roll:0},kind);
        const actual=C.Matrix3.multiplyByVector(C.Matrix3.fromQuaternion(q),new C.Cartesian3(...REPLAY_ASSET_AXES[kind].forward),new C.Cartesian3());
        const h=C.Math.toRadians(heading),p=C.Math.toRadians(pitch);
        const expected=C.Matrix4.multiplyByPointAsVector(enu,new C.Cartesian3(Math.sin(h)*Math.cos(p),Math.cos(h)*Math.cos(p),Math.sin(p)),new C.Cartesian3());
        assert.ok(C.Cartesian3.dot(actual,expected)>.999999,`${kind} bearing ${heading}, pitch ${pitch}`);
    }
});
test('armed UAV missile launches and ambiguous drone reports do not select a suicide drone',()=>{
    const base={id:'report',category:'strike',occurred_at:'2026-01-01',source_url:'https://example.org',lat:25,lon:40,weapon_type:'unknown'};
    assert.equal(classifyEventReplay({...base,title:'MQ-9 drone fired a missile at a target'}).kind,'missile');
    assert.equal(classifyEventReplay({...base,title:'Drone strike reported near the city'}).kind,'neutral');
    assert.equal(classifyEventReplay({...base,title:'A loitering MQ-9 drone carried out an attack'}).kind,'neutral');
    assert.equal(classifyEventReplay({...base,weapon_type:'drone',title:'Suicide drone hit a building'}).kind,'drone');
    assert.equal(classifyEventReplay({...base,title:'Loitering munition hit a building'}).kind,'drone');
});
test('axis calibration agrees with the supplied GLB node transforms and Cesium default up/forward conversions',()=>{
    // ModelUtility.getAxisCorrectionMatrix(Y, Z): Y_UP_TO_Z_UP * Z_UP_TO_X_UP.
    const conversion=C.Matrix3.multiply(C.Matrix3.fromRotationX(Math.PI/2),C.Matrix3.fromRotationY(Math.PI/2),new C.Matrix3());
    for(const [kind,file]of Object.entries({drone:'Drone-Kamikazi',cruise:'Missile-Tomahawk',missile:fs.existsSync('dev/assets/images/models/air/Missile-ICBM.glb')?'Missile-ICBM':'Others-Missile'})){
        const b=fs.readFileSync(`dev/assets/images/models/air/${file}.glb`),gltf=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)).toString());
        const rotation=C.Matrix3.fromQuaternion(new C.Quaternion(...gltf.nodes.find(n=>n.rotation).rotation));
        const final=C.Matrix3.multiply(conversion,rotation,new C.Matrix3());
        const nose=C.Matrix3.multiplyByVector(final,new C.Cartesian3(0,kind==='drone'?-1:1,0),new C.Cartesian3());
        assert.ok(C.Cartesian3.dot(nose,new C.Cartesian3(...REPLAY_ASSET_AXES[kind].forward))>.999999,kind);
    }
});
