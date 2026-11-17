const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs');
const {Store}=require('../lib/store.cjs');

function fixture(t,results){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-original-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const calls={exports:0,recognitions:0,slices:0};
  const clips=results.map((result,i)=>({id:'c'+i,status:'pending',selected:true,binding:{id:'source'+i,projectId:'p',timelineId:i?'t2':'t1',timelineName:i?'第二场':'第一场',name:'表演'+i+'.wav',trackIndex:i+1,color:'Blue',start:90000+i*125,end:90100+i*125,fps:{n:25,d:1}},result}));
  let current;
  const bridge={inTimeline:async(b,fn)=>fn(),export:async b=>{
    calls.exports++;current=clips.find(c=>c.binding.id===b.id);
    const folder=path.join(dir,b.id);fs.mkdirSync(folder,{recursive:true});
    const file=path.join(folder,'full.wav');fs.writeFileSync(file,'完整原声:'+b.id);return {path:file,binding:b};
  }};
  const e=new Engine({dir,bridge,vault:{status:()=>({}),redact:String},providers:{key:()=> 'test',recognize:async()=>{calls.recognitions++;return current.result;}},media:{asr:async()=>Buffer.from('test'),slice:async(_in,out)=>{calls.slices++;fs.writeFileSync(out,'只有台词的切片');}}});
  e.store.data.sessions=[{id:'s',context:{projectId:'p'},filter:{timelineIds:['t1','t2'],color:'Blue'},clips,rows:[]}];
  return {e,dir,clips,calls};
}

test('无识别文字仍保留完整原声，重启可试听，重复分析不重新提交',async t=>{
  const {e,dir,clips,calls}=fixture(t,[[]]);
  await e.analyze({sessionId:'s'});await e.background;
  assert.equal(clips[0].status,'ready');assert.equal(clips[0].noTranscript,true);
  assert.equal(Object.hasOwn(clips[0],'silence'),false);assert.equal(e.session('s').rows.length,0);
  const saved=new Store(dir).data.sessions[0].clips[0];assert.equal(saved.noTranscript,true);
  const token=e.audio({sessionId:'s',clipId:'c0'});
  assert.equal(e.audioFiles.get(token),saved.sourceFile);
  assert.equal(fs.readFileSync(saved.sourceFile,'utf8'),'完整原声:source0');
  await e.analyze({sessionId:'s'});await e.background;
  assert.deepEqual(calls,{exports:1,recognitions:1,slices:0});
});

test('跨时间线混合批次保留无文字片段及对白前后原声，绑定不串位',async t=>{
  const {e,clips}=fixture(t,[[],[{text:'我没事',start:1,end:2}]]);
  const before=clips.map(c=>JSON.stringify(c.binding));
  await e.analyze({sessionId:'s'});await e.background;
  assert.deepEqual(clips.map(c=>JSON.stringify(c.binding)),before);
  assert.deepEqual(clips.map(c=>c.noTranscript),[true,false]);
  const [row]=e.session('s').rows;assert.equal(row.binding.timelineId,'t2');assert.equal(row.offset,25);assert.equal(row.frames,25);
  assert.notEqual(row.sourceFile,clips[1].sourceFile);
  assert.equal(fs.readFileSync(e.audioFiles.get(e.audio({sessionId:'s',clipId:'c1'})),'utf8'),'完整原声:source1');
  assert.equal(fs.readFileSync(e.audioFiles.get(e.audio({sessionId:'s',rowId:row.id})),'utf8'),'只有台词的切片');
});

test('识别失败后完整原声仍能试听，错误保持可见',async t=>{
  const {e,clips}=fixture(t,[[]]);e.providers.recognize=async()=>{throw Error('模拟识别失败');};
  await e.analyze({sessionId:'s'});await e.background;
  assert.equal(clips[0].status,'failed');assert.match(clips[0].error,/识别失败/);
  assert.equal(clips[0].noTranscript,undefined);assert.ok(e.audioFiles.get(e.audio({sessionId:'s',clipId:'c0'})));
});

test('完整原声仅从指定批次查找，文件丢失或未导出不返回试听令牌',async t=>{
  const {e,clips}=fixture(t,[[]]);e.store.data.sessions.push({id:'other',clips:[],rows:[]});
  assert.throws(()=>e.audio({sessionId:'s',clipId:'c0'}),/声音文件不存在/);
  await e.analyze({sessionId:'s'});await e.background;
  assert.throws(()=>e.audio({sessionId:'other',clipId:'c0'}),/片段不存在/);
  assert.throws(()=>e.audio({sessionId:'s',clipId:'../../full.wav'}),/片段不存在/);
  fs.unlinkSync(clips[0].sourceFile);
  assert.throws(()=>e.audio({sessionId:'s',clipId:'c0'}),/声音文件不存在/);assert.equal(e.audioFiles.size,0);
});
