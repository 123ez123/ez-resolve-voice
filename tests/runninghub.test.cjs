const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Providers}=require('../lib/providers.cjs');const {audioMapping,RunningHubAudio}=require('../lib/runninghub.cjs');
const vault={get:()=> 'test-not-real',redact:s=>String(s)};
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-audio-rh-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'source.wav');fs.writeFileSync(file,'sample');return {dir,file};}
const response=j=>new Response(JSON.stringify(j),{headers:{'Content-Type':'application/json'}});
test('旧版三条声音映射：原音色改词、参考情绪、国际站与只换声线',()=>{
 const a=audioMapping({model:'indextts2',text:'新台词',preserveEmotion:true},'ref','src');assert.equal(a.id,'2067594933602705409');assert.deepEqual(a.nodes.map(n=>[n.nodeId,n.fieldName,n.fieldValue]),[['56','audio','ref'],['63','audio','src'],['60','value','新台词'],['66','index','1']]);
 const b=audioMapping({model:'indextts2',site:'international',text:'你好'},'ref','');assert.equal(b.id,'2086849441009971202');assert.equal(b.nodes.some(n=>n.nodeId==='63'),false);
 const c=audioMapping({model:'advanced',text:'音频1：你好 音频2：再见',preserveEmotion:true},'ref','src');assert.equal(c.id,'2050165249344585729');assert.equal(c.nodes.find(n=>n.nodeId==='37').fieldValue,'2');assert.match(c.nodes.find(n=>n.nodeId==='33').fieldValue,/\[speaker_1\]/);
 assert.throws(()=>audioMapping({model:'convert',text:'改过',originalText:'原词'},'ref','src'),/修改台词/);
 assert.equal(audioMapping({model:'convert',text:'原词',originalText:'原词'},'ref','src').id,'2013613374315171841');
 assert.throws(()=>audioMapping({model:'video',text:'x'},'r','s'),/不支持/);
});
test('真实协议替身：原声兼作音色和情绪只上传一次；任务号先持久化再查询',async t=>{
 const {dir,file}=fixture(t),calls=[];let saved=false;
 const p=new Providers(vault,{waitImpl:async()=>{},fetchImpl:async(url,o)=>{calls.push(url);assert.equal(o.headers.Authorization,'Bearer test-not-real');if(url.endsWith('/binary')){assert.equal(o.body.get('file').name,'source.wav');return response({code:0,data:{download_url:'https://example.com/reference.wav'}});}if(url.includes('/run/ai-app/'))return response({data:{taskId:'audio-task'}});assert.equal(saved,true);return response({status:'SUCCESS',results:[{fileType:'audio',url:'https://example.com/voice.wav'}]});}});
 p.runninghub=new RunningHubAudio(p,{downloadImpl:async(url,dest,signal,opts)=>{assert.equal(opts.maxBytes,100*1024*1024);fs.writeFileSync(dest,'result-audio');}});
 const bytes=await p.synthesize({provider:'runninghub',model:'indextts2',text:'新词',sourceFile:file,referenceFile:file,preserveEmotion:true},{outputDir:dir,onSubmitted:id=>{assert.equal(id,'audio-task');saved=true;}});
 assert.equal(bytes.toString(),'result-audio');assert.equal(calls.filter(x=>x.endsWith('/binary')).length,1);assert.equal(calls.filter(x=>x.includes('/run/')).length,1);
});
test('继续查询只轮询，不上传、不提交；明确失败与视频结果不能当声音成功',async t=>{
 const {dir}=fixture(t);let calls=0;
 const p=new Providers(vault,{waitImpl:async()=>{},fetchImpl:async(url,o)=>{assert.ok(url.endsWith('/query'));calls++;return response(calls===1?{code:804}:{status:'SUCCESS',results:[{fileType:'video',url:'https://example.com/video.mp4'}]});}});
 await assert.rejects(()=>p.synthesize({provider:'runninghub'},{requestId:'existing',outputDir:dir}),/没有声音结果/);assert.equal(calls,2);
 p.fetch=async()=>response({data:{status:'FAILED',failedReason:'配音失败'}});
 await assert.rejects(()=>p.synthesize({provider:'runninghub'},{requestId:'existing',outputDir:dir}),e=>e.remoteTerminal===true);
});
test('RunningHub 网络提交失败不自动重发，账户测试不生成声音',async()=>{
 let count=0;const p=new Providers(vault,{fetchImpl:async()=>{count++;throw Error('offline');}});
 await assert.rejects(()=>p.runninghub.post('/openapi/v2/run/ai-app/test',{}),/未自动重发/);assert.equal(count,1);
 p.fetch=async(url,o)=>{assert.ok(url.endsWith('/uc/openapi/accountStatus'));assert.equal(JSON.parse(o.body).apikey,'test-not-real');return response({code:0,data:{}});};assert.match((await p.runninghub.test()).message,/账户连接成功/);
});
test('RunningHub 上传后保存提交意图失败，不启动付费工作流',async t=>{
 const {file,dir}=fixture(t);let paid=0;const p=new Providers(vault,{fetchImpl:async url=>{if(url.includes('/run/'))paid++;return response({code:0,data:{download_url:'https://example.com/ref.wav'}});}});
 await assert.rejects(p.synthesize({provider:'runninghub',model:'indextts2',text:'测试',sourceFile:file,referenceFile:file},{outputDir:dir,onSubmitting:()=>{throw Error('磁盘保存失败');}}),/磁盘/);assert.equal(paid,0);
});
