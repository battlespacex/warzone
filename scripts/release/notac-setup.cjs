// One-time NOTAC-only setup. JSON input comes from stdin, never argv/environment/logs.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const aad=Buffer.from('StratOps-NOTAC-setup-v1');
function seal(password,key){
 if(typeof password!=='string'||password.length<24||typeof key!=='string'||!key.trim()||/[\r\n\0]/.test(key))throw Error('INVALID_INPUT');
 const salt=crypto.randomBytes(32),iv=crypto.randomBytes(12),secret=crypto.scryptSync(password,salt,32);
 try{const cipher=crypto.createCipheriv('aes-256-gcm',secret,iv);cipher.setAAD(aad);const data=Buffer.concat([cipher.update(JSON.stringify({key}),'utf8'),cipher.final()]);return {version:1,salt:salt.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')};}finally{secret.fill(0);}
}
function unseal(password,envelope){
 if(typeof password!=='string'||password.length<24||envelope.version!==1)throw Error('INVALID_INPUT');
 const secret=crypto.scryptSync(password,Buffer.from(envelope.salt,'base64'),32);
 try{const decipher=crypto.createDecipheriv('aes-256-gcm',secret,Buffer.from(envelope.iv,'base64'));decipher.setAAD(aad);decipher.setAuthTag(Buffer.from(envelope.tag,'base64'));return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.data,'base64')),decipher.final()]).toString('utf8')).key;}finally{secret.fill(0);}
}
function validateInherited(rows,key){
 if(!Array.isArray(rows))throw Error('INVALID_PM2');
 const wanted={NOTAC_API_KEY:key,NOTAC_ENABLED:'true',NOTICES_ENABLED:'true'};
 for(const name of ['warzone-api','warzone-worker']){
  const selected=rows.filter(p=>p.name===name);if(selected.length!==1||!selected[0].pm2_env||typeof selected[0].pm2_env!=='object')throw Error('INVALID_PM2');
  const env=selected[0].pm2_env;
  for(const values of [env,env.env]){
   if(values==null)continue;if(typeof values!=='object'||Array.isArray(values))throw Error('INVALID_PM2');
   for(const [field,value]of Object.entries(wanted))if(Object.hasOwn(values,field)&&String(values[field])!==value)throw Error('SHADOWED_NOTAC_STARTUP_SETTING');
  }
 }
}
function prepareFiles(root,stage,key,rows,dotenv,tools){
 validateInherited(rows,key);
 const plan=[],selected=['NOTAC_API_KEY','NOTAC_ENABLED','NOTICES_ENABLED'];
 for(const component of ['api','worker']){
  const target=path.join(root,'apps',component,'.env.production');
  if(!fs.existsSync(target)||fs.lstatSync(target).isSymbolicLink())throw Error('EXISTING_ENV_REQUIRED');
  const original=dotenv.parse(fs.readFileSync(target));
  const merged=tools.patchEnv(target,{NOTAC_API_KEY:key,NOTAC_ENABLED:'true',NOTICES_ENABLED:'true'},selected,dotenv);
  const final=dotenv.parse(merged.text);
  if(Object.keys(final).some(k=>!Object.hasOwn(original,k)&&!selected.includes(k)))throw Error('UNRELATED_KEY_CHANGED');
  if(!merged.changes.length)continue;
  const staged=path.join(stage,component+'.env.new');fs.writeFileSync(staged,merged.text,{flag:'wx'});
  plan.push({target,staged,before:tools.digest(target),after:tools.digest(staged),component});
 }
 return plan;
}
module.exports={seal,unseal,validateInherited,prepareFiles};
if(require.main===module){let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{input+=chunk;if(input.length>50e6)process.exit(1);});process.stdin.on('end',()=>{
 try{
  const request=JSON.parse(input);
  if(request.mode==='seal'){
   const root=path.resolve(request.root),dotenv=require(path.join(root,'apps/worker/node_modules/dotenv'));
   const env=dotenv.parse(fs.readFileSync(path.join(root,'apps/worker/.env.production')));
   process.stdout.write(JSON.stringify(seal(request.password,env.NOTAC_API_KEY)));return;
  }
  if(request.mode!=='prepare'||request.root!=='C:\\websites\\warzone-worker\\warzone')throw Error('INVALID_TARGET');
  const stage=path.resolve(request.stage),install='C:\\ProgramData\\StratOpsDeploy';
  if(!stage.startsWith(install+'\\setup-staging\\')||fs.lstatSync(stage).isSymbolicLink())throw Error('INVALID_STAGE');
  const key=unseal(request.password,request.envelope);
  if(typeof key!=='string'||!key.trim()||/[\r\n\0]/.test(key))throw Error('INVALID_KEY');
  const tools=require(path.join(stage,'source-tools.cjs'));
  const dotenv=require(path.join(request.root,'apps/api/node_modules/dotenv'));
  const plan=prepareFiles(request.root,stage,key,JSON.parse(request.pm2),dotenv,tools);
  fs.writeFileSync(path.join(stage,'private-env-plan.json'),JSON.stringify(plan),{flag:'wx'});
  process.stdout.write(JSON.stringify({ok:true,files:plan.length}));
 }catch(error){process.stderr.write(error.message==='SHADOWED_NOTAC_STARTUP_SETTING'?'NOTAC_SETUP_BLOCKED_SHADOWED_STARTUP_SETTING':'NOTAC_SETUP_FAILED');process.exitCode=1;}
});}
