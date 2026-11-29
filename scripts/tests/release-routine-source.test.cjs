const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {routineSource}=require('../release/source-tools.cjs');
test('routine source automatically excludes credentials, runtime, outputs, backups and OS thumbnails',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'stratops-routine-'));
 fs.writeFileSync(path.join(root,'deploy.ps1'),'# reviewed source');
 const state={head:'a'.repeat(40),branch:'main',staged:[],changed:['deploy.ps1','apps/api/.env.production','.generated/reports/x.json','production/assets/x.js','public-site/pages/index.html','.tmp/private.txt','.aws/config','backup.bak','Thumbs.db']};
 const result=routineSource(root,state);assert.deepEqual(result.changed,['deploy.ps1']);assert.equal(result.files.length,1);
});
test('routine source retains source path, missing-file and credential safety checks',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'stratops-routine-'));
 const state={head:'a'.repeat(40),branch:'main',staged:[],changed:['../escape.js']};
 assert.throws(()=>routineSource(root,state));
 state.changed=['missing.js'];assert.throws(()=>routineSource(root,state));
 fs.writeFileSync(path.join(root,'source.js'),'-----BEGIN '+'PRIVATE KEY-----');state.changed=['source.js'];assert.throws(()=>routineSource(root,state));
});
