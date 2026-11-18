const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs');const {OutputStorage,safeName}=require('../lib/output-storage.cjs');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-03-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const source=path.join(dir,'source.wav');fs.writeFileSync(source,'original');
 const binding={id:'c',projectId:'p',timelineId:'t',timelineName:'第一场',start:90000,end:90075,sourceStart:0,sourceEnd:75,mediaId:'m',trackIndex:1,trackType:'audio',fps:{n:25,d:1}};
 const providers={key:()=> 'test',synthesize:async()=>Buffer.from('audio')};
 const e=new Engine({dir,vault:{set:()=>{},status:()=>({}),redact:s=>String(s)},providers,media:{normalize:async()=>({duration:2}),fit:async(_in,out)=>{fs.writeFileSync(out,'result');return {duration:2};}},bridge:{context:async()=>({project:{GetName:async()=> '工程',GetUniqueId:async()=> 'p'},timeline:{GetTrackCount:async()=>0,GetName:async()=> '第一场',GetUniqueId:async()=> 't',GetCurrentTimecode:async()=> '01:00:00:00'}}),scan:async()=>[binding],inTimeline:async(_b,fn)=>fn(),fill:async()=>({})}});
 const r={id:'r',clipId:'c',binding,offset:0,frames:75,text:'修改后的台词',originalText:'原词',sourceFile:source,revision:0,selected:true,overrides:{}};
 e.store.data.sessions=[{id:'s',context:{project:'工程',projectId:'p',timeline:'第一场'},filter:{timelineIds:[]},clips:[{id:'c',binding,status:'ready'}],rows:[r]}];return {e,dir,r,source,providers};}
async function drained(e){for(let i=0;i<100&&e.running;i++)await new Promise(r=>setTimeout(r,5));assert.equal(e.running,false);}
test('原音色改词使用每句自己的源声音，并可参考情绪；不落到默认平台音色',async t=>{
 const {e,r,source,providers}=fixture(t);let params;providers.synthesize=async p=>{params=p;return Buffer.from('voice');};
 const [j]=e.generate({sessionId:'s',rowIds:['r'],options:{provider:'runninghub',voiceMode:'original',model:'indextts2',preserveEmotion:true,speed:1}});await drained(e);
 assert.equal(j.status,'complete');assert.equal(params.referenceFile,source);assert.equal(params.text,'修改后的台词');assert.equal(params.preserveEmotion,true);assert.ok(fs.existsSync(j.file));assert.match(j.file,/工程.*第一场.*修改后的台词 V1\.wav/);assert.equal(r.preferredJobId,j.id);
 assert.throws(()=>e.generate({sessionId:'s',rowIds:['r'],options:{provider:'volc',voiceMode:'original',voiceId:'Vivi'}}),/保留原音色/);
});
test('整轨指定参考音色，逐句情绪仍取各自原声；批量设置原子校验与恢复',async t=>{
 const {e,r,source}=fixture(t);const ref=path.join(e.dir,'reference.wav');fs.writeFileSync(ref,'reference');e.store.data.roles=[{id:'role',reference:{file:ref}}];e.session('s').rows.push({...r,id:'r2',sourceFile:source+'2'});fs.writeFileSync(source+'2','second');
 const opts={provider:'runninghub',voiceMode:'reference',referenceRoleId:'role',model:'indextts2',preserveEmotion:true,speed:1};
 assert.throws(()=>e.applyVoice({sessionId:'s',rowIds:['r','bad'],options:opts}),/不存在/);assert.deepEqual(r.overrides,{});
 e.applyVoice({sessionId:'s',rowIds:['r','r2'],options:opts});const revision=r.revision;e.applyVoice({sessionId:'s',rowIds:['r','r2'],options:opts});assert.equal(r.revision,revision);
 const jobs=e.generate({sessionId:'s',rowIds:['r','r2'],options:{provider:'volc',voiceId:'Vivi'}});await drained(e);assert.equal(jobs[0].params.referenceFile,ref);assert.notEqual(jobs[0].params.sourceFile,jobs[1].params.sourceFile);
});
test('中断后的声音任务继续同一任务号，重复继续不重复排队；改词后旧版本不可回填',async t=>{
 const {e,r,providers}=fixture(t);let requests=0;
 providers.synthesize=async(_p,o)=>{requests++;if(requests===1){await o.onSubmitted('paid-task');throw Error('网络中断');}assert.equal(o.requestId,'paid-task');return Buffer.from('audio');};
 const [j]=e.generate({sessionId:'s',rowIds:['r'],options:{provider:'runninghub',voiceMode:'original'}});await drained(e);assert.equal(j.status,'failed');
 e.resumeJob({jobId:j.id});e.resumeJob({jobId:j.id});await drained(e);assert.equal(requests,2);assert.equal(e.store.data.jobs.length,1);assert.equal(j.status,'complete');
 e.updateRow({sessionId:'s',rowId:'r',text:'再改一次'});assert.equal((await e.fill({jobIds:[j.id]}))[0].ok,false);
 e.selectTake({sessionId:'s',rowId:'r',jobId:j.id});assert.equal(r.preferredJobId,j.id);
});
test('播放头追加保留已有台词，重复添加不增加；范围改变拒绝混入旧任务',async t=>{
 const {e,r}=fixture(t);await e.scan({appendSessionId:'s'});assert.equal(e.session('s').clips.length,1);assert.equal(e.session('s').rows[0].text,r.text);
 e.bridge.scan=async()=>[{...r.binding,end:r.binding.end+1}];await assert.rejects(()=>e.scan({appendSessionId:'s'}),/位置或范围/);assert.equal(e.session('s').clips.length,1);
 e.selectClip({sessionId:'s',clipId:'c',selected:false});assert.equal(r.selected,false);
});
test('输出换目录仅影响新版本；文件名不能逃逸目录；旧文件仍可定位',async t=>{
 const {e,dir}=fixture(t),opts={provider:'volc',voiceId:'Vivi'};
 const [a]=e.generate({sessionId:'s',rowIds:['r'],options:opts});await drained(e);
 const out=path.join(dir,'新目录');await e.configure({outputDirectory:out});const [b]=e.generate({sessionId:'s',rowIds:['r'],options:opts,force:true});await drained(e);
 assert.ok(b.file.startsWith(fs.realpathSync(out)+path.sep));assert.ok(!a.file.startsWith(out+path.sep));assert.equal(e.outputFile({jobId:a.id}),a.file);assert.ok(fs.existsSync(a.file));assert.notEqual(a.file,b.file);
 assert.equal(safeName('../../bad:*?','x').includes('/'),false);assert.throws(()=>new OutputStorage(dir,()=>({})).check('relative'),/完整/);
});
test('声音已返回但写出失败，换目录继续仅处理本地音频，不重新付费合成',async t=>{
 const {e,providers}=fixture(t);let calls=0,first=true;providers.synthesize=async()=>{calls++;return Buffer.from('audio');};
 e.media.fit=async(_in,out)=>{if(first){first=false;throw Error('模拟磁盘写出失败');}fs.writeFileSync(out,'result');};
 const [job]=e.generate({sessionId:'s',rowIds:['r'],options:{provider:'volc',voiceId:'Vivi'}});await drained(e);assert.equal(job.status,'failed');assert.ok(fs.existsSync(job.generatedFile));
 await e.configure({outputDirectory:path.join(e.dir,'其他输出')});e.resumeJob({jobId:job.id});await drained(e);assert.equal(job.status,'complete');assert.equal(calls,1);assert.match(job.file,/其他输出/);
});
