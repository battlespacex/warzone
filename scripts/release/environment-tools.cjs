// Installed beside the protected runner. No plaintext payload is logged or accepted in argv.
const fs=require('node:fs'),path=require('node:path');
const {patchEnv}=require('./source-tools.cjs');
try{
 const [root,configFile,inputFile,outputDirectory,processFile]=process.argv.slice(2);
 const config=JSON.parse(fs.readFileSync(configFile,'utf8')),patch=JSON.parse(fs.readFileSync(inputFile,'utf8'));
 const processes=JSON.parse(fs.readFileSync(processFile,'utf8'));
 const dotenv=require(path.join(root,'apps/api/node_modules/dotenv'));
 const files={api:'apps/api/.env.production',worker:'apps/worker/.env.production',frontend:'.env.production'};
 const result=[];
 if(!patch||Array.isArray(patch)||!Object.keys(patch).length)throw Error();
 for(const [component,values]of Object.entries(patch)){
  if(!Object.hasOwn(files,component))throw Error();
  const allowed=config.AllowedEnvironment[component];
  for(const key of Object.keys(values)){
   if(/MAINTENANCE|CLEANUP|RETIRE|RETENTION|DESTRUCTIVE|DELETE|PURGE|NODE_OPTIONS|NODE_PATH|PATH|PM2|AWS_|NODE_ENV|PORT|COMMAND|SCRIPT/.test(key))throw Error();
   // API/root dotenv loaders do not override inherited supervisor environment.
   if(component!=='worker'){
    const p=processes.find(p=>p.name===({api:'warzone-api',frontend:'warzone-frontend'}[component]));
    if(p&&Object.hasOwn(p.pm2_env,key)&&p.pm2_env[key]!==values[key])throw Error();
   }
  }
  const target=path.join(root,files[component]);if(!fs.existsSync(target))throw Error();
  const merged=patchEnv(target,values,allowed,dotenv);
  if(merged.changes.length){const staged=path.join(outputDirectory,component+'.env');fs.writeFileSync(staged,merged.text);result.push({path:files[component],staged,service:'warzone-'+component.replace('frontend','frontend')});}
 }
 fs.writeFileSync(path.join(outputDirectory,'env-plan.json'),JSON.stringify(result));
}catch{console.error('Environment patch rejected; check approved keys, dotenv round-trip, and inherited PM2 precedence privately.');process.exitCode=1;}
