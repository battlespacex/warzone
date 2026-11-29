import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import * as Cesium from 'cesium';
const {parse}=createRequire(import.meta.url)('@babel/parser');
const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-model-tuner.js',import.meta.url),'utf8');
const ast=parse(source,{sourceType:'module'});
function find(node,predicate) {
    if (!node || typeof node!=='object') return null;
    if (predicate(node)) return node;
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) { for (const child of value) { const hit=find(child,predicate); if(hit) return hit; } }
        else { const hit=find(value,predicate); if(hit) return hit; }
    }
    return null;
}
test('closing and reopening tuner retains DOM, entities, controls and focus',()=>{
    const node=find(ast,n=>n.type==='CallExpression' && n.callee?.property?.name==='addEventListener'
        && n.callee.object?.arguments?.[0]?.value==='[data-model-tuner-close]');
    assert.ok(node);
    const handler=node.arguments[1];
    const root={hidden:false},launcher={hidden:true},entity={model:{scale:42}};
    const state={root,enabled:true,focusedKey:'aircraft:fighter',entities:new Map([['fighter',entity]]),values:new Map([['fighter',42]])};
    const context=vm.createContext({state,document:{getElementById:()=>launcher},window:{},
        removePreviewEntities(){assert.fail('close must not clean up previews');}});
    const close=vm.runInContext(source.slice(handler.start,handler.end),context);
    const init=find(ast,n=>n.type==='FunctionDeclaration' && n.id?.name==='initAircraftNavalModelTuner');
    vm.runInContext(source.slice(init.start,init.end),context);
    for(let i=0;i<5;i++) {
        close(); assert.equal(root.hidden,true); assert.equal(launcher.hidden,false);
        assert.equal(context.initAircraftNavalModelTuner({}),true);
        assert.equal(root.hidden,false); assert.equal(launcher.hidden,true);
        assert.equal(state.root,root); assert.equal(state.entities.get('fighter'),entity);
        assert.equal(state.focusedKey,'aircraft:fighter'); assert.equal(state.enabled,true);
        assert.equal(state.values.get('fighter'),42);
    }
});
test('gallery focus anchors its camera frame to the selected model without moving its world position',()=>{
    const source=fs.readFileSync(new URL('../../../dev/assets/js/warzone-aircraft-gallery.js',import.meta.url),'utf8');
    const node=parse(source,{sourceType:'module'}).program.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name==='focus');
    const position=Cesium.Cartesian3.fromDegrees(45.9,24.15,12000),entry={modelCode:'Drone-Heron'};
    const entity=new Cesium.Entity({id:'preview',position});
    const cameraPosition=Cesium.Cartesian3.fromDegrees(45.91,24.16,14000);let anchored;
    const viewer={camera:{positionWC:cameraPosition,lookAt:(target,offset)=>{anchored={target,offset};}}};
    const controller={enterFocus:()=>true,registerCleanup(){}};
    const context=vm.createContext({Cesium,viewer,focused:'',selected:entry.modelCode,definition:()=>entry,entities:new Map([[entry.modelCode,entity]]),refresh(){},getAssetFocusController:()=>controller,
        flyToAircraftModelFocus:(v,p,options)=>{assert.equal(v,viewer);assert.ok(Cesium.Cartesian3.equals(p,position));options.complete();}});
    vm.runInContext(source.slice(node.start,node.end),context);context.focus();
    assert.ok(anchored);assert.ok(Cesium.Cartesian3.equals(anchored.target,position));
    const reconstructed=Cesium.Matrix4.multiplyByPoint(Cesium.Transforms.eastNorthUpToFixedFrame(position),anchored.offset,new Cesium.Cartesian3());
    assert.ok(Cesium.Cartesian3.distance(reconstructed,cameraPosition)<1e-5);
    assert.ok(Cesium.Cartesian3.equals(entity.position.getValue(Cesium.JulianDate.now()),position));
});
