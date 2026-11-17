// 有费用的真实声音验证：只在用户已授权的本机手动运行。固定检查点防止重复提交。
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {Vault}=require('../lib/store.cjs'),{Engine}=require('../lib/engine.cjs'),{Media}=require('../lib/media.cjs');
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..'),dir=path.join(app.getPath('appData'),'EZ Voice','validation','performance-04'),reportPath=path.join(root,'artifacts/performance-04/native-cloud.json');
fs.mkdirSync(path.dirname(reportPath),{recursive:true});let vault;
const report={startedAt:new Date().toISOString(),steps:[],stateDir:dir};
function log(name,details){report.steps.push({name,...details});fs.writeFileSync(reportPath,JSON.stringify(report,null,2));console.log(JSON.stringify({name,...details}));}
app.whenReady().then(async()=>{
  const userDir=path.join(app.getPath('appData'),'EZ Voice');vault=new Vault(userDir,safeStorage);const media=new Media(path.join(root,'runtime/ffmpeg'),path.join(root,'runtime/ffprobe'));
  const e=new Engine({dir,vault,media});await e.configure({runninghubSite:'cn'});
  await e.providers.runninghub.test();log('RunningHub 国内站账户',{ok:true});
  const text='你终于回来了，我一直在等你。';
  for(const [name,instruction] of [['angry','用克制但明显愤怒的语气说这句话'],['happy','用激动开心、终于团聚的语气说这句话']]){
    const file=path.join(dir,name+'.wav');if(!fs.existsSync(file)){const bytes=await e.providers.synthesize({provider:'volc',voiceId:'zh_female_vv_uranus_bigtts',text,instruction});const raw=path.join(dir,name+'.mp3');fs.writeFileSync(raw,bytes);await media.normalize(raw,file);}
    log('火山文字情绪 '+name,{ok:true,duration:(await media.probe(file)).duration,file});
  }
  if(!e.store.data.sessions.length){
    const user=JSON.parse(fs.readFileSync(path.join(userDir,'workspace.json'))),source=user.sessions.flatMap(s=>s.rows).find(r=>r.frames>50&&fs.existsSync(r.sourceFile));assert.ok(source);
    const session={id:crypto.randomUUID(),name:'录音表演验证',context:{project:'声音测试',timeline:'表演跟随'},clips:[],rows:[]};
    for(const model of ['indextts2','advanced','convert'])session.rows.push({...source,id:crypto.randomUUID(),text,originalText:source.originalText,revision:1,overrides:{},performance:{id:model,file:path.join(dir,model==='advanced'?'happy.wav':'angry.wav'),text,duration:3,enabled:true}});
    e.store.data.sessions=[session];e.changed();
  }
  const s=e.store.data.sessions[0];
  for(const [index,model] of ['indextts2','advanced','convert'].entries()){
    const row=s.rows[index],old=e.store.data.jobs.find(j=>j.rowId===row.id);
    let j=old;
    if(j&&model==='advanced'&&j.status==='failed'&&!j.mappingFixed){j.remoteTerminal=true;[j]=e.generate({sessionId:s.id,rowIds:[row.id],options:{provider:'runninghub',voiceMode:'original',model,preserveEmotion:true,speed:1},force:true});j.mappingFixed=true;e.changed();}
    if(!j){[j]=e.generate({sessionId:s.id,rowIds:[row.id],options:{provider:'runninghub',voiceMode:'original',model,preserveEmotion:true,speed:1}});}
    else if(j.status!=='complete'&&(j.remoteTaskId||j.generatedFile)&&!j.remoteTerminal)e.resumeJob({jobId:j.id});
    while(e.running)await new Promise(r=>setTimeout(r,1000));
    log('RunningHub '+model,{ok:j.status==='complete',status:j.status,error:j.error,taskId:j.remoteTaskId,duration:j.duration,file:j.file,separateTimbreAndPerformance:j.params.referenceFile!==j.params.performanceFile});
  }
  report.ok=report.steps.every(x=>x.ok);report.finishedAt=new Date().toISOString();
}).catch(e=>{report.ok=false;report.error=vault?vault.redact(e.message):e.message;console.error(report.error);}).finally(()=>{fs.writeFileSync(reportPath,JSON.stringify(report,null,2));app.exit(report.ok?0:1);});
