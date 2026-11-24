const {test}=require('node:test');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {Engine}=require('../lib/engine.cjs'),{Providers}=require('../lib/providers.cjs'),{Media}=require('../lib/media.cjs');
const Rhythm=require('../lib/script-rhythm.cjs'),{adjustPause}=require('../lib/script-pause.cjs');
function temp(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-performance-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;}
test('剧本表演独立持久化，旧定版保留，重录与改词区分，角色 ID 随当前选择',async t=>{
  const dir=temp(t),args={dir,vault:{status:()=>({}),redact:String},media:{}},e=new Engine(args);
  const s=await e.scripts.analyze({manual:true,title:'试录',source:'甲：回来。'});e.scripts.save({...s,voices:[{speaker:'甲',voiceId:'voice-A'}]});
  const r=s.rows[0],file=path.join(dir,'表演.wav');fs.writeFileSync(file,'fixture');
  r.adoption={jobId:'之前定版',revision:r.revision};const rev=r.revision;
  e.performances.save=async({text})=>({file,id:'actor',duration:1,text,enabled:true});
  const captured=await e.scripts.capture({id:s.id,rowId:r.id,kind:'performance',revision:s.revision});
  const reopened=new Engine(args).scripts.get(s.id);assert.deepEqual(reopened.rows[0].adoption,r.adoption);
  assert.equal(reopened.rows[0].revision,rev);assert.equal(reopened.rows[0].performance.id,'actor');
  const input=()=>e.scripts.prepare(captured,[r])[0].p;
  assert.equal(input().performanceId,'actor');assert.equal(input().voiceId,'voice-A');
  assert.equal(input().tuning,undefined);
  captured.voices[0].tuning={stability:0.45,similarity_boost:0.92};
  assert.deepEqual(input().tuning,captured.voices[0].tuning);
  e.scripts.performanceMode({id:s.id,rowId:r.id,revision:s.revision,enabled:false});assert.equal(input().model,'eleven_v4');
  e.scripts.performanceMode({id:s.id,rowId:r.id,revision:s.revision,enabled:true});
  captured.voices[0].voiceId='voice-B';assert.equal(input().voiceId,'voice-B');
  r.text='别走。';assert.throws(input,/台词已改/);
});
test('ElevenLabs 表演接口只发送选定角色和录音，不让剧本标签进入语音转换',async t=>{
  const file=path.join(temp(t),'音.wav');fs.writeFileSync(file,'test bytes');
  let sent;const client=new Providers({get:()=> 'test',redact:String},{fetchImpl:async(url,opt)=>{sent={url,opt};return new Response(Buffer.from('abc'));}});
  const p={kind:'script',provider:'eleven',model:'eleven_multilingual_sts_v2',text:'回来。',performanceText:'回来。',voiceId:'A',performanceFile:file,preserveEmotion:true,outputFormat:'mp3_44100_128'};
  assert.equal((await client.synthesize(p)).toString(),'abc');assert.match(sent.url,/\/voice-changer\/A\?output_format=mp3_44100_128$/);
  assert.equal(sent.opt.body.get('remove_background_noise'),'true');assert.equal(sent.opt.body.get('model_id'),p.model);assert.equal(await sent.opt.body.get('audio').text(),'test bytes');assert.equal(sent.opt.body.has('text'),false);
  assert.equal(sent.opt.body.has('voice_settings'),false);
  const tuning={stability:0.45,similarity_boost:0.92};
  await client.synthesize({...p,tuning});
  assert.deepEqual(JSON.parse(sent.opt.body.get('voice_settings')),tuning);
  await assert.rejects(client.synthesize({...p,text:'别走。'}),/一致/);
});
test('句内静音逐采样增减，原文件、字和总长度保留，挡下切字和末尾截音',t=>{
  const dir=temp(t),base=path.join(dir,'原.wav'),next=path.join(dir,'备选.wav');new Media().silence(base,1,48000);
  const b=fs.readFileSync(base);for(let i=24000;i<32000;i++)b.writeInt16LE(12000,44+2*i);fs.writeFileSync(base,b);
  adjustPause(base,next,.2,.1);const plus=fs.readFileSync(next);assert.equal(plus.length,b.length);assert.equal(plus.readInt16LE(44+2*24000),0);assert.equal(plus.readInt16LE(44+2*28800),12000);assert.deepEqual(fs.readFileSync(base),b);
  adjustPause(base,next,.2,-.1);assert.equal(fs.readFileSync(next).readInt16LE(44+2*19200),12000);
  assert.throws(()=>adjustPause(base,next,.55,.1),/正在发声/);assert.throws(()=>adjustPause(base,next,.45,-.1),/碰到发声/);
  b.writeInt16LE(2000,b.length-22);fs.writeFileSync(base,b);assert.throws(()=>adjustPause(base,next,.2,.1),/句尾/);
});
test('同句原版及返修一起移位，同轨冲突、锁轨和过期剪点均被拦截，保存失败可重试',async()=>{
  let failSave=false,locked=false,collision=false,writes=0;
  const clips=['a','b'].map(node=>({node,start:100,end:124,GetStart(){return this.start;},GetEnd(){return this.end;},GetUniqueId(){return this.node;}}));
  const tl={GetStartFrame:()=>0,GetEndFrame:()=>300,GetCurrentTimecode:()=>'00:00:04:04',GetIsTrackLocked:()=>locked,GetIsTrackEnabled:()=>true,
    GetItemListInTrack:(_,i)=>[clips[i-1],...(collision?[{GetUniqueId:()=>'other',GetStart:()=>90,GetEnd:()=>110}]:[])],
    MoveItems(items,{startFrame},linked,subFrame){assert.deepEqual(items,clips);assert.equal(linked,false);assert.equal(subFrame,false);writes++;items.forEach(c=>{c.start=startFrame;c.end=startFrame+24;});return true;},ExportThumbnails:()=>null};
  const row={id:'r'},plan={},ctx={timeline:tl,manager:{SaveProject:()=>!failSave}},base={ctx,plan,row,baseJob:{},engine:{changed(){}},checkContext:async()=>{},summary:()=>({}),timecodeAt:String,fps:{n:24,d:1},drop:false};
  function move(expected,frame){const found=new Map(clips.map((c,i)=>[c.node,{...c,track:i+1,item:c}]));return Rhythm.run({...base,found,original:found.get('a')},{action:'moveDialogue',expected,frame});}
  locked=true;await assert.rejects(move(100,92),/锁定/);locked=false;collision=true;await assert.rejects(move(100,92),/同轨/);collision=false;await assert.rejects(move(99,92),/已经移动/);assert.equal(writes,0);
  failSave=true;await assert.rejects(move(100,92),/保存失败/);assert.equal(plan.rhythm.r.pending,92);failSave=false;
  await move(100,92);assert.equal(writes,1);assert.equal(plan.rhythm.r.pending,undefined);await move(92,100);assert.equal(writes,2);
  // 宿主在写入时拒绝且所有剪点仍在原位，新一轮回填无需等待恢复。
  tl.MoveItems=()=>false;
  await assert.rejects(move(100,91),/未能移动/);assert.equal(plan.rhythm.r.pending,undefined);
  delete tl.MoveItems;delete tl.ExportThumbnails;
  await assert.rejects(move(100,91),/不支持脚本移动/);assert.equal(plan.rhythm.r.pending,undefined);
  // 模拟 0.10.1 已经保存的失败记录。重开对画面只读核对并修复工作台，不改时间线。
  plan.rhythm.r.pending=91;
  const found=new Map(clips.map((c,i)=>[c.node,{...c,track:i+1,item:c}]));
  const opened=await Rhythm.run({...base,found,original:found.get('a')},{action:'rhythmOpen'});
  assert.equal(plan.rhythm.r.pending,undefined);
  assert.deepEqual(opened.capabilities,{move:false,picture:false});
  assert.equal(opened.lineStart,100);assert.match(opened.pictureMessage,/监看器/);
});
