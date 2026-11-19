const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs');
const {Providers}=require('../lib/providers.cjs');
const {Media}=require('../lib/media.cjs');
const {extractDialogue}=require('../lib/script-board.cjs');
const {Vault}=require('../lib/store.cjs');
const {providerLink}=require('../lib/provider-links.cjs');
const reply=(lines)=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({lines:lines.map(l=>({...l,score:require('../ui/score.js').empty()}))})}}]});
const source='外景。\n林：别走。\n周：别走。',lines=['林','周'].map(speaker=>({speaker,text:'别走。',direction:'克制'}));
test('剧本提取逐字且保序，重复台词、编造、空结果、格式错误和截断',async()=>{
  const mock=value=>({key:()=>'',json:async()=>value});
  const result=await extractDialogue(mock(reply(lines)),source);
  assert.ok(result[1].start>result[0].start);
  for(const invalid of [reply([{...lines[0],text:'快走。'}]),reply([]),{choices:[{finish_reason:'length'}]},{choices:[{finish_reason:'stop',message:{content:' '}}]}]){
    await assert.rejects(extractDialogue(mock(invalid),source));
  }
});
test('两人剧本分析、按角色生成、WAV、重启复用、版本和原位回填保护',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-script-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const vault={get:()=> 'unit-test',redact:String,status:()=>({})},calls=[];
 const providers=new Providers(vault,{fetchImpl:async(url,opts)=>{
   const body=JSON.parse(opts.body);calls.push({url,body});
   if(url.includes('deepseek'))return Response.json(reply(lines));
   return new Response(fs.readFileSync(path.join(__dirname,'fixtures/tone.mp3')));
 }});
 const media=new Media(path.resolve('runtime/ffmpeg'),path.resolve('runtime/ffprobe'));
 const make=()=>new Engine({dir,vault,providers,media,bridge:{}});
 const engine=make();
 const scene=await engine.scripts.analyze({source,title:'走廊'});
 assert.equal(calls[0].body.model,'deepseek-flash');
 const ids=scene.rows.map(r=>r.id);
 const payload=()=>({id:scene.id,revision:scene.revision,rowIds:ids});
 const save=voices=>engine.scripts.save({...scene,voices});
 save([{speaker:'林',voiceId:'A'}]);
 assert.throws(()=>engine.generateScript(payload()),/周/);
 assert.equal(calls.length,1);
 save([{speaker:'林',voiceId:'A'},{speaker:'周',voiceId:'B'}]);
 const jobs=engine.generateScript(payload());
 assert.deepEqual(engine.generateScript(payload()).map(j=>j.id),jobs.map(j=>j.id));
 while(engine.running)await new Promise(done=>setTimeout(done,10));
 assert.equal(calls.length,3);
 assert.equal(calls[1].body.model_id,'eleven_v4');assert.equal(calls[1].body.text,'[克制] 别走。');
 assert.ok(calls[2].url.includes('/B?'));
 for(const j of jobs){assert.equal(j.status,'complete',j.error);assert.equal((await media.probe(j.file)).sampleRate,48000);assert.equal(j.binding,undefined);}
 assert.equal(engine.state().sessions.length,0);assert.equal(engine.state().jobs.length,0);
 await assert.rejects(engine.fill({jobIds:[jobs[0].id]}),/没有原片段/);
 // 给旧草稿加一个只作记录的关键词，再次批量操作应拿到同一批任务。
 const Score=require('../ui/score.js');
 const row=scene.rows[0],score={...(row.score||Score.empty()),marks:[{word:row.text[0],n:1,tag:''}]};
 engine.scripts.save({...scene,rows:[{...row,score},...scene.rows.slice(1)]});
 assert.deepEqual(engine.generateScript(payload()).map(j=>j.id),jobs.map(j=>j.id));
 const reopened=make();assert.equal(reopened.scripts.get(scene.id).source,source);
 reopened.generateScript(payload());assert.equal(calls.length,3);
 const take=reopened.generateScript({...payload(),rowIds:[ids[0]],force:true});
 while(reopened.running)await new Promise(done=>setTimeout(done,10));
 assert.notEqual(take[0].file,jobs[0].file);assert.equal(calls.length,4);
});
test('DeepSeek 加密凭据独立保存，只公开状态，读取模型时不合成',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-vault-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const vault=new Vault(dir,{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:b=>b.toString()});
 vault.set({deepseek:'mock-private',eleven:'mock-eleven'});assert.equal(vault.status().deepseek,true);
 assert.ok(!fs.readFileSync(vault.file,'utf8').includes('mock-private'));assert.ok(!vault.redact('mock-private').includes('mock-private'));
 assert.match(providerLink({provider:'deepseek'}),/deepseek.com/);
 let url;const providers=new Providers(vault,{fetchImpl:async u=>{url=u;return Response.json({data:[{id:'deepseek-flash'}]});}});
 const engine=new Engine({dir,vault,providers});
 await engine.testConnection({provider:'deepseek'});assert.equal(url,'https://api.deepseek.com/models');
 vault.set({deepseek:'__DELETE__'});assert.equal(vault.get('eleven'),'mock-eleven');
});
test('本地规范台词免密钥导入，错误行整批拒绝，补句分配新 ID',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-script-manual-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const engine=new Engine({dir,vault:{status:()=>({}),redact:String},providers:{}});
 await assert.rejects(engine.scripts.analyze({manual:true,source:'甲：好。\n没有角色'}),/第 2 行/);
 assert.equal(engine.scripts.drafts.length,0);
 const s=await engine.scripts.analyze({manual:true,source:'甲：甲\n\n乙: 到了。'});
 assert.equal(s.rows[0].start,2);assert.equal(s.rows[1].text,'到了。');
 const rows=[...s.rows,{speaker:'甲',direction:'压低声音',text:'好。'}];
 const saved=engine.scripts.save({...s,rows});assert.ok(saved.rows[2].id);
 assert.throws(()=>engine.scripts.save({...saved,revision:0}),/更新/);
});
test('模型生成可审阅情绪，保留原词，将表演标签和导演提示按 Eleven 格式传入',async()=>{
  const annotated=lines.map((r,i)=>({...r,cue:i?'crying':'whispers'}));
  const rows=await extractDialogue({key:()=>'',json:async()=>reply(annotated)},source);
  assert.deepEqual(rows.map(r=>r.cue),['whispers','crying']);assert.deepEqual(rows.map(r=>r.text),lines.map(r=>r.text));
  await assert.rejects(extractDialogue({key:()=>'',json:async()=>reply([{...annotated[0],cue:'[绕过校验]'}])},source),/未知表演/);
  const provider=new Providers({get:()=> 'fixture',redact:String},{fetchImpl:async(url,opts)=>{
    const body=JSON.parse(opts.body);assert.equal(body.model_id,'eleven_v4');assert.equal(body.text,'[whispers] [克制] 别走。');return new Response(Buffer.from('audio'));
  }});
  await provider.synthesize({provider:'eleven',kind:'script',voiceId:'A',text:'别走。',direction:'克制',cue:'whispers'});
});
test('剧本回填预检锁轨与碰撞、保存锚点、跨角色分色、部分失败重试及旧版本保护',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-script-fill-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const files=new Set(),writes=[];let locked=true,collision=true,failOnce=true,head='00:00:02:00',target='one';
  const tl={GetUniqueId:()=>target,GetName:()=>target,GetSetting:k=>k==='timelineFrameRate'?'24':'0',
    GetCurrentTimecode:()=>head,GetTrackCount:()=>1,GetTrackName:()=>'EZ 对白 · 乙',GetIsTrackLocked:()=>locked,
    GetItemListInTrack:()=>collision?[{GetStart:()=>80,GetEnd:()=>99}]:[]};
  const bridge={context:async()=>({project:{GetUniqueId:()=>'p'},timeline:tl}),fill:async(b,file,opts)=>{
    writes.push([b.start,opts.trackName,opts.roleColor]);if(failOnce&&opts.trackName.endsWith('乙')){failOnce=false;throw Error('模拟断点');}
    const key=target+opts.jobId,duplicate=files.has(key);files.add(key);return {duplicate};
  }};
  const e=new Engine({dir,bridge,media:{fit:async(_,out)=>fs.writeFileSync(out,'audio')},vault:{get:()=>'',status:()=>({}),redact:String}});
  const s=await e.scripts.analyze({manual:true,source:'甲：别走。\n乙：我在。\n甲：回来。',title:'测试'}),voices=[{speaker:'甲',voiceId:'A'},{speaker:'乙',voiceId:'B'}];
  e.scripts.save({...s,rows:s.rows.map((r,i)=>({...r,leadSeconds:i===1?.5:0})),voices});
  const jobIds=s.rows.map((r,i)=>{
    const id='j'+i,folder=path.join(dir,'outputs',id);fs.mkdirSync(folder,{recursive:true});const file=path.join(folder,'声.wav');fs.writeFileSync(file,'mock');
    e.store.data.jobs.push({id,rowId:r.id,sessionId:s.id,duration:1,file,revision:r.revision,status:'complete',params:{kind:'script',speaker:r.speaker,voiceId:voices.find(v=>v.speaker===r.speaker).voiceId}});return id;
  });
  const args=()=>({id:s.id,revision:s.revision,jobIds});
  await assert.rejects(e.scripts.fill(args()),/锁定/);locked=false;await assert.rejects(e.scripts.fill(args()),/空位/);
  assert.equal(writes.length,0);assert.equal(s.placements,undefined);
  collision=false;await assert.rejects(e.scripts.fill(args()),/第 2 句/);head='00:00:10:00';
  const done=await e.scripts.fill(args());assert.deepEqual([done.added,done.existing,done.frames],[2,1,84]);
  assert.deepEqual(writes.slice(-3).map(x=>x[0]),[48,84,108]);assert.equal(writes.at(-1)[2],writes[0][2]);assert.notEqual(writes.at(-2)[2],writes[0][2]);
  assert.equal((await e.scripts.fill(args())).existing,3);
  const old=s.rows[0].revision;e.scripts.save({...s,rows:s.rows.map((r,i)=>({...r,leadSeconds:i===0?.25:r.leadSeconds}))});assert.equal(s.rows[0].revision,old);
  await assert.rejects(e.scripts.fill(args()),/留白或帧率/);
  target='another';assert.equal((await e.scripts.fill(args())).added,3);
  await assert.rejects(e.scripts.fill({...args(),jobIds:[...jobIds].reverse()}),/第 1 句/);
});
