// 本机真实验收：仅操作用户已授权的声音测试工程和 EZ Voice 验收时间线。
const {app,safeStorage}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Vault}=require('../lib/store.cjs'),{Media}=require('../lib/media.cjs'),{Engine}=require('../lib/engine.cjs');
const {LuaClient}=require('../lib/lua-client.cjs'),{ResolveBridge}=require('../lib/resolve.cjs');
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..'),reportFile=path.join(root,'artifacts/native-batch-report.json');
const report={startedAt:new Date().toISOString(),steps:[]};let client;
function record(name,result){report.steps.push({name,ok:true,result});fs.writeFileSync(reportFile,JSON.stringify(report,null,2));console.log(name,JSON.stringify(result));}
async function drained(engine){while(engine.running)await new Promise(r=>setTimeout(r,100));}
app.whenReady().then(async()=>{
  const vault=new Vault(path.join(app.getPath('appData'),'EZ Voice'),safeStorage),media=new Media(path.join(root,'runtime/ffmpeg'),path.join(root,'runtime/ffprobe'));
  client=new LuaClient(process.argv.find(x=>x.startsWith('--ez-bridge=')).slice('--ez-bridge='.length));
  const dir=path.join(root,'artifacts/native-batch-state-'+Date.now());report.stateDir=dir;
  const bridge=new ResolveBridge(client.root,dir,media.ffmpeg),engine=new Engine({dir,vault,media,bridge});
  const ctx=await engine.context();assert.equal(ctx.project,'声音测试');assert.match(ctx.timeline,/^EZ Voice 验收/);
  const timelines=(await engine.timelines()).filter(t=>/^EZ Voice 验收 (24|25)fps$/.test(t.name));assert.equal(timelines.length,2);
  // 复用上轮实际生成的音频，单独复测 25fps 少一帧问题，不再调用付费合成。
  const previousDir=path.join(root,'artifacts/native-state-1794846906160');
  const oldBridge=new ResolveBridge(client.root,previousDir,media.ffmpeg),old=new Engine({dir:previousDir,vault,media,bridge:oldBridge});
  const job=old.store.data.jobs.find(j=>j.id==='9399cf26-0a3a-4743-8864-79c94771f325');assert.ok(job);
  const fitted=await old.fill({jobIds:[job.id],fit:true});assert.ok(fitted[0].ok,JSON.stringify(fitted));
  const {timeline}=await bridge.context();
  let exact;for(const item of await timeline.GetItemListInTrack('audio',job.fill.trackIndex))if(await item.GetUniqueId()===job.fill.nodeId)exact={start:await item.GetStart(),end:await item.GetEnd()};
  assert.equal(exact.start,job.binding.start+job.offset);assert.equal(exact.end-exact.start,job.targetFrames);
  record('25fps 适配回填精确到帧',{...exact,frames:job.targetFrames});
  const common={mode:'track',timelineIds:timelines.map(t=>t.id),trackIndex:1};
  const all=await engine.scan(common),orange=await engine.scan({...common,color:'Orange'}),blue=await engine.scan({...common,color:'Blue'});
  assert.equal(orange.clips.length,4);assert.ok(orange.clips.every(c=>c.binding.color==='Orange'));assert.ok(blue.clips.every(c=>c.binding.color==='Blue'));
  assert.equal(orange.clips.length+blue.clips.length,all.clips.length);assert.equal(new Set(all.clips.map(c=>c.binding.id)).size,all.clips.length);
  assert.equal((await engine.context()).timelineId,ctx.timelineId);
  record('多时间线及颜色筛选',{all:all.clips.length,orange:orange.clips.length,blue:blue.clips.length,timelines:timelines.map(t=>t.name),activeUnchanged:true});
  const outputsExcluded=await engine.scan({...common,trackIndex:undefined});assert.equal(outputsExcluded.clips.length,all.clips.length);record('全部音轨排除已生成结果',{count:outputsExcluded.clips.length});
  await engine.analyze({sessionId:orange.id});await engine.background;
  assert.ok(orange.clips.every(c=>c.status==='ready'),JSON.stringify(orange.clips.map(c=>c.error)));assert.equal(orange.rows.length,4);
  assert.equal((await engine.context()).timelineId,ctx.timelineId);record('跨时间线真实导出和识别',{rows:orange.rows.map(r=>({timeline:r.binding.timelineName,start:r.binding.start+r.offset,text:r.text})),restored:true});
  const options={provider:'volc',voiceId:'zh_female_vv_uranus_bigtts',speed:1,model:'seed-tts-2.0'};
  const jobs=engine.generate({sessionId:orange.id,rowIds:orange.rows.map(r=>r.id),options});
  const double=engine.generate({sessionId:orange.id,rowIds:orange.rows.map(r=>r.id),options});assert.deepEqual(jobs.map(j=>j.id),double.map(j=>j.id));
  await drained(engine);assert.ok(jobs.every(j=>j.status==='complete'),JSON.stringify(jobs.map(j=>j.error)));record('跨时间线四句真实配音与防重复',{jobs:jobs.length,frames:jobs.map(j=>j.frames)});
  // 故意给第一项无效的原片段 ID，验证后续句子继续回填，失败项可单独恢复重试。
  const first=jobs[0],bindingId=first.binding.id;first.binding.id='validation-missing-source';
  const partial=await engine.fill({jobIds:jobs.map(j=>j.id),fit:true});assert.equal(partial[0].ok,false);assert.ok(partial.slice(1).every(r=>r.ok),JSON.stringify(partial));first.binding.id=bindingId;
  const retry=await engine.fill({jobIds:[first.id],fit:true});assert.equal(retry[0].ok,true,JSON.stringify(retry));
  const duplicate=await engine.fill({jobIds:jobs.map(j=>j.id),fit:true});assert.ok(duplicate.every(r=>r.ok));assert.ok(jobs.every(j=>j.fill.duplicate));
  assert.equal((await engine.context()).timelineId,ctx.timelineId);record('批量部分失败、单项重试、防重复回填',{partial,retry,duplicate,restored:true});
  const positions=[];
  for(const j of jobs)await bridge.inTimeline(j.binding,async()=>{const {timeline}=await bridge.context();let found;for(const item of await timeline.GetItemListInTrack('audio',j.fill.trackIndex))if(await item.GetUniqueId()===j.fill.nodeId)found={timeline:j.binding.timelineName,start:await item.GetStart(),end:await item.GetEnd()};assert.ok(found);assert.equal(found.start,j.binding.start+j.offset);assert.equal(found.end-found.start,j.targetFrames);positions.push(found);});
  record('逐条核对不同帧率的绝对位置与时长',positions);
  const before=await engine.scan(common);assert.deepEqual(before.clips.map(c=>c.binding),all.clips.map(c=>c.binding));record('原片段、颜色、素材裁剪范围保持一致',{clips:all.clips.length});
  report.ok=true;report.finishedAt=new Date().toISOString();
}).catch(e=>{report.ok=false;report.error=e.stack;console.error(e.stack);}).finally(()=>{fs.writeFileSync(reportFile,JSON.stringify(report,null,2));client?.close();app.exit(report.ok?0:1);});
