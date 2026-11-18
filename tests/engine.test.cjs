const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs');const {Store,Vault}=require('../lib/store.cjs');const {timecodeFrame,fpsRatio}=require('../lib/resolve.cjs');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-voice-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));let calls=0;
  const providers={key:()=> 'test',synthesize:async()=>{calls++;return Buffer.from('audio');}};
  const engine=new Engine({dir,vault:{status:()=>({volc:true}),redact:s=>String(s)},providers,media:{normalize:async()=>({duration:2.001}),fit:async(_input,out)=>{fs.writeFileSync(out,'mock WAV');return {duration:2.042};}},bridge:{inTimeline:async(_binding,fn)=>fn(),fill:async(binding,file,p)=>({nodeId:p.jobId,start:binding.start+p.startOffsetFrames})}});
  const binding={id:'original',start:86400,end:86640,fps:{n:24,d:1},trackIndex:1,trackType:'audio',projectId:'project',timelineId:'timeline'};
  engine.store.data.sessions=[{id:'s',clips:[],rows:[{id:'r',binding,offset:25,frames:48,text:'原台词',originalText:'原台词',sourceFile:'source.wav',revision:0,selected:true,overrides:{}}]}];
  return {engine,dir,binding,calls:()=>calls};
}
const opts={provider:'volc',voiceId:'voice',speed:1};
async function drained(e){for(let i=0;i<50&&e.running;i++)await new Promise(r=>setTimeout(r,5));assert.equal(e.running,false);}
test('重复点击只生成一次；生成使用参数快照，编辑不会影响已提交请求',async t=>{
  const {engine:e,calls}=fixture(t),payload={sessionId:'s',rowIds:['r'],options:opts};
  const first=e.generate(payload),second=e.generate(payload);assert.equal(first[0].id,second[0].id);
  e.updateRow({sessionId:'s',rowId:'r',text:'后来改的台词'});await drained(e);assert.equal(calls(),1);assert.equal(first[0].params.text,'原台词');
  const fill=await e.fill({jobIds:[first[0].id]});assert.equal(fill[0].ok,false);assert.match(fill[0].error,/已改变/);
});
test('短句回填使用原句偏移，音频向上补齐一帧，保持间隔',async t=>{
  const {engine:e}=fixture(t);const [j]=e.generate({sessionId:'s',rowIds:['r'],options:opts});await drained(e);
  assert.equal(j.frames,49);assert.equal(j.timing,'fit');await e.fill({jobIds:[j.id]});assert.equal(j.fill.start,86425);
});
test('整批预检查：后一句为空时不产生任何付费请求',t=>{
  const {engine:e,calls}=fixture(t),r=e.store.data.sessions[0].rows[0];e.store.data.sessions[0].rows.push({...r,id:'empty',text:''});
  assert.throws(()=>e.generate({sessionId:'s',rowIds:['r','empty'],options:opts}),/空台词/);assert.equal(calls(),0);assert.equal(e.store.data.jobs.length,0);
});
test('应用重启后中断请求不会自动重试；损坏存储不能被空状态覆盖',t=>{
  const {engine:e,dir}=fixture(t);e.store.data.jobs=[{id:'old',status:'running'}];e.store.save();const store=new Store(dir);assert.equal(store.data.jobs[0].status,'interrupted');
  fs.writeFileSync(path.join(dir,'workspace.json'),'broken');assert.throws(()=>new Store(dir),/记录损坏/);assert.equal(fs.readFileSync(path.join(dir,'workspace.json'),'utf8'),'broken');
});
test('密钥仅返回配置状态；系统加密不可用时拒绝写入',t=>{
  const {dir}=fixture(t),safe={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('encrypted:'+s),decryptString:b=>b.toString().slice(10)};
  const v=new Vault(dir,safe);v.set({asr:'abc-secret',translation:'def-secret'});assert.equal(v.get('asr'),'abc-secret');assert.equal(v.status().asr,true);assert.equal(v.redact('abc-secret def-secret'),'[已隐藏] [已隐藏]');
  v.safeStorage={isEncryptionAvailable:()=>false};assert.throws(()=>v.set({asr:'plain'}),/未保存明文/);
});
test('29.97 丢帧与普通 24/25 时间码换算正确',()=>{
  assert.equal(timecodeFrame('01:00:00:00',fpsRatio(24)),86400);assert.equal(timecodeFrame('01:00:00:00',fpsRatio(25)),90000);assert.equal(timecodeFrame('01:00:00;00',fpsRatio(29.97)),107892);assert.throws(()=>timecodeFrame('00:00:00:29',fpsRatio(24)),/无效/);
});

test('回填反馈返回防重命中与结果轨道，不把已存在结果报告为新插入',async t=>{
 const {engine:e}=fixture(t);const [j]=e.generate({sessionId:'s',rowIds:['r'],options:opts});await drained(e);
 e.bridge.fill=async()=>({nodeId:'existing',trackIndex:4,duplicate:true});
 const [result]=await e.fill({jobIds:[j.id]});assert.equal(result.ok,true);assert.equal(result.duplicate,true);assert.equal(result.trackIndex,4);assert.equal(j.fill.nodeId,'existing');
});
