const {app,safeStorage}=require('electron'),path=require('node:path'),fs=require('node:fs'),{Vault}=require('../lib/store.cjs'),{Providers}=require('../lib/providers.cjs');
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
app.whenReady().then(async()=>{
 const dir=path.join(app.getPath('appData'),'EZ Voice'),v=new Vault(dir,safeStorage),p=new Providers(v);
 const store=JSON.parse(fs.readFileSync(path.join(dir,'validation/performance-04/workspace.json')));
 function safe(value){if(typeof value==='string'){if(value.startsWith('https://'))return 'HOST:'+new URL(value).hostname;return v.redact(value).slice(0,2000);}if(Array.isArray(value))return value.map(safe);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!/apikey|token/i.test(k)).map(([k,x])=>[k,safe(x)]));return value;}
 for(const j of store.jobs){if(!j.remoteTaskId)continue;const result=await p.json('https://www.runninghub.cn/openapi/v2/query',{taskId:j.remoteTaskId},{Authorization:'Bearer '+v.get('runninghub'),'Content-Type':'application/json'});console.log(j.params.model,JSON.stringify(safe(result)));}
}).catch(e=>console.error(e.message)).finally(()=>app.exit());
