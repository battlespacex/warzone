const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const tools=require('../release/source-tools.cjs');
const dotenv=require('../../apps/api/node_modules/dotenv');
function fixture(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stratops-release-'));try{return fn(dir);}finally{fs.rmSync(dir,{recursive:true,force:true});}}
test('source paths reject environment, archives, private stores, traversal and alternate separators',()=>{
 for(const p of ['.env.production','apps/api/.env.production','apps/api/.cache/x.json','production/index.html','../a.js','apps/api/../x.js','/a.js','a//b.js','a\\b.js','docs/confikey.txt','key.pem','backup.zip'])assert.equal(tools.safePath(p),false,p);
 assert.equal(tools.backendPath('apps/api/src/index.js'),true);assert.equal(tools.backendPath('apps/shared/policy.js'),true);
 assert.equal(tools.backendPath('apps/api/package-lock.json'),true);assert.equal(tools.backendPath('apps/api/test/one.js'),false);
 assert.equal(tools.backendPath('server.js'),false);assert.equal(tools.backendPath('apps/api/migration.sql'),false);
});
test('approval refuses existing staged files, hidden unapproved source and deleted files',()=>fixture(root=>{
 fs.writeFileSync(path.join(root,'one.js'),'export const one=1;');const list=path.join(root,'approval.json');fs.writeFileSync(list,'["one.js"]');
 assert.throws(()=>tools.approve(root,list,{staged:['two.js'],changed:['one.js']}));
 assert.throws(()=>tools.approve(root,list,{staged:[],changed:['one.js','two.js']}));
 const result=tools.approve(root,list,{staged:[],changed:['one.js']});assert.equal(result[0].sha256,tools.digest(path.join(root,'one.js')));
 fs.unlinkSync(path.join(root,'one.js'));assert.throws(()=>tools.approve(root,list,{staged:[],changed:['one.js']}));
}));
test('approval rejects recognizable embedded keys without exposing them',()=>fixture(root=>{
 fs.writeFileSync(path.join(root,'one.js'),'const key="'+ 'AKIA'+'A'.repeat(16)+'";');assert.throws(()=>tools.scan(root,['one.js']),/credential/);
}));
test('dotenv patch changes only approved explicit keys, preserves unrelated values and duplicates safely',()=>fixture(root=>{
 const file=path.join(root,'env');fs.writeFileSync(file,'# keep comment\nOTHER="original # value"\nTOKEN=old\nTOKEN=older\n');
 const result=tools.patchEnv(file,{TOKEN:'new # value'},['TOKEN'],dotenv),data=dotenv.parse(result.text);
 assert.equal(data.OTHER,'original # value');assert.equal(data.TOKEN,'new # value');assert.match(result.text,/# keep comment/);assert.equal((result.text.match(/^TOKEN=/gm)||[]).length,1);
 assert.equal(tools.patchEnv(file,{OTHER:'original # value'},['OTHER'],dotenv).changes.length,0);
}));
test('environment patch rejects unknown keys, nonstrings, multiline and values that cannot round-trip',()=>fixture(root=>{
 const file=path.join(root,'env');fs.writeFileSync(file,'A=keep\n');
 for(const patch of [{B:'x'},{A:null},{A:true},{A:'x\ny'},{A:'x\0y'},{A:"it's\\n"}])assert.throws(()=>tools.patchEnv(file,patch,['A'],dotenv));
 assert.equal(fs.readFileSync(file,'utf8'),'A=keep\n');
}));
test('SSM document accepts only fixed operations and env interpolation, never free-form commands',()=>{
 const doc=JSON.parse(fs.readFileSync(path.join(__dirname,'../../deploy/StratOps-BackendDeployment.json')));
 assert.deepEqual(Object.keys(doc.parameters),['Action','ReleaseId','Commit','Services','ArtifactHash']);
 for(const p of Object.values(doc.parameters))assert.equal(p.interpolationType,'ENV_VAR');
 const command=doc.mainSteps[0].inputs.runCommand.join('\n');assert.ok(!command.includes('{{'));assert.match(command,/C:\\ProgramData\\StratOpsDeploy\\Invoke-StratOpsBackend.ps1/);
});
test('IAM deployment template cannot send arbitrary SSM documents or delete website objects',()=>{
 const policy=JSON.parse(fs.readFileSync(path.join(__dirname,'../../deploy/stratops-deployment-policy.template.json')));
 assert.ok(!JSON.stringify(policy).includes('AWS-RunPowerShellScript'));assert.ok(!JSON.stringify(policy).includes('s3:DeleteObject'));
 const deny=policy.Statement.find(s=>s.Sid==='NoOtherSSMDocument');assert.equal(deny.Effect,'Deny');assert.equal(deny.NotResource.length,2);
});
