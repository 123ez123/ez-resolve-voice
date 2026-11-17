const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs');
const {Store}=require('../lib/store.cjs');

// Cinema-004：隔离替身，不触碰用户工程或账号；本轮只编写，不执行。
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-clip-voice-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const clips=[0,1].map(i=>({id:'c'+i,status:'pending',selected:true,binding:{id:'source'+i,projectId:'p',timelineId:'t'+i,name:'角色'+i+'.wav',trackIndex:i+1,start:90000+i*100,end:90075+i*100,fps:{n:25,d:1}}}));
 const e=new Engine({dir,vault:{status:()=>({}),redact:String},providers:{key:()=> 'test',recognize:async()=>[{text:'第一句',start:0,end:1},{text:'第二句',start:1,end:2}]},media:{probe:async()=>({duration:3}),asr:async()=>Buffer.from('mock'),slice:async(_input,out)=>fs.writeFileSync(out,'slice')},bridge:{inTimeline:async(_b,fn)=>fn(),export:async binding=>{const folder=path.join(dir,binding.id);fs.mkdirSync(folder,{recursive:true});const source=path.join(folder,'original.wav');fs.writeFileSync(source,'source');return {path:source,binding};}}});
 e.store.data.sessions=[{id:'s',context:{projectId:'p'},filter:{},clips,rows:[]}];
 e.store.data.roles=[{id:'role',name:'参考角色',reference:{file:path.join(dir,'sample.wav')}}];fs.writeFileSync(e.store.data.roles[0].reference.file,'sample');
 return {e,clips,dir};
}
const reference={sessionId:'s',clipId:'c0',voiceMode:'reference',referenceRoleId:'role'};
async function analyze(e){await e.analyze({sessionId:'s'});await e.background;assert.ok(e.session('s').clips.every(c=>c.status==='ready'));}

test('分析前设置整段音色，持久化后分句继承，只影响指定源片段',async t=>{
 const {e,clips,dir}=fixture(t);const bindings=clips.map(c=>JSON.stringify(c.binding));
 assert.deepEqual(e.setClipVoice(reference),{count:0,updated:0});
 assert.deepEqual(new Store(dir).data.sessions[0].clips[0].voice,{voiceMode:'reference',referenceRoleId:'role'});
 await analyze(e);const rows=e.session('s').rows;
 assert.equal(rows.length,4);
 for(const r of rows.filter(r=>r.clipId==='c0'))assert.deepEqual(r.overrides,{provider:'runninghub',model:'indextts2',voiceMode:'reference',referenceRoleId:'role',voiceId:'',speed:1});
 for(const r of rows.filter(r=>r.clipId==='c1'))assert.deepEqual(r.overrides,{});
 assert.deepEqual(clips.map(c=>JSON.stringify(c.binding)),bindings);assert.deepEqual(rows.map(r=>r.offset),[0,25,0,25]);
});

test('整段设置覆盖未勾选句，保留台词、录音、情绪、旧版本；重复选择不增加修订',async t=>{
 const {e}=fixture(t);await analyze(e);const rows=e.session('s').rows,first=rows[0],second=rows[1];
 first.text='修改的词';first.performance={id:'record',enabled:true};first.overrides={preserveEmotion:true};second.selected=false;
 e.store.data.jobs=[{id:'old',sessionId:'s',rowId:first.id,status:'complete',revision:0,params:{text:'旧词'}}];
 assert.deepEqual(e.setClipVoice(reference),{count:2,updated:2});
 assert.equal(first.text,'修改的词');assert.equal(first.performance.id,'record');assert.equal(first.overrides.preserveEmotion,true);assert.equal(second.overrides.referenceRoleId,'role');assert.equal(second.selected,false);
 assert.deepEqual(rows[2].overrides,{});assert.equal(e.store.data.jobs[0].revision,0);assert.equal(first.revision,1);
 assert.deepEqual(e.setClipVoice(reference),{count:2,updated:0});assert.equal(first.revision,1);
});

test('后续整段任务用转换模型，分句用改词模型，不能把呼吸咳嗽送到文字合成',async t=>{
 const {e}=fixture(t);e.setClipVoice(reference);
 await e.preparePerformance({sessionId:'s',clipIds:['c0'],eventType:'breath'});await e.background;
 const whole=e.session('s').rows[0];assert.equal(whole.kind,'performance');assert.equal(whole.overrides.model,'convert');assert.equal(whole.overrides.referenceRoleId,'role');
 await analyze(e);assert.ok(e.session('s').rows.filter(r=>r.clipId==='c0'&&r.kind!=='performance').every(r=>r.overrides.model==='indextts2'));
 const before=JSON.stringify(e.session('s'));
 assert.throws(()=>e.setClipVoice({...reference,voiceMode:'original'}),/目标角色音色/);assert.equal(JSON.stringify(e.session('s')),before);
});

test('原片段音色逐句恢复自己的原声，未来无台词任务仍要求选择目标角色',async t=>{
 const {e}=fixture(t);e.setClipVoice({...reference,voiceMode:'original'});await analyze(e);
 assert.ok(e.session('s').rows.filter(r=>r.clipId==='c0').every(r=>r.overrides.voiceMode==='original'&&r.overrides.model==='indextts2'&&r.overrides.referenceRoleId===''));
 await e.preparePerformance({sessionId:'s',clipIds:['c0'],eventType:'cough'});await e.background;
 assert.deepEqual(e.session('s').rows.find(r=>r.kind==='performance').overrides,{});
});

test('无效引用、忙碌任务和写盘失败均不留下半段新音色',async t=>{
 const {e}=fixture(t);await analyze(e);const s=e.session('s'),before=JSON.stringify(s);
 assert.throws(()=>e.setClipVoice({...reference,clipId:'missing'}),/不存在/);
 assert.throws(()=>e.setClipVoice({...reference,referenceRoleId:'missing'}),/不存在/);
 assert.throws(()=>e.setClipVoice({...reference,voiceMode:'preset'}),/请选择/);
 e.operation={kind:'analyze'};assert.throws(()=>e.setClipVoice(reference),/等待/);e.operation=null;
 e.store.data.jobs=[{sessionId:'s',rowId:s.rows[0].id,status:'queued'}];assert.throws(()=>e.setClipVoice(reference),/正在生成/);e.store.data.jobs=[];
 const changed=e.changed;e.changed=()=>{throw Error('模拟磁盘失败');};assert.throws(()=>e.setClipVoice(reference),/磁盘失败/);e.changed=changed;
 assert.equal(JSON.stringify(s),before);assert.equal(Object.hasOwn(s.clips[0],'voice'),false);
});
