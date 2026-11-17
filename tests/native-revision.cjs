// 真实达芬奇验证。使用独立状态，读取用户授权测试工程；不覆盖正式工作台的数据。
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {Vault}=require('../lib/store.cjs'),{Media}=require('../lib/media.cjs'),{Engine}=require('../lib/engine.cjs'),{LuaClient}=require('../lib/lua-client.cjs'),{ResolveBridge}=require('../lib/resolve.cjs');
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..'),reportFile=path.join(root,'artifacts/revision-03/native-report.json'),report={startedAt:new Date().toISOString(),steps:[]};let client;
function record(name,data){report.steps.push({name,ok:true,data});fs.writeFileSync(reportFile,JSON.stringify(report,null,2));console.log(name,JSON.stringify(data));}
app.whenReady().then(async()=>{
 const userDir=path.join(app.getPath('appData'),'EZ Voice'),dir=path.join(userDir,'validation','revision-03-'+Date.now());report.stateDir=dir;
 const vault=new Vault(userDir,safeStorage),media=new Media(path.join(root,'runtime/ffmpeg'),path.join(root,'runtime/ffprobe'));
 client=new LuaClient(process.argv.find(x=>x.startsWith('--ez-bridge=')).slice(12));const bridge=new ResolveBridge(client.root,dir,media.ffmpeg);
 const e=new Engine({dir,vault,media,bridge,defaultOutputDirectory:path.join(app.getPath('documents'),'EZ Voice','配音输出')});const ctx=await e.context();assert.equal(ctx.project,'声音测试');
 const choices=await e.listReferences({mode:'timeline'});assert.ok(choices.length);const choice=choices.find(c=>c.name.startsWith('FH_ST_'))||choices[0];
 const role=await e.captureReference({choiceId:choice.choiceId});assert.ok(fs.existsSync(role.reference.file));assert.ok(role.reference.duration>0);const again=await e.captureReference({choiceId:choice.choiceId});assert.equal(again.id,role.id);
 record('播放头拾取音色与重复拾取复用',{choices:choices.length,duration:role.reference.duration,roles:e.store.data.roles.length});
 const pools=await e.listReferences({mode:'pool'});assert.ok(pools.length);record('媒体池声音读取',{count:pools.length});
 assert.equal((await e.context()).timecode,ctx.timecode);assert.equal((await e.context()).timelineId,ctx.timelineId);
 const user=JSON.parse(fs.readFileSync(path.join(userDir,'workspace.json'),'utf8')),source=user.sessions.find(s=>s.rows.length===48);assert.ok(source,'找不到 48 句用户音频测试批次');
 const session=JSON.parse(JSON.stringify(source));session.id=crypto.randomUUID();session.name='0.3 功能验证';session.rows=session.rows.slice(0,2);session.clips=session.clips.filter(c=>session.rows.some(r=>r.clipId===c.id));e.store.data.sessions=[session];e.changed();
 const first=session.rows[0],opts={provider:'volc',voiceMode:'preset',voiceId:'zh_female_vv_uranus_bigtts',model:'seed-tts-2.0',speed:1};
 e.updateRow({sessionId:session.id,rowId:first.id,text:'这是新版配音流程的验证声音。'});
 const [a]=e.generate({sessionId:session.id,rowIds:[first.id],options:opts});while(e.running)await new Promise(r=>setTimeout(r,100));assert.equal(a.status,'complete',a.error);assert.ok(fs.existsSync(e.outputFile({jobId:a.id})));
 const custom=path.join(dir,'自定义输出');await e.configure({outputDirectory:custom});
 const [b]=e.generate({sessionId:session.id,rowIds:[first.id],options:{...opts,speed:1.1},force:true});while(e.running)await new Promise(r=>setTimeout(r,100));assert.equal(b.status,'complete',b.error);assert.ok(b.file.startsWith(custom+path.sep));assert.ok(fs.existsSync(a.file));
 const ai=await media.probe(a.file),bi=await media.probe(b.file);assert.ok(Math.abs(ai.duration-a.frames/25)<1/48000);assert.ok(Math.abs(bi.duration-b.frames/25)<1/48000);
 e.selectTake({sessionId:session.id,rowId:first.id,jobId:a.id});assert.equal(first.preferredJobId,a.id);record('真实火山改词生成两版、输出换目录与版本切换',{durations:[ai.duration,bi.duration],separateFiles:a.file!==b.file,oldFilePreserved:true});
 const filled=await e.fill({jobIds:[a.id]});assert.equal(filled[0].ok,true,filled[0].error);const repeat=await e.fill({jobIds:[a.id]});assert.equal(repeat[0].ok,true,repeat[0].error);
 const {timeline}=await bridge.context();const items=await timeline.GetItemListInTrack('audio',a.fill.trackIndex);const matches=items.filter(x=>x);let found=[];for(const item of matches)if(await item.GetUniqueId()===a.fill.nodeId)found.push({start:await item.GetStart(),end:await item.GetEnd()});
 assert.equal(found.length,1);assert.equal(found[0].start,a.binding.start+a.offset);assert.equal(found[0].end-found[0].start,a.frames);
 record('选定版本原位回填与重复回填不新增',{start:found[0].start,frames:a.frames,track:a.fill.trackIndex});
 e.updateRow({sessionId:session.id,rowId:first.id,text:'再次编辑台词'});assert.equal((await e.fill({jobIds:[a.id]}))[0].ok,false);record('旧版本禁止覆盖新台词',{blocked:true});
 const scan=await e.scan({mode:'track',timelineIds:(await e.timelines()).filter(t=>/^EZ Voice 验收 (24|25)fps$/.test(t.name)).map(t=>t.id),color:'Blue',trackIndex:1});assert.ok(scan.clips.length>=8);record('跨时间线蓝色音频读取回归',{clips:scan.clips.length,timelines:new Set(scan.clips.map(c=>c.binding.timelineId)).size});
 assert.equal((await e.context()).timelineId,ctx.timelineId);assert.equal((await e.context()).timecode,ctx.timecode);
 record('RunningHub 真实验证状态',{configured:vault.status().runninghub,executed:false,reason:'等待用户填写 RunningHub 声音 API Key'});
 report.ok=true;report.finishedAt=new Date().toISOString();
}).catch(e=>{report.ok=false;report.error=e.stack;console.error(e.stack);}).finally(()=>{fs.writeFileSync(reportFile,JSON.stringify(report,null,2));client?.close();app.exit(report.ok?0:1);});
