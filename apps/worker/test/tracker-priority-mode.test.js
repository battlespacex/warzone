import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../../../dev/assets/js/warzone-layers.js',import.meta.url),'utf8');
const context=vm.createContext({__STRATOPS_DEV_TOOLS__:false,getStratOpsLayerFeaturePath:()=>'',isStratOpsFeatureEnabled:p=>p!=='access.public',window:{location:{hostname:'localhost'},__stratopsAuthState:{isAuthenticated:true}},document:{body:{classList:{contains:()=>false}},getElementById:()=>null,querySelector:()=>null},localStorage:{getItem:()=>null,setItem(){}}});
vm.runInContext(source.replace(/^import[\s\S]*?from "[^"]+";\r?\n/m,'').replace(/import\.meta\.env\?\.DEV/g,'false').replace(/export \{[^}]+\};/g,'').replace(/\bexport /g,''),context);
const defs=vm.runInContext('LAYER_DEFS',context),snapshot=()=>Object.fromEntries(defs.map(({id})=>[id,context.isLayerEnabled(id)]));
const regions=readFileSync(new URL('../../../dev/assets/js/warzone-region-selector.js',import.meta.url),'utf8').match(/const REGIONS = \[[\s\S]*?\n\];/)[0];
const ids=vm.runInNewContext(regions+';REGIONS.map(r=>r.id)');
for(const region of ids)for(const [aircraft,naval] of [[false,false],[true,false],[false,true],[true,true]])test(region+' state matrix '+aircraft+'/'+naval,()=>{
 context.resetLayerStateForFreshLoad();context.setLayer('alerts',false);context.setLayer('ranges',true);context.setLayer('gnss',true);
 const before=snapshot();context.setLayer('aircraft',aircraft);context.setLayer('naval',naval);const after=snapshot();
 for(const {id} of defs)assert.equal(after[id],id==='aircraft'?aircraft:id==='naval'?naval:before[id],id);
 context.setLayer('aircraft',false);context.setLayer('naval',false);assert.deepEqual(snapshot(),before);
});
test('authorization remains enforced',()=>{context.resetLayerStateForFreshLoad();context.window.__stratopsAuthState.isAuthenticated=false;try{assert.equal(context.setLayer('aircraft',true),false);assert.equal(context.setLayer('naval',true),false);}finally{context.window.__stratopsAuthState.isAuthenticated=true;}});
test('one coherent notification per tracker toggle, none for no-op',()=>{context.resetLayerStateForFreshLoad();let calls=0;context.onLayerChange(()=>calls++);context.setLayer('aircraft',true);assert.equal(calls,1);context.setLayer('aircraft',true);assert.equal(calls,1);context.setLayer('aircraft',false);assert.equal(calls,2);});
