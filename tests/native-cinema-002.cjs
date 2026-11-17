// 手动执行的真实验收：使用用户授权的 RunningHub 账号，最多首次提交 3 段声音。
// 专用状态目录保存云端任务号；重跑只继续已提交任务，不自动重复付费。
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
// 可指定已安装目录复验：复用既有云任务，不重复上传或计费。
const pluginRoot=process.env.EZ_CINEMA_PLUGIN_ROOT||path.resolve(__dirname,'..');
const {Engine}=require(path.join(pluginRoot,'lib/engine.cjs')),{Vault}=require(path.join(pluginRoot,'lib/store.cjs')),{Media}=require(path.join(pluginRoot,'lib/media.cjs')),{LuaClient}=require(path.join(pluginRoot,'lib/lua-client.cjs')),{ResolveBridge}=require(path.join(pluginRoot,'lib/resolve.cjs'));
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..'),reportFile=path.join(root,'artifacts/cinema-002',process.env.EZ_CINEMA_PLUGIN_ROOT?'native-installed.json':'native.json');let client,vault;
const report={startedAt:new Date().toISOString(),pluginRoot,version:require(path.join(pluginRoot,'package.json')).version,steps:[],humanListening:'pending'};
function record(name,data){report.steps.push({name,...data});fs.writeFileSync(reportFile,JSON.stringify(report,null,2));console.log(JSON.stringify({name,...data}));}
app.whenReady().then(async()=>{
 const userDir=path.join(app.getPath('appData'),'EZ Voice'),dir=path.join(userDir,'validation/cinema-002'),arg=process.argv.find(x=>x.startsWith('--ez-bridge='));
 if(!arg||path.basename(arg.slice(12))!=='native-cinema-002')throw Error('必须使用 Cinema 002 独立验收桥接');
 vault=new Vault(userDir,safeStorage);client=new LuaClient(arg.slice(12));const media=new Media(path.join(pluginRoot,'runtime/ffmpeg'),path.join(pluginRoot,'runtime/ffprobe')),bridge=new ResolveBridge(client.root,dir,media.ffmpeg),e=new Engine({dir,vault,media,bridge});e.settings.runninghubSite='cn';
 const before=fs.readFileSync(path.join(userDir,'workspace.json')),ctx=await e.context();assert.equal(ctx.project,'声音测试');
 const timelines=(await e.timelines()).filter(t=>t.name.startsWith('EZ Voice Cinema 002 '));assert.equal(timelines.length,2);
 let s=e.store.data.sessions.find(x=>x.name==='Cinema 002 · 呼吸／咳嗽／整段');if(!s){s=await e.scan({mode:'track',trackIndex:1,timelineIds:timelines.map(t=>t.id),color:'Purple'});assert.equal(s.clips.length,3);s.name='Cinema 002 · 呼吸／咳嗽／整段';e.changed();}
 let asrCalls=0;const recognize=e.providers.recognize.bind(e.providers);e.providers.recognize=(...args)=>{asrCalls++;return recognize(...args);};
 if(!s.rows.length){await e.preparePerformance({sessionId:s.id});await e.background;assert.equal(s.rows.length,3,JSON.stringify(s.clips.map(c=>c.performanceError)));for(const r of s.rows)e.updateRow({sessionId:s.id,rowId:r.id,eventType:r.binding.name.startsWith('cough')?'cough':r.binding.name.startsWith('breath')?'breath':'whole'});}
 assert.equal(asrCalls,0);record('真实达芬奇跨时间线读取',{clips:s.clips.length,rows:s.rows.length,noAsr:true,emptyTexts:s.rows.every(r=>r.text===''),timecodeRestored:(await e.context()).timecode===ctx.timecode});
 let role=e.store.data.roles[0];if(!role){const user=JSON.parse(before),source=user.roles.find(r=>r.reference&&r.reference.duration>=3&&fs.existsSync(r.reference.file));assert.ok(source,'没有已有角色样音');role=await e.importReference(source.reference.file);}
 const options={provider:'runninghub',model:'convert',voiceMode:'reference',referenceRoleId:role.id,preserveEmotion:true,speed:1};
 for(const row of s.rows){
  let job=e.store.data.jobs.find(j=>j.rowId===row.id);
  if(!job)[job]=e.generate({sessionId:s.id,rowIds:[row.id],options});
  else if(job.status!=='complete'&&(job.remoteTaskId||job.generatedFile)&&!job.remoteTerminal)e.resumeJob({jobId:job.id});
  while(e.running)await new Promise(r=>setTimeout(r,1000));
  record('真实换声 '+row.eventType,{ok:job.status==='complete',status:job.status,error:job.error,jobId:job.id,taskId:job.remoteTaskId,source:row.sourceFile,file:job.file,duration:job.duration,originalDuration:row.frames*row.binding.fps.d/row.binding.fps.n,emptyText:job.params.text==='',independentReference:job.params.referenceFile!==job.params.sourceFile});
 }
 const jobs=e.store.data.jobs.filter(j=>j.status==='complete');assert.equal(jobs.length,3,'有真实生成未完成；任务号已保留，不重复提交');
 const fills=await e.fill({jobIds:jobs.map(j=>j.id)});assert.ok(fills.every(x=>x.ok),JSON.stringify(fills));
 const again=await e.fill({jobIds:jobs.map(j=>j.id)});assert.ok(again.every(x=>x.ok));assert.ok(jobs.every(j=>j.fill.duplicate));
 for(const job of jobs){await bridge.inTimeline(job.binding,async()=>{const {timeline}=await bridge.context(),items=await timeline.GetItemListInTrack('audio',job.fill.trackIndex);const matches=[];for(const item of items)if(await item.GetUniqueId()===job.fill.nodeId)matches.push(item);assert.equal(matches.length,1);assert.equal(await matches[0].GetStart(),job.binding.start);assert.equal(await matches[0].GetEnd()-await matches[0].GetStart(),job.frames);});}
 const originals=[];for(const t of timelines)originals.push(...await bridge.scan({type:'audio',tracks:[1],timelineId:t.id,color:'Purple'}));originals.sort((a,b)=>a.timelineId.localeCompare(b.timelineId)||a.start-b.start);assert.deepEqual(originals.map(b=>[b.id,b.start,b.end]),s.clips.map(c=>[c.binding.id,c.binding.start,c.binding.end]));
 assert.equal((await e.context()).timelineId,ctx.timelineId);assert.equal((await e.context()).timecode,ctx.timecode);assert.deepEqual(fs.readFileSync(path.join(userDir,'workspace.json')),before);
 record('真实回填与保护',{filled:jobs.length,duplicatePrevented:true,sourceClipsUnchanged:true,playheadRestored:true,userWorkspaceSha256:crypto.createHash('sha256').update(before).digest('hex'),placements:jobs.map(j=>({kind:j.params.eventType,track:j.fill.trackIndex,start:j.binding.start,frames:j.frames}))});report.ok=true;
}).catch(e=>{report.ok=false;report.error=vault?vault.redact(e.message):e.message;console.error(report.error);}).finally(()=>{report.finishedAt=new Date().toISOString();fs.writeFileSync(reportFile,JSON.stringify(report,null,2));client?.close();app.exit(report.ok?0:1);});
