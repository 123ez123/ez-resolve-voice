// 针对第一轮发现的播放头跳转复测：复用已付费生成的另一版本，不再发出合成请求。
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Vault}=require('../lib/store.cjs'),{Media}=require('../lib/media.cjs'),{Engine}=require('../lib/engine.cjs'),{LuaClient}=require('../lib/lua-client.cjs'),{ResolveBridge}=require('../lib/resolve.cjs');
app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..'),file=path.join(root,'artifacts/revision-03/native-report.json'),report=JSON.parse(fs.readFileSync(file,'utf8'));let client,ok=false;
app.whenReady().then(async()=>{
 const vault=new Vault(path.join(app.getPath('appData'),'EZ Voice'),safeStorage),media=new Media(path.join(root,'runtime/ffmpeg'),path.join(root,'runtime/ffprobe'));
 client=new LuaClient(process.argv.find(x=>x.startsWith('--ez-bridge=')).slice(12));const bridge=new ResolveBridge(client.root,report.stateDir,media.ffmpeg),e=new Engine({dir:report.stateDir,vault,media,bridge});
 const before=await e.context();assert.equal(before.project,'声音测试');
 const job=e.store.data.jobs.find(j=>j.status==='complete'&&!j.fill);assert.ok(job,'需要已生成但尚未回填的测试版本');
 const row=e.row(job.sessionId,job.rowId);row.text=job.params.text;row.revision=job.revision;e.changed();
 const result=await e.fill({jobIds:[job.id]});assert.equal(result[0].ok,true,result[0].error);
 const after=await e.context();assert.equal(after.timelineId,before.timelineId);assert.equal(after.timecode,before.timecode);assert.equal(job.fill.warning,undefined);
 report.steps.push({name:'第二轮：回填恢复播放头，复用已生成版本',ok:true,data:{before:before.timecode,after:after.timecode,noNewGeneration:true,track:job.fill.trackIndex}});
 const original=JSON.parse(fs.readFileSync(path.join(root,'artifacts/revision-03/backup/workspace.json'))),current=JSON.parse(fs.readFileSync(path.join(app.getPath('appData'),'EZ Voice','workspace.json')));assert.deepEqual(current,original);
 report.steps.push({name:'用户正式工作台数据逐项保持',ok:true,data:{sessions:current.sessions.length,jobs:current.jobs.length,roles:current.roles.length}});
 report.steps.push({name:'RunningHub 真实验证状态',ok:true,data:{configured:vault.status().runninghub,executed:false,reason:'等待 RunningHub 声音 API Key'}});
 report.firstRunIssue=report.error;delete report.error;report.ok=true;report.finishedAt=new Date().toISOString();ok=true;console.log(JSON.stringify(report.steps.slice(-3)));
}).catch(e=>{report.ok=false;report.error=e.stack;console.error(e.stack);}).finally(()=>{fs.writeFileSync(file,JSON.stringify(report,null,2));client?.close();app.exit(ok?0:1);});
