const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Engine}=require('../lib/engine.cjs'),{Providers}=require('../lib/providers.cjs'),{MicrophoneGate}=require('../lib/microphone.cjs'),{providerLink}=require('../lib/provider-links.cjs'),{Performances}=require('../lib/performance.cjs'),{Media}=require('../lib/media.cjs');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-performance-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,'original.wav');fs.writeFileSync(source,'original');const binding={projectId:'p',timelineId:'t',name:'片段',start:90000,end:90100,fps:{n:25,d:1}};
  const e=new Engine({dir,vault:{status:()=>({}),redact:String},providers:{key:()=> 'test',synthesize:async()=>Buffer.from('audio')},media:{normalize:async()=>({duration:2}),fit:async(_i,out)=>fs.writeFileSync(out,'voice')},bridge:{inTimeline:async(_b,fn)=>fn(),fill:async()=>({})}});
  const row={id:'r',binding,sourceFile:source,text:'带情绪的台词',originalText:'旧词',revision:0,frames:75,offset:0,overrides:{},selected:true};e.store.data.sessions=[{id:'s',context:{project:'工程'},rows:[row],clips:[]}];
  let n=0;e.performances.save=async({text})=>{const id='rec'+(++n),file=path.join(dir,id+'.wav');fs.writeFileSync(file,id);return {id,file,duration:2,text,enabled:true};};
  return {e,row,source,dir};
}
const opts={provider:'runninghub',voiceMode:'original',model:'indextts2',speed:1};
async function drain(e){while(e.running)await new Promise(r=>setTimeout(r,5));}
test('表演独立于角色与原声，重录保留历史版本和音频；整轨套用不串表演',async t=>{
  const {e,row,source}=fixture(t);e.session('s').rows.push({...row,id:'r2',overrides:{}});
  const a=await e.savePerformance({sessionId:'s',rowId:'r',revision:0});assert.equal(row.sourceFile,source);assert.equal(e.store.data.roles.length,0);
  const [j]=e.generate({sessionId:'s',rowIds:['r'],options:opts});await drain(e);assert.equal(j.params.referenceFile,source);assert.equal(j.params.performanceFile,a.file);assert.equal(j.params.sourceFile,source);
  const b=await e.savePerformance({sessionId:'s',rowId:'r',revision:row.revision});assert.notEqual(a.file,b.file);assert.equal(j.params.performance.id,a.id);assert.ok(fs.existsSync(a.file));
  assert.equal((await e.fill({jobIds:[j.id]}))[0].ok,false);
  e.applyVoice({sessionId:'s',rowIds:['r','r2'],options:opts});assert.equal(row.performance.id,b.id);assert.equal(e.row('s','r2').performance,undefined);
  assert.equal(e.audioFiles.get(e.audio({jobId:j.id,performance:true})),a.file);
});
test('录音保存并发与过期编辑检查，不覆盖新台词，不污染其他句子',async t=>{
  const {e,row}=fixture(t);let finish,discarded=false;e.performances.save=()=>new Promise(r=>finish=r);e.performances.discardNew=()=>discarded=true;
  const pending=e.savePerformance({sessionId:'s',rowId:'r',revision:0});await assert.rejects(e.savePerformance({sessionId:'s',rowId:'r',revision:0}),/正在保存/);
  e.updateRow({sessionId:'s',rowId:'r',text:'更新后的台词'});finish({id:'late',file:'unused'});await assert.rejects(pending,/句子已改变/);assert.equal(row.performance,undefined);assert.equal(discarded,true);assert.equal(e.recordingWrites.size,0);
});
test('状态落盘失败回滚录音绑定；准备回填时重录会阻止旧版本写入时间线',async t=>{
  const {e,row}=fixture(t);const save=e.store.save.bind(e.store);let discarded=false;e.performances.discardNew=()=>discarded=true;e.store.save=()=>{throw Error('磁盘已满');};
  await assert.rejects(e.savePerformance({sessionId:'s',rowId:'r',revision:0}),/磁盘/);assert.equal(row.revision,0);assert.equal(row.performance,undefined);assert.equal(discarded,true);e.store.save=save;e.retryStorage();
  const [j]=e.generate({sessionId:'s',rowIds:['r'],options:opts});await drain(e);let writes=0;e.bridge.fill=async()=>{writes++;return {};};e.bridge.inTimeline=async(_b,fn)=>{await e.savePerformance({sessionId:'s',rowId:'r',revision:row.revision});return fn();};
  const results=await e.fill({jobIds:[j.id]});assert.equal(results[0].ok,false);assert.equal(writes,0);
});
test('批量后一句使用不支持的录音引擎时整批零提交，关闭录音可继续火山配音',async t=>{
  const {e,row}=fixture(t);e.session('s').rows.unshift({...row,id:'clean'});await e.savePerformance({sessionId:'s',rowId:'r',revision:0});let calls=0;e.providers.synthesize=async()=>{calls++;return Buffer.from('voice');};
  const volc={provider:'volc',voiceMode:'preset',voiceId:'v'};assert.throws(()=>e.generate({sessionId:'s',rowIds:['clean','r'],options:volc}),/未接入录音跟随/);assert.equal(e.store.data.jobs.length,0);assert.equal(calls,0);
  e.setPerformance({sessionId:'s',rowId:'r',performanceId:row.performance.id,enabled:false});e.generate({sessionId:'s',rowIds:['r'],options:volc});await drain(e);assert.equal(calls,1);assert.ok(row.performance);
});
test('直接换声比对录制时台词，翻译后阻止误生成；改词合成仍可参考同一表演',async t=>{
  const {e,row}=fixture(t);await e.savePerformance({sessionId:'s',rowId:'r',revision:0});
  const [j]=e.generate({sessionId:'s',rowIds:['r'],options:{...opts,model:'convert'}});await drain(e);assert.equal(j.status,'complete');
  e.updateRow({sessionId:'s',rowId:'r',text:'翻译之后'});assert.throws(()=>e.generate({sessionId:'s',rowIds:['r'],options:{...opts,model:'convert'}}),/台词与表演/);
  const [next]=e.generate({sessionId:'s',rowIds:['r'],options:opts});await drain(e);assert.equal(next.params.performanceText,'带情绪的台词');assert.equal(next.params.text,'翻译之后');
});
test('火山文字情绪和复刻风格参数明确区分，错误组合不静默丢弃',async()=>{
  const sent=[];const p=new Providers({get:()=> 'test',redact:String},{fetchImpl:async(u,o)=>{sent.push(JSON.parse(o.body));return new Response('{"code":0,"data":"YWJj"}\n{"code":20000000}');}});
  await p.synthesize({provider:'volc',voiceId:'Vivi',text:'你好',instruction:'克制的愤怒'});assert.deepEqual(JSON.parse(sent[0].req_params.additions),{context_texts:['克制的愤怒']});
  await p.synthesize({provider:'volc',voiceId:'S_test',text:'你好',resource:'seed-icl-2.0',toneFidelity:true});assert.deepEqual(JSON.parse(sent[1].req_params.additions),{tone_fidelity:true});
  await assert.rejects(p.synthesize({provider:'volc',voiceId:'S_test',text:'你好',resource:'seed-icl-2.0',instruction:'愤怒'}),/不发送/);assert.equal(sent.length,2);
});
test('麦克风只开放给主动请求的可信页面，摄像头/外链/过期请求拒绝',()=>{
  let time=0;const url='file:///plugin/ui/index.html',wc={getURL:()=>url},gate=new MicrophoneGate(wc,url,()=>time),details={requestingUrl:url,isMainFrame:true,mediaTypes:['audio']};
  assert.equal(gate.request(wc,'media',details),false);gate.arm();assert.equal(gate.request(wc,'media',details),true);
  for(const d of [{...details,mediaTypes:['video']},{...details,mediaTypes:['audio','video']},{...details,isMainFrame:false},{...details,requestingUrl:'https://bad.invalid'}])assert.equal(gate.request(wc,'media',d),false);
  assert.equal(gate.check(wc,'media',{requestingUrl:url,mediaType:'audio',isMainFrame:true}),true);assert.equal(gate.check(wc,'media',{requestingUrl:url,mediaType:'video'}),false);time=30001;assert.equal(gate.request(wc,'media',details),false);
});
test('密钥入口固定白名单，站点匹配当前选择，不接受用户 URL 或密钥拼入地址',()=>{
  for(const provider of ['asr','translation','volc','fish','eleven'])assert.match(providerLink({provider}),/^https:\/\//);
  assert.match(providerLink({provider:'runninghub',site:'cn'}),/runninghub.cn/);assert.match(providerLink({provider:'runninghub',site:'international'}),/runninghub.ai/);
  assert.match(providerLink({provider:'minimax',region:'cn'}),/minimax.cn/);assert.match(providerLink({provider:'minimax',region:'global'}),/minimax.io/);
  assert.throws(()=>providerLink({provider:'https://bad.invalid'}));assert.throws(()=>providerLink({provider:'runninghub',site:'other'}));assert.throws(()=>providerLink({provider:'__proto__'}));
});
test('真实 WebM 转 WAV、空声音与大小限制，错误不留下半个录音文件',async t=>{
  const root=path.resolve(__dirname,'..');if(!fs.existsSync(path.join(root,'runtime/ffmpeg'))){t.skip('CI 未包含本机音频组件');return;}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-real-rec-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const media=new Media(path.join(root,'runtime/ffmpeg'),path.join(root,'runtime/ffprobe')),store=new Performances(dir,media);
  const bytes=fs.readFileSync(path.join(__dirname,'fixtures/performance.webm'));const record=await store.save({bytes,mime:'audio/webm;codecs=opus',text:'测试表演'});assert.ok(record.duration>1);assert.ok(fs.existsSync(record.file));assert.equal((await media.probe(record.file)).channels,1);
  await assert.rejects(store.save({bytes:Buffer.alloc(16*1024*1024+1),mime:'audio/webm'}),/过大/);
  await assert.rejects(store.save({bytes:Buffer.from('invalid'),mime:'audio/webm'}));assert.equal(fs.readdirSync(store.dir).filter(x=>x.startsWith('.draft-')).length,0);
});
