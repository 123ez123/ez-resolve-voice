// 使用已生成的真实任务，验证台词识别和达芬奇回填；不重复生成付费声音。
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Vault}=require('../lib/store.cjs'),{Media}=require('../lib/media.cjs'),{Engine}=require('../lib/engine.cjs'),{LuaClient}=require('../lib/lua-client.cjs'),{ResolveBridge}=require('../lib/resolve.cjs');
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..'),userDir=path.join(app.getPath('appData'),'EZ Voice'),dir=path.join(userDir,'validation/performance-04'),report={steps:[]};let client,vault;
app.whenReady().then(async()=>{
 vault=new Vault(userDir,safeStorage);const media=new Media(path.join(root,'runtime/ffmpeg'),path.join(root,'runtime/ffprobe'));
 const bridgeArg=process.argv.find(a=>a.startsWith('--ez-bridge='));if(!bridgeArg)throw Error('请使用独立验收桥接，不要共用工作台正在使用的桥接目录');if(!path.basename(bridgeArg.slice(12)).startsWith('native-performance-'))throw Error('验收必须使用独立的 native-performance- 桥接目录');client=new LuaClient(bridgeArg.slice(12));const bridge=new ResolveBridge(client.root,dir,media.ffmpeg),e=new Engine({dir,vault,media,bridge});
 const ctx=await e.context();assert.equal(ctx.project,'声音测试');const before=fs.readFileSync(path.join(userDir,'workspace.json'));
 const jobs=e.store.data.jobs.filter(j=>j.status==='complete');
 for(const j of jobs){
   let recognition=j.validationTranscript;
   if(!recognition){const wav=path.join(dir,'asr-'+j.id+'.wav'),bytes=await media.asr(j.file,wav);const rows=await e.providers.recognize(bytes);recognition=rows.map(r=>r.text).join('');j.validationTranscript=recognition;e.changed();}
   const normal=s=>s.replace(/[\p{P}\p{Z}\s]/gu,'');const transcriptMatches=normal(recognition)===normal(j.params.text);report.steps.push({model:j.params.model,transcriptMatches,recognition,duration:j.duration});
 }
 report.qualityOk=report.steps.every(x=>x.transcriptMatches);
 const passed=report.steps.filter(x=>x.transcriptMatches).map(x=>x.model);const job=jobs.find(j=>passed.includes(j.params.model));assert.ok(job,'没有台词识别匹配的结果，未执行回填');const result=await e.fill({jobIds:[job.id]});assert.equal(result[0].ok,true,result[0].error);
 const again=await e.fill({jobIds:[job.id]});assert.equal(again[0].ok,true,again[0].error);
 const found=await bridge.inTimeline(job.binding,async()=>{const {timeline}=await bridge.context();const items=await timeline.GetItemListInTrack('audio',job.fill.trackIndex);const matches=[];for(const item of items)if(await item.GetUniqueId()===job.fill.nodeId)matches.push({start:await item.GetStart(),end:await item.GetEnd()});return matches;});
 assert.equal(found.length,1);assert.equal(found[0].start,job.binding.start+job.offset);assert.equal(found[0].end-found[0].start,job.frames);
 assert.equal((await e.context()).timecode,ctx.timecode);assert.equal((await e.context()).timelineId,ctx.timelineId);assert.deepEqual(fs.readFileSync(path.join(userDir,'workspace.json')),before);
 report.fill={ok:true,model:job.params.model,start:found[0].start,frames:job.frames,track:job.fill.trackIndex,noDuplicate:true,playheadRestored:true,userWorkspacePreserved:true};report.ok=true;
}).catch(e=>{report.ok=false;report.error=vault?vault.redact(e.message):e.message;}).finally(()=>{fs.writeFileSync(path.join(root,'artifacts/performance-04/native-fill.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));client?.close();app.exit(report.ok?0:1);});
