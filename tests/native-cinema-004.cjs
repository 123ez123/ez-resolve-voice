// 手动真机验收：只在“声音测试”工程运行。独立状态持久化任务号，重跑不盲目重复付费。
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const plugin='/Library/Application Support/Blackmagic Design/DaVinci Resolve/Workflow Integration Plugins/com.ez.voice';
const {Engine}=require(path.join(plugin,'lib/engine.cjs')),{Vault}=require(path.join(plugin,'lib/store.cjs')),{Media}=require(path.join(plugin,'lib/media.cjs')),{LuaClient}=require(path.join(plugin,'lib/lua-client.cjs')),{ResolveBridge}=require(path.join(plugin,'lib/resolve.cjs'));
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..'),reportFile=path.join(root,'artifacts/cinema-004/native.json');
const report={startedAt:new Date().toISOString(),version:require(path.join(plugin,'package.json')).version,steps:[],humanTimbreEmotionListening:'pending'};
let client,vault;const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function record(name,data){report.steps.push({name,...data});fs.writeFileSync(reportFile,JSON.stringify(report,null,2));console.log(JSON.stringify({name,...data}));}
app.whenReady().then(async()=>{
 const userDir=path.join(app.getPath('appData'),'EZ Voice'),dir=path.join(userDir,'validation/cinema-004');
 const argument=process.argv.find(x=>x.startsWith('--ez-bridge='));assert.ok(argument&&path.basename(argument.slice(12))==='native-cinema-004','需要独立验证桥接');
 vault=new Vault(userDir,safeStorage);client=new LuaClient(argument.slice(12));
 const media=new Media(path.join(plugin,'runtime/ffmpeg'),path.join(plugin,'runtime/ffprobe')),bridge=new ResolveBridge(client.root,dir,media.ffmpeg),e=new Engine({dir,vault,media,bridge});e.settings.runninghubSite='cn';
 const before=fs.readFileSync(path.join(userDir,'workspace.json')),ctx=await e.context();assert.equal(ctx.project,'声音测试');assert.equal(await (await bridge.context()).project.IsRenderingInProgress(),false);
 const timelines=(await e.timelines()).filter(t=>/^EZ Voice 验收 (24|25)fps$/.test(t.name));assert.equal(timelines.length,2);
 const common={mode:'track',trackIndex:1,timelineIds:timelines.map(t=>t.id)};
 const blue=await e.scan({...common,color:'Blue'}),orange=await e.scan({...common,color:'Orange'});
 assert.notEqual(blue.id,orange.id);assert.ok(blue.clips.length&&orange.clips.length);assert.ok(blue.clips.every(c=>c.binding.color==='Blue'));assert.ok(orange.clips.every(c=>c.binding.color==='Orange'));assert.equal(new Set(blue.clips.map(c=>c.binding.timelineId)).size,2);
 const originalBindings=blue.clips.concat(orange.clips).map(c=>c.binding);
 record('多时间线按颜色隔离',{blue:blue.clips.length,orange:orange.clips.length,timelines:2,independentSessions:true});
 let s=e.store.data.sessions.find(s=>s.name==='Cinema 004 · 原音色与整段身份');
 if(!s){s=await e.scan({mode:'playhead',trackIndex:1});assert.equal(s.clips.length,1);s.name='Cinema 004 · 原音色与整段身份';e.changed();}
 const clip=s.clips[0];
 let role=e.store.data.roles[0];if(!role){const roles=JSON.parse(before).roles;const reference=roles.find(r=>r.reference?.duration>=3&&fs.existsSync(r.reference.file));assert.ok(reference,'缺少已授权角色样音');role=await e.importReference(reference.reference.file);}
 if(!s.rows.length){e.setClipVoice({sessionId:s.id,clipId:clip.id,voiceMode:'reference',referenceRoleId:role.id});await e.analyze({sessionId:s.id});await e.background;assert.equal(clip.status,'ready',clip.error);assert.ok(s.rows.length);assert.ok(s.rows.every(r=>r.overrides.referenceRoleId===role.id));}
 record('真实识别与片段身份继承',{rows:s.rows.length,clip:s.clips.length,hasSavedVoice:!!clip.voice});
 let row=s.rows.find(r=>r.id===s.validationRowId);
 if(!row){row=s.rows.find(r=>r.frames*r.binding.fps.d/r.binding.fps.n>=4&&r.frames*r.binding.fps.d/r.binding.fps.n<=10)||s.rows[0];s.validationRowId=row.id;e.updateRow({sessionId:s.id,rowId:row.id,text:'我听见了，先别回头。'});}
 const text=row.text,options={provider:'runninghub',model:'indextts2',voiceMode:'original',speed:1,preserveEmotion:false};
 for(const spec of [{name:'reference-on',mode:'reference',emotion:true},{name:'original-off',mode:'original',emotion:false},{name:'original-on',mode:'original',emotion:true}]){
   let job=e.store.data.jobs.find(j=>j.validationCase===spec.name);
   if(!job){
     e.setClipVoice({sessionId:s.id,clipId:clip.id,voiceMode:spec.mode,referenceRoleId:role.id});
     e.updateRow({sessionId:s.id,rowId:row.id,overrides:{...row.overrides,preserveEmotion:spec.emotion}});
     [job]=e.generate({sessionId:s.id,rowIds:[row.id],options});job.validationCase=spec.name;e.changed();
     const again=e.generate({sessionId:s.id,rowIds:[row.id],options});assert.equal(again[0].id,job.id);
   }else if(job.status!=='complete'){
     assert.ok((job.remoteTaskId||job.generatedFile)&&!job.remoteTerminal,'已有任务未成功且不能安全自动重试');e.resumeJob({jobId:job.id});
   }
   while(e.running)await new Promise(r=>setTimeout(r,1000));assert.equal(job.status,'complete',job.error);assert.ok(fs.existsSync(job.file));
   assert.equal(job.params.preserveEmotion,spec.emotion);assert.equal(job.params.voiceMode,spec.mode);assert.equal(job.params.text,text);
   assert.equal(job.params.referenceFile,spec.mode==='original'?row.sourceFile:role.reference.file);
   const info=await media.probe(job.file);assert.ok(info.duration>0);
   if(!job.validationTranscript){const pcm=await media.asr(job.file,path.join(dir,'verify-'+job.id+'.wav'));job.validationTranscript=(await e.providers.recognize(pcm,{})).map(u=>u.text).join('');e.changed();}
   const normalize=v=>v.replace(/[^\p{L}\p{N}]/gu,'');assert.equal(normalize(job.validationTranscript),normalize(text),'生成台词与目标不一致');
   record('真实配音 '+spec.name,{ok:true,jobId:job.id,duration:info.duration,transcriptMatched:true,referenceCorrect:true,emotion:spec.emotion,file:job.file});
 }
 const job=e.store.data.jobs.find(j=>j.validationCase==='original-on');
 const fill=await e.fill({jobIds:[job.id],fit:true});assert.equal(fill[0].ok,true,fill[0].error);
 const again=await e.fill({jobIds:[job.id],fit:true});assert.equal(again[0].ok,true);assert.equal(job.fill.duplicate,true);
 await bridge.inTimeline(job.binding,async()=>{const {timeline}=await bridge.context();const items=await timeline.GetItemListInTrack('audio',job.fill.trackIndex);const matches=[];for(const item of items)if(await item.GetUniqueId()===job.fill.nodeId)matches.push(item);assert.equal(matches.length,1);assert.equal(await matches[0].GetStart(),job.binding.start+job.offset);assert.equal(await matches[0].GetEnd()-await matches[0].GetStart(),job.targetFrames);});
 record('真实回填',{ok:true,start:job.binding.start+job.offset,frames:job.targetFrames,track:job.fill.trackIndex,duplicatePrevented:true});
 const afterSources=[];for(const timeline of timelines)afterSources.push(...await bridge.scan({type:'audio',tracks:[1],timelineId:timeline.id}));
 for(const old of originalBindings){const now=afterSources.find(b=>b.id===old.id&&b.timelineId===old.timelineId);assert.ok(now);assert.deepEqual([now.start,now.end,now.color,now.mediaId],[old.start,old.end,old.color,old.mediaId]);}
 const after=await e.context();assert.equal(after.timelineId,ctx.timelineId);assert.equal(after.timecode,ctx.timecode);assert.equal(sha(fs.readFileSync(path.join(userDir,'workspace.json'))),sha(before));
 record('原片段与用户工作台保护',{sourceClips:originalBindings.length,originalPositionsUnchanged:true,playheadRestored:true,userWorkspaceUnchanged:true});report.ok=true;
}).catch(error=>{report.ok=false;report.error=vault?vault.redact(error.message):error.message;console.error(report.error);}).finally(()=>{report.finishedAt=new Date().toISOString();fs.writeFileSync(reportFile,JSON.stringify(report,null,2));client?.close();app.exit(report.ok?0:1);});
