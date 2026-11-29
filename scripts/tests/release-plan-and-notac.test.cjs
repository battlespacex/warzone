const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {seal,unseal,validateInherited}=require('../release/notac-setup.cjs');
const {releasePlan,verifyPlan}=require('../release/source-tools.cjs');
const {prepareFiles}=require('../release/notac-setup.cjs');
test('NOTAC sealed handoff authenticates ciphertext and never contains the plaintext key',()=>{
 const password='a long synthetic password for test only',key='fixture-notac-token-not-a-real-credential',envelope=seal(password,key);
 assert.ok(!JSON.stringify(envelope).includes(key));assert.equal(unseal(password,envelope),key);
 assert.throws(()=>unseal(password+'wrong',envelope));const bad={...envelope,data:Buffer.from('tampered').toString('base64')};assert.throws(()=>unseal(password,bad));assert.throws(()=>seal('short',key));
});
test('NOTAC-only setup detects inherited shadowing without requiring full generic snapshot compatibility',()=>{
 const rows=['warzone-api','warzone-worker'].map(name=>({name,pm2_env:{status:'online'}}));validateInherited(rows,'fixture-key');
 rows[0].pm2_env.NOTAC_API_KEY='different';assert.throws(()=>validateInherited(rows,'fixture-key'));delete rows[0].pm2_env.NOTAC_API_KEY;
 rows[0].pm2_env.env={NOTICES_ENABLED:'false'};assert.throws(()=>validateInherited(rows,'fixture-key'));assert.throws(()=>validateInherited({},'fixture-key'));
});
test('short deployment command uses only frozen source/head/config and refuses late changes',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'stratops-plan-'));
 try{
  fs.writeFileSync(path.join(root,'one.js'),'const one=1;');fs.writeFileSync(path.join(root,'targets.json'),'{}');
  const state={head:'a'.repeat(40),branch:'main',staged:[],changed:['one.js']},config=path.join(root,'targets.json');
  const plan=releasePlan(root,state,['one.js'],config,'Test reviewed release');assert.deepEqual(verifyPlan(root,plan,state,config).Paths,['one.js']);
  assert.throws(()=>verifyPlan(root,plan,{...state,head:'b'.repeat(40)},config));assert.throws(()=>verifyPlan(root,plan,{...state,changed:['one.js','extra.js']},config));
  fs.writeFileSync(path.join(root,'one.js'),'const one=2;');assert.throws(()=>verifyPlan(root,plan,state,config));fs.writeFileSync(path.join(root,'one.js'),'const one=1;');
  fs.writeFileSync(config,'{"changed":true}');assert.throws(()=>verifyPlan(root,plan,state,config));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('one-time NOTAC preparation preserves all unrelated values and never writes the live targets',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'stratops-notac-'));
 try{
  const stage=path.join(root,'stage');fs.mkdirSync(stage);const original='OTHER=preserved\nMAINTENANCE_ENABLED=false\nNOTAC_API_KEY=old\n';
  for(const component of ['api','worker']){fs.mkdirSync(path.join(root,'apps',component),{recursive:true});fs.writeFileSync(path.join(root,'apps',component,'.env.production'),original);}
  const rows=['warzone-api','warzone-worker'].map(name=>({name,pm2_env:{}}));
  const plan=prepareFiles(root,stage,'fixture-key',rows,require('../../apps/api/node_modules/dotenv'),require('../release/source-tools.cjs'));
  assert.equal(plan.length,2);
  for(const item of plan){assert.equal(fs.readFileSync(item.target,'utf8'),original);const next=require('../../apps/api/node_modules/dotenv').parse(fs.readFileSync(item.staged));assert.equal(next.OTHER,'preserved');assert.equal(next.MAINTENANCE_ENABLED,'false');assert.equal(next.NOTAC_API_KEY,'fixture-key');assert.equal(next.NOTICES_ENABLED,'true');}
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
