const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const tools=require('../release/source-tools.cjs');
const template='dev/reports/template/reports-template.html';
function fixture(fn){const root=fs.mkdtempSync(path.join(os.tmpdir(),'stratops-web-'));try{return fn(root)}finally{fs.rmSync(root,{recursive:true,force:true})}}
function write(root,name,content){const dest=path.join(root,name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,content)}
function git(root,...args){return cp.execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()}
test('exact reviewed report template is allowed; generated and private reports remain prohibited',()=>{
 assert.equal(tools.safePath(template),true);
 for(const p of ['dev/reports/template/private.html','dev/reports/.env','reports/daily/report.html','.generated/reports/daily/report.html','production/reports/template.html','dev/marketing.zip','dev/marketing (2).zip','dev/marketing/assets/css/../secret.css','apps/worker/.env.production'])assert.equal(tools.safePath(p),false,p);
 assert.equal(tools.backendPath(template),false);
});
test('tracked ZIP deletions remain out of approval and the template remains eligible',()=>fixture(root=>{
 git(root,'init','-q');git(root,'config','user.email','fixture@example.invalid');git(root,'config','user.name','Fixture');
 write(root,template,'<p>old</p>');write(root,'dev/marketing.zip','backup');write(root,'dev/marketing (2).zip','backup 2');write(root,'dev/marketing/assets/css/site.css','body{}');
 git(root,'add','.');git(root,'commit','-qm','Fixture');fs.unlinkSync(path.join(root,'dev/marketing.zip'));fs.unlinkSync(path.join(root,'dev/marketing (2).zip'));
 write(root,template,'<p>new</p>');write(root,'dev/marketing/assets/css/site.css','body{color:red}');
 const state=tools.inspect(root);assert.deepEqual(state.changed.sort(),[template,'dev/marketing/assets/css/site.css'].sort());
 const approved=path.join(root,'approved.json');fs.writeFileSync(approved,'\ufeff'+JSON.stringify(state.changed));
 assert.equal(tools.approve(root,approved,state).length,2);assert.equal(tools.routineSource(root,state).files.length,2);
 assert.match(git(root,'status','--short'),/D dev\/marketing\.zip/);assert.equal(git(root,'diff','--cached','--name-only'),'');
}));
test('report template must still pass embedded credential scanning and existence checks',()=>fixture(root=>{
 write(root,template,'-----BEGIN '+'PRIVATE KEY-----');assert.throws(()=>tools.scan(root,[template]),/credential/);
 fs.unlinkSync(path.join(root,template));assert.throws(()=>tools.scan(root,[template]),/Deleted paths/);
}));
test('source CLI emits fixed reason without printing credential or file contents',()=>fixture(root=>{
 const state={head:'a'.repeat(40),branch:'main',staged:[],changed:[template]};write(root,template,'-----BEGIN '+'PRIVATE KEY-----');write(root,'state.json',JSON.stringify(state));
 const r=cp.spawnSync(process.execPath,[path.resolve(__dirname,'../release/source-tools.cjs'),'routine-source',root,path.join(root,'state.json')],{encoding:'utf8'});
 assert.equal(r.status,1);assert.equal(r.stderr.trim(),'Release source validation failed: Potential embedded credential');assert.equal(r.stdout,'');
}));
test('website-only implementation reuses restricted publication primitives without backend or Git mutations (static check)',()=>{
 const file=fs.readFileSync(path.resolve(__dirname,'../release/Release.Websites.ps1'),'utf8');
 assert.doesNotMatch(file,/Invoke-ControlledBackend|['"]ssm['"]|Invoke-ReleaseNative\s+git\s+@\(['"](?:add|commit|push|pull|reset|checkout|restore)['"]|\bRestart-Service\b/);
 for(const name of ['Assert-SiteTarget','Get-SitePlan','Resume-RoutineSite','Assert-WebsiteSnapshot','Assert-WebsiteBackups','Assert-IndependentWebsiteLane'])assert.match(file,new RegExp(name));
 assert.match(file,/!\$primary\.Complete -and @\(\$primary\.Sites\)\.Count/);
 assert.match(file,/Join-Path \$stateRoot '\.lock'/);assert.match(file,/Join-Path \$stateRoot 'website-only'/);
});
