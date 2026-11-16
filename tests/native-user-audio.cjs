// 用户新增的蓝色音频：真实导出/识别全部片段，只挑三句生成并回填做端到端验证。
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Vault}=require('../lib/store.cjs'),{Media}=require('../lib/media.cjs'),{Engine}=require('../lib/engine.cjs'),{LuaClient}=require('../lib/lua-client.cjs'),{ResolveBridge}=require('../lib/resolve.cjs');
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..'),reportFile=path.join(root,'artifacts/native-user-audio-report.json'),report={startedAt:new Date().toISOString(),steps:[]};let client;
function record(name,data){report.steps.push({name,ok:true,data});fs.writeFileSync(reportFile,JSON.stringify(report,null,2));console.log(name,JSON.stringify(data));}
app.whenReady().then(async()=>{
  const dir=process.argv.find(x=>x.startsWith('--state='))?.slice(8)||path.join(root,'artifacts/native-user-state-'+Date.now());report.stateDir=dir;
  const vault=new Vault(path.join(app.getPath('appData'),'EZ Voice'),safeStorage),media=new Media(path.join(root,'runtime/ffmpeg'),path.join(root,'runtime/ffprobe'));
  client=new LuaClient(process.argv.find(x=>x.startsWith('--ez-bridge=')).slice(12));
  const bridge=new ResolveBridge(client.root,dir,media.ffmpeg),engine=new Engine({dir,vault,media,bridge});
  const context=await engine.context();assert.equal(context.project,'声音测试');
  const tl=(await engine.timelines()).find(t=>t.name==='EZ Voice 验收 25fps');assert.ok(tl);
  const s=engine.store.data.sessions.find(x=>x.name==='验收 · 用户新增蓝色音频')||await engine.scan({mode:'track',timelineIds:[tl.id],trackIndex:1,color:'Blue'});
  s.clips=s.clips.filter(c=>c.binding.name!=='source.wav');assert.ok(s.clips.length>=6);s.name='验收 · 用户新增蓝色音频';engine.changed();
  record('读取新增蓝色片段',{count:s.clips.length,ranges:s.clips.map(c=>({start:c.binding.start,end:c.binding.end,sourceStart:c.binding.sourceStart,sourceEnd:c.binding.sourceEnd}))});
  await engine.analyze({sessionId:s.id});await engine.background;assert.ok(s.clips.every(c=>c.status==='ready'),JSON.stringify(s.clips.map(c=>c.error)));assert.ok(s.rows.length>=s.clips.length);
  const durations=[];for(const c of s.clips){const info=await media.probe(c.sourceFile);const expected=(c.binding.end-c.binding.start)*c.binding.fps.d/c.binding.fps.n;assert.ok(Math.abs(info.duration-expected)<1/48000+0.000001);durations.push({frames:c.binding.end-c.binding.start,seconds:info.duration,sentences:s.rows.filter(r=>r.clipId===c.id).length});}
  assert.equal((await engine.context()).timelineId,context.timelineId);record('全部新增音频真实取音与分句识别',{rows:s.rows.length,durations,restored:true});
  const picks=s.clips.slice(0,3).map(c=>s.rows.find(r=>r.clipId===c.id));assert.ok(picks.every(Boolean));
  const jobs=engine.generate({sessionId:s.id,rowIds:picks.map(r=>r.id),options:{provider:'volc',voiceId:'zh_female_vv_uranus_bigtts',model:'seed-tts-2.0',speed:1}});
  while(engine.running)await new Promise(r=>setTimeout(r,100));assert.ok(jobs.every(j=>j.status==='complete'),JSON.stringify(jobs.map(j=>j.error)));
  const fills=await engine.fill({jobIds:jobs.map(j=>j.id)});assert.ok(fills.every(f=>f.ok),JSON.stringify(fills));
  record('三个不同源片段首句真实配音与原位回填',{jobs:jobs.map(j=>({frames:j.frames,start:j.binding.start+j.offset,track:j.fill.trackIndex})),fills});
  const asr=await engine.testConnection({provider:'asr'});record('设置页识别连接测试',asr);
  const translate=await engine.testConnection({provider:'translation'});record('设置页翻译连接测试',{success:!!translate.message});
  const tts=await engine.testConnection({provider:'volc'});record('设置页火山配音连接测试',tts);
  assert.equal((await engine.context()).timelineId,context.timelineId);report.ok=true;report.finishedAt=new Date().toISOString();
}).catch(e=>{report.ok=false;report.error=e.stack;console.error(e.stack);}).finally(()=>{fs.writeFileSync(reportFile,JSON.stringify(report,null,2));client?.close();app.exit(report.ok?0:1);});
