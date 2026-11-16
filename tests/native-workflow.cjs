// 真实验收程序：只允许用户的「声音测试」工程和专用 EZ Voice 验收时间线。
const {app,safeStorage}=require('electron');const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..'),{Vault}=require('../lib/store.cjs'),{Media}=require('../lib/media.cjs'),{Engine}=require('../lib/engine.cjs'),{LuaClient}=require('../lib/lua-client.cjs'),{ResolveBridge}=require('../lib/resolve.cjs');
let client;const report={startedAt:new Date().toISOString(),steps:[]};
function record(name,result){report.steps.push({name,ok:true,result});fs.writeFileSync(path.join(root,'artifacts/native-report.json'),JSON.stringify(report,null,2));console.log(name,JSON.stringify(result));}
async function done(e){while(e.running)await new Promise(r=>setTimeout(r,100));}
app.whenReady().then(async()=>{
  const userDir=path.join(app.getPath('appData'),'EZ Voice'),vault=new Vault(userDir,safeStorage);vault.importBootstrap();
  const dir=path.join(root,'artifacts','native-state-'+Date.now());fs.mkdirSync(dir,{recursive:true});report.stateDir=dir;
  client=new LuaClient(process.argv.find(x=>x.startsWith('--ez-bridge=')).split('=').slice(1).join('='));
  const media=new Media(path.join(root,'runtime/ffmpeg'),path.join(root,'runtime/ffprobe'));
  const bridge=new ResolveBridge(client.root,dir,media.ffmpeg),engine=new Engine({dir,vault,media,bridge});
  const ctx=await engine.context();assert.equal(ctx.project,'声音测试');assert.match(ctx.timeline,/^EZ Voice 验收/);record('脚本桥接连接',ctx);
  const head=await engine.scan({mode:'playhead',trackIndex:1});assert.equal(head.clips.length,1);record('播放头单片读取',{count:head.clips.length,start:head.clips[0].binding.start});
  const s=await engine.scan({mode:'track',trackIndex:1});assert.equal(s.clips.length,3);record('角色整轨读取',{starts:s.clips.map(c=>c.binding.start)});
  await engine.analyze({sessionId:s.id});await engine.background;
  assert.deepEqual(s.clips.map(c=>c.status),['ready','ready','ready'],JSON.stringify(s.clips.map(c=>c.error)));assert.ok(s.rows.length>=3);record('真实取音与分句识别',{rows:s.rows.map(r=>({text:r.text,start:r.binding.start+r.offset}))});
  const after=await engine.context();assert.equal(after.timeline,ctx.timeline);record('导出后恢复时间线',{timeline:after.timeline});
  const role=await engine.importReference(path.join(root,'artifacts/live/source.wav'));
  const options={provider:'volc',voiceId:'zh_female_vv_uranus_bigtts',model:'seed-tts-2.0',speed:1,resource:'seed-tts-2.0',instruction:'自然、平静地说。'};
  engine.saveRole({id:role.id,name:'验收角色',options});record('外部样音与角色保存',{duration:role.reference.duration});
  const jobs=engine.generate({sessionId:s.id,rowIds:s.rows.map(r=>r.id),options});
  const repeated=engine.generate({sessionId:s.id,rowIds:s.rows.map(r=>r.id),options});assert.deepEqual(jobs.map(j=>j.id),repeated.map(j=>j.id));
  await done(engine);assert.ok(jobs.every(j=>j.status==='complete'),JSON.stringify(jobs.map(j=>j.error)));record('真实批量配音及重复点击',{jobs:jobs.map(j=>({id:j.id,duration:j.duration,frames:j.frames,timing:j.timing}))});
  const fills=await engine.fill({jobIds:jobs.map(j=>j.id)});assert.ok(fills.every(f=>f.ok),JSON.stringify(fills));record('原位回填完整声音',fills);
  const again=await engine.fill({jobIds:jobs.map(j=>j.id)});assert.ok(again.every(f=>f.ok));assert.ok(jobs.every(j=>j.fill.duplicate));record('重复回填不重复插入',again);
  const muted=await engine.mute({sessionId:s.id,muted:true});assert.ok(muted.every(x=>!x.error),JSON.stringify(muted));
  const restored=await engine.mute({sessionId:s.id,muted:false});assert.ok(restored.every(x=>!x.error));record('静音与恢复原声',{muted,restored});
  const line=s.rows[0],translated=await engine.translate({sessionId:s.id,rowIds:[line.id],language:'英语'});assert.notEqual(line.text,line.originalText);record('真实逐句翻译',{translated});
  const stale=await engine.fill({jobIds:[jobs[0].id]});assert.equal(stale[0].ok,false);record('阻止过期版本回填',stale);
  const [newJob]=engine.generate({sessionId:s.id,rowIds:[line.id],options});await done(engine);assert.equal(newJob.status,'complete',newJob.error);
  const fit=await engine.fill({jobIds:[newJob.id],fit:true});if(newJob.duration/(line.frames*line.binding.fps.d/line.binding.fps.n)>1.35){assert.equal(fit[0].ok,false);assert.match(fit[0].error,/35%/);record('超长声音禁止强行压缩',fit);engine.updateRow({sessionId:s.id,rowId:line.id,text:'Keep the original position.'});const [shortJob]=engine.generate({sessionId:s.id,rowIds:[line.id],options});await done(engine);assert.equal(shortJob.status,'complete',shortJob.error);const shortFit=await engine.fill({jobIds:[shortJob.id],fit:true});assert.ok(shortFit[0].ok,JSON.stringify(shortFit));record('短句适配原时长',shortFit);}else{assert.ok(fit[0].ok,JSON.stringify(fit));record('编辑翻译后新版本及适配时长',fit);}
  const originalItems=await bridge.scan({type:'audio',tracks:[1]});assert.equal(originalItems.length,3);assert.deepEqual(originalItems.map(i=>i.start),s.clips.map(c=>c.binding.start));record('原音轨完整保留',{count:originalItems.length});
  report.finishedAt=new Date().toISOString();report.ok=true;report.stateDir=dir;fs.writeFileSync(path.join(root,'artifacts/native-report.json'),JSON.stringify(report,null,2));
}).catch(e=>{report.ok=false;report.error=e.message;fs.writeFileSync(path.join(root,'artifacts/native-report.json'),JSON.stringify(report,null,2));console.error(e.message);process.exitCode=1;}).finally(()=>{client?.close();app.exit(report.ok?0:1);});
