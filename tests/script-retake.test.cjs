const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs'),{timecodeAt}=require('../lib/script-retake.cjs'),{timecodeFrame}=require('../lib/resolve.cjs');

test('采用旧演法的录音可在重启后恢复，试听或再次生成不改变定版，改词后拒绝沿用',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-adopt-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const args={dir,vault:{status:()=>({}),redact:String,get:()=>''},media:{},bridge:{}};
  const engine=new Engine(args),s=await engine.scripts.analyze({manual:true,title:'导演验收',source:'甲：回来。'});
  engine.scripts.save({...s,voices:[{speaker:'甲',voiceId:'A'}]});
  const row=s.rows[0],file=path.join(dir,'one.wav');fs.writeFileSync(file,'fixture');
  for(const id of ['V2','V1'])engine.store.data.jobs.push({id,sessionId:s.id,rowId:row.id,takeNumber:id==='V1'?1:2,revision:id==='V1'?row.revision-1:row.revision,params:{text:row.text,speaker:'甲',voiceId:'A',kind:'script'},status:'complete',duration:1,file});
  const query={id:s.id,revision:s.revision,rowId:row.id,jobId:'V1'};
  engine.scripts.adopt(query);assert.throws(()=>engine.scripts.adopt({...query,jobId:'V2'}),/更新/);
  const fresh=new Engine(args),saved=fresh.scripts.get(s.id);assert.equal(saved.rows[0].adoption.jobId,'V1');
  fresh.scripts.save({...saved,rows:saved.rows.map(r=>({...r,text:'走吧。'}))});
  assert.notEqual(saved.rows[0].adoption.revision,saved.rows[0].revision);
  assert.throws(()=>fresh.scripts.adopt({...query,revision:saved.revision}),/台词/);
  await assert.rejects(fresh.scripts.fill({id:s.id,revision:saved.revision,jobIds:['V1']}),/已完成版本/);
  fs.unlinkSync(file);assert.throws(()=>fresh.scripts.adopt({...query,revision:saved.revision}),/完整录音/);
});
test('回到镜头在通常及丢帧时间码的分钟边界逐帧往返',()=>{
  for(const fps of [{n:24000,d:1000},{n:30000,d:1001},{n:60000,d:1001}]){
    for(const drop of fps.d===1001?[true,false]:[false]){
      for(const frame of [0,1,1799,1800,1801,17981,17982,107892,216000,484235]){
        assert.equal(timecodeFrame(timecodeAt(frame,fps,drop),fps,drop),frame);
      }
    }
  }
});
test('单句返修故障恢复、重试去重、手动剪辑和错误时间线防护',async t=>{
  const {run}=require('../lib/script-retake.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-retake-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const fps={n:24000,d:1000},baseFile=path.join(dir,'初版.wav'),nextFile=path.join(dir,'新版.wav');
  for(const f of [baseFile,nextFile])fs.writeFileSync(f,'fixture');
  const row={id:'r',revision:0,text:'我在。',speaker:'甲'},scene={id:'s',revision:1,rows:[row],voices:[{speaker:'甲',voiceId:'A'}],placements:[{projectId:'p',timelineId:'t',jobIds:['a'],fps,colors:[['甲','Blue']]}]};
  const jobs=[baseFile,nextFile].map((file,i)=>({id:i?'b':'a',rowId:'r',sessionId:'s',file,duration:1,status:'complete',params:{kind:'script',text:'我在。',speaker:'甲',voiceId:'A'}}));
  let fail=false,locked=false,timelineId='t',saves=0,insertions=0;
  function item(id,file,enabled){return {enabled,start:500,end:524,GetUniqueId:()=>id,GetMarkers:()=>({0:{customData:'EZ_JOB:'+id}}),GetMediaPoolItem:()=>({GetClipProperty:()=>file}),GetStart(){return this.start;},GetEnd(){return this.end;},GetLinkedItems:()=>[],GetLeftOffset:()=>0,GetRightOffset:()=>0,GetClipEnabled(){return this.enabled;},SetClipEnabled(v){if(fail&&v&&id!=='a')return false;this.enabled=v;return true;}};}
  const tracks=[[item('a',path.join(dir,'回填素材','24fps','初版.wav'),true)],[]];
  const tl={GetUniqueId:()=>timelineId,GetSetting:k=>k==='timelineFrameRate'?'24':'0',GetCurrentTimecode:()=>'00:00:00:00',GetTrackCount:()=>2,GetItemListInTrack:(_,i)=>tracks[i-1],GetTrackName:(_,i)=>['EZ 对白 · 甲','EZ 返修 · 甲 · V2'][i-1],GetIsTrackEnabled:()=>true,GetIsTrackLocked:()=>locked};
  const project={GetUniqueId:()=>'p',GetCurrentTimeline:()=>tl},ctx={timeline:tl,project,manager:{GetCurrentProject:()=>project,SaveProject:()=>{saves++;return true;}}};
  const engine={store:{data:{jobs}},changed(){},media:{fit:(_,out)=>fs.writeFileSync(out,'tested')},bridge:{context:()=>ctx,insertAudio:(_,file,opts)=>{insertions++;assert.equal(opts.standby,true);tracks[1].push(item(opts.jobId,file,false));return {nodeId:opts.jobId};}}};
  const request=action=>run(engine,scene,{revision:1,rowId:'r',jobId:'b',projectId:'p',timelineId:'t',action});
  assert.equal((await request('inspect')).activeId,'a');
  locked=true;await assert.rejects(request('use'),/锁定/);assert.equal(insertions,0);locked=false;
  fail=true;await assert.rejects(request('use'),/未完成/);assert.equal(tracks[0][0].enabled,true);assert.equal(tracks[1][0].enabled,false);
  fail=false;assert.equal((await request('use')).activeId,'b');assert.equal((await request('use')).duplicate,true);
  assert.equal((await request('original')).activeId,'a');assert.equal(insertions,1);assert.ok(saves>=3);
  tracks[0][0].end--;await assert.rejects(request('use'),/裁剪/);tracks[0][0].end++;
  tracks[0].push(tracks[0][0]);await assert.rejects(request('use'),/多个副本/);tracks[0].pop();
  timelineId='other';await assert.rejects(request('use'),/时间线已切换/);assert.equal(tracks[0][0].enabled,true);
});
