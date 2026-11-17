const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Engine}=require('../lib/engine.cjs'),{Providers}=require('../lib/providers.cjs'),{audioMapping}=require('../lib/runninghub.cjs'),{Store}=require('../lib/store.cjs');
const options={provider:'runninghub',voiceMode:'reference',referenceRoleId:'actor',model:'convert',preserveEmotion:true,speed:1};
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-whole-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const calls={recognize:0,keys:[],generate:[],fill:[]},reference=path.join(dir,'actor.wav');fs.writeFileSync(reference,'stable character');
  const clips=[0,1].map(i=>({id:'c'+i,status:'pending',selected:true,binding:{id:'original'+i,projectId:'p',timelineId:'t'+i,timelineName:'场'+i,name:'表演.wav',start:90000+i*200,end:90125+i*200,trackIndex:i+1,color:'Blue',fps:{n:25,d:1}}}));
  const e=new Engine({dir,vault:{status:()=>({runninghub:true}),redact:String},providers:{key:k=>{calls.keys.push(k);return 'test';},recognize:async()=>{calls.recognize++;return [{text:'台词',start:1,end:2}];},synthesize:async p=>{calls.generate.push(p);return Buffer.from('audio');},translate:async words=>words.map(w=>'译'+w)},media:{probe:async()=>({duration:5}),asr:async()=>Buffer.from('audio'),slice:async(_i,out)=>fs.writeFileSync(out,'slice'),normalize:async()=>({duration:5}),fit:async(_i,out)=>fs.writeFileSync(out,'output')},bridge:{inTimeline:async(_b,fn)=>fn(),export:async b=>{const out=path.join(dir,b.id+'.wav');fs.writeFileSync(out,'whole recording');return {path:out,binding:b};},fill:async(b,file,p)=>{calls.fill.push({b,p});return {start:b.start+p.startOffsetFrames};}}});
  e.store.data.roles=[{id:'actor',reference:{file:reference}}];e.store.data.sessions=[{id:'s',context:{project:'工程'},filter:{color:'Blue'},clips,rows:[]}];return {e,clips,calls,dir,reference};
}
async function prepare(e,eventType='whole'){await e.preparePerformance({sessionId:'s',eventType});await e.background;return e.session('s').rows;}
async function drain(e){while(e.running)await new Promise(r=>setTimeout(r,2));}
test('无台词整段读取不识别、不需要识别密钥，跨时间线保持绑定；重复点击与重启不重复建任务',async t=>{
 const {e,clips,calls,dir}=fixture(t),before=JSON.stringify(clips.map(c=>c.binding));let rows=await prepare(e,'cough');assert.equal(rows.length,2);assert.equal(calls.recognize,0);assert.deepEqual(calls.keys,[]);assert.ok(rows.every(r=>r.text===''&&r.kind==='performance'&&r.frames===125&&r.offset===0&&r.selected));assert.equal(JSON.stringify(clips.map(c=>c.binding)),before);
 const ids=rows.map(r=>r.id);await prepare(e,'cough');assert.deepEqual(e.session('s').rows.map(r=>r.id),ids);assert.equal(new Store(dir).data.sessions[0].rows[0].eventType,'cough');
});
test('分句识别与整段任务互不删除，重新准备保留原词和表演录音',async t=>{
 const {e}=fixture(t);const rows=await prepare(e);rows[0].performance={id:'record',file:rows[0].sourceFile,text:'',enabled:true};await e.analyze({sessionId:'s'});await e.background;assert.equal(e.session('s').rows.length,4);
 await prepare(e);assert.equal(e.session('s').rows.length,4);assert.equal(e.session('s').rows.filter(r=>r.selected).length,2);assert.equal(e.session('s').rows.find(r=>r.performance)?.performance.id,'record');
});
test('整段换声独立角色参考、空文本与任务快照；重复生成复用，回填保留准确起点',async t=>{
 const {e,calls,reference}=fixture(t);const rows=await prepare(e,'breath'),payload={sessionId:'s',rowIds:rows.map(r=>r.id),options};const jobs=e.generate(payload),again=e.generate(payload);assert.deepEqual(jobs.map(j=>j.id),again.map(j=>j.id));await drain(e);
 assert.equal(calls.generate.length,2);assert.ok(calls.generate.every(p=>p.text===''&&p.referenceFile===reference&&p.sourceFile!==reference&&p.kind==='performance'));
 assert.ok((await e.fill({jobIds:jobs.map(j=>j.id)})).every(r=>r.ok));assert.deepEqual(calls.fill.map(x=>x.b.start+x.p.startOffsetFrames),[90000,90200]);assert.match(jobs[0].file,/呼吸／喘息|呼吸_喘息/);
 e.updateRow({sessionId:'s',rowId:rows[0].id,eventType:'cough'});assert.equal(jobs[0].params.eventType,'breath');assert.equal(e.generate(payload)[0].id,jobs[0].id);assert.equal(calls.generate.length,2);
 e.updateRow({sessionId:'s',rowId:rows[0].id,overrides:{...options,referenceRoleId:'another'}});assert.equal((await e.fill({jobIds:[jobs[0].id]}))[0].ok,false);
});
test('不支持的引擎、原声当音色、非原速、误填台词在整批付费前阻止',async t=>{
 const {e,calls}=fixture(t),rows=await prepare(e),payload={sessionId:'s',rowIds:rows.map(r=>r.id)};
 for(const bad of [{provider:'volc',voiceMode:'preset',voiceId:'v'},{...options,model:'indextts2'},{...options,voiceMode:'original'},{...options,speed:1.1}])assert.throws(()=>e.generate({...payload,options:bad}));
 assert.throws(()=>e.updateRow({sessionId:'s',rowId:rows[0].id,text:'咳嗽'}),/不修改文字/);assert.equal(e.store.data.jobs.length,0);assert.equal(calls.generate.length,0);
});
test('整段与同片段分句不可一起提交或回填，翻译混合选择只处理台词',async t=>{
 const {e,calls}=fixture(t),[row]=await prepare(e);const line={...row,id:'dialogue',kind:undefined,text:'你好',originalText:'你好',offset:25,frames:25};e.session('s').rows.push(line);
 assert.throws(()=>e.generate({sessionId:'s',rowIds:[row.id,line.id],options}),/同时选中/);assert.equal(calls.generate.length,0);
 const translated=await e.translate({sessionId:'s',rowIds:[row.id,line.id],language:'英语'});assert.deepEqual(translated,['译你好']);assert.equal(row.text,'');assert.equal(row.revision,0);
 await assert.rejects(e.translate({sessionId:'s',rowIds:[row.id],language:'英语'}),/没有待翻译/);
 const [j]=e.generate({sessionId:'s',rowIds:[row.id],options});await drain(e);e.store.data.jobs.push({...j,id:'other',rowId:line.id});await assert.rejects(e.fill({jobIds:[j.id,'other']}),/同时选中/);assert.equal(calls.fill.length,0);
});
test('非法类型、片段、过长范围在导出前拒绝；取消不建立半个任务',async t=>{
 const {e,clips}=fixture(t);await assert.rejects(e.preparePerformance({sessionId:'s',eventType:'unknown'}));await assert.rejects(e.preparePerformance({sessionId:'s',clipIds:['c0','missing']}));assert.equal(clips[0].sourceFile,undefined);
 clips[1].binding.end=clips[1].binding.start+4000;await assert.rejects(e.preparePerformance({sessionId:'s'}),/2 分钟/);assert.equal(clips[0].sourceFile,undefined);
 let finish;e.media.probe=()=>new Promise(r=>finish=r);await e.preparePerformance({sessionId:'s',clipIds:['c0']});while(!finish)await new Promise(r=>setImmediate(r));e.cancel();finish({duration:5});await e.background;assert.equal(e.session('s').rows.length,0);assert.ok(fs.existsSync(clips[0].sourceFile));assert.equal(e.operation,null);
});
test('纯音频 ElevenLabs 换声不要求文字，不能借此绕过 TTS 输入校验',async t=>{
 const {e}=fixture(t),[row]=await prepare(e),sent=[];const p=new Providers({get:()=> 'test',redact:String},{fetchImpl:async(u,o)=>{sent.push({u,o});return new Response('audio');}});
 await p.synthesize({provider:'eleven',voiceId:'actor',voiceMode:'preset',kind:'performance',preserveEmotion:true,text:'',originalText:'',sourceFile:row.sourceFile});assert.match(sent[0].u,/speech-to-speech/);assert.equal(sent[0].o.body.get('text'),null);assert.ok(sent[0].o.body.get('audio'));
 await assert.rejects(p.synthesize({provider:'eleven',voiceId:'actor',text:''}));await assert.rejects(p.synthesize({provider:'volc',voiceId:'actor',kind:'performance',text:''}));assert.equal(sent.length,1);
});
test('RunningHub 纯音频转换只传两个音频节点，标签绝不进入台词',()=>{
 const map=audioMapping({...options,kind:'performance',eventType:'cough',text:'',originalText:''},'actor.wav','cough.wav');assert.equal(map.nodes.length,2);assert.deepEqual(map.nodes.map(n=>n.fieldValue),['actor.wav','cough.wav']);assert.throws(()=>audioMapping({...options,kind:'performance',text:'',originalText:''},'actor.wav',''),/表演音频/);
});
