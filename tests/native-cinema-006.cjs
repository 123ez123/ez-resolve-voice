// 只读正式工作台；对本轮界面产生的两条结果做格式与真实转写核对，不创建配音任务。
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Vault}=require('../lib/store.cjs'),{Providers}=require('../lib/providers.cjs'),{Media}=require('../lib/media.cjs');
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const dir=path.resolve(__dirname,'../artifacts/cinema-006'),file=path.join(dir,'cloud-validation.json');let vault,report=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{jobs:[],humanListening:'pending'};
const save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2)),normal=s=>s.replace(/[^\p{L}\p{N}]/gu,'');
app.whenReady().then(async()=>{
 const user=path.join(app.getPath('appData'),'EZ Voice'),state=JSON.parse(fs.readFileSync(path.join(user,'workspace.json'))),session=state.sessions.find(s=>s.context.timeline==='EZ Voice Cinema 006 新手验收'&&s.rows.length===6);
 assert.ok(session,'请先完成 Cinema 006 的界面配音测试');const jobs=state.jobs.filter(j=>j.sessionId===session.id);assert.ok(jobs.length>=2&&jobs.length<=3,'只允许首次两句及人工触发的一次复核版本');
 vault=new Vault(user,safeStorage);const providers=new Providers(vault),runtime='/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/com.ez.voice/runtime',media=new Media(path.join(runtime,'ffmpeg'),path.join(runtime,'ffprobe'));
 for(const job of jobs){const row=session.rows.find(r=>r.id===job.rowId);assert.equal(job.status,'complete');assert.equal(job.params.voiceMode,'original');assert.equal(job.params.referenceFile,row.sourceFile);assert.equal(job.params.model,'indextts2');assert.equal(job.params.preserveEmotion,row.text==='我听见了，先别回头。');assert.ok(job.remoteTaskId);assert.equal(job.submissionPending,false);assert.ok(job.fill?.nodeId);
  let item=report.jobs.find(j=>j.id===job.id);if(!item){item={id:job.id,text:row.text,preserveEmotion:job.params.preserveEmotion,originalReference:true,remoteTaskSaved:true,duplicateFill:!!job.fill.duplicate,targetFrames:job.targetFrames};report.jobs.push(item);save();}
  item.audio=await media.probe(job.file);if(!item.transcript){const pcm=await media.asr(job.file,path.join(dir,'verify-'+job.id+'.wav'));const result=await providers.recognize(pcm,{requestId:item.asrId,onSubmitted:id=>{item.asrId=id;save();}});item.transcript=result.map(r=>r.text).join('');save();}
  item.transcriptMatched=normal(item.transcript)===normal(item.text);save();
 }
 report.version=require('../package.json').version;const selectedIds=session.rows.filter(r=>r.selected).map(r=>r.preferredJobId);report.currentJobs=selectedIds;report.historicalMismatchCount=report.jobs.filter(j=>!j.transcriptMatched).length;report.ok=selectedIds.every(id=>report.jobs.find(j=>j.id===id)?.transcriptMatched);report.allAttemptsMatched=report.jobs.every(j=>j.transcriptMatched);report.finishedAt=new Date().toISOString();save();delete report.error;save();console.log(JSON.stringify({ok:report.ok,count:report.jobs.length,transcriptsMatched:report.ok,humanListening:'pending'}));
}).catch(e=>{report.ok=false;report.error=vault?vault.redact(e.message):e.message;save();console.error(report.error);process.exitCode=1;}).finally(()=>app.exit(report.ok?0:1));
