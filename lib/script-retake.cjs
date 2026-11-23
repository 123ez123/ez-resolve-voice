// 剧本初排保留原素材。返修只在该句的原剪点旁放一份备选，通过片段启用状态切换。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const Rhythm=require('./script-rhythm.cjs');
const {fpsRatio,timecodeFrame}=require('./resolve.cjs');

function recording(engine,scene,row,jobId){
  const j=engine.store.data.jobs.find(j=>j.id===jobId);
  if(!j||j.sessionId!==scene.id||j.rowId!==row.id||j.params.kind!=='script'||j.status!=='complete'||!(j.duration>0)||!fs.existsSync(j.file))throw Error('找不到本句的完整录音，请核对文件位置');
  if(j.params.text!==row.text||j.params.speaker!==row.speaker||j.params.voiceId!==scene.voices.find(v=>v.speaker===row.speaker)?.voiceId)throw Error('这条录音与目前的台词、角色或音色不符，请选择对应版本');
  return j;
}
function audioFile(job,fps,frames){
  const folder=path.dirname(job.file);
  if(frames==null){
    const legacy=path.join(folder,path.parse(job.file).name+'-回填-'+fps.n+'-'+fps.d+'.wav');
    if(fs.existsSync(legacy))return legacy;
  }
  const dir=path.join(folder,'回填素材',Number((fps.n/fps.d).toFixed(3))+'fps');
  return path.join(frames==null?dir:path.join(dir,'返修-'+frames+'帧'),path.basename(job.file));
}
async function conform(engine,job,fps,frames,retake=false){
  const file=audioFile(job,fps,retake?frames:null);
  if(!fs.existsSync(file)){
    fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.'+crypto.randomUUID()+'.partial.wav';
    try{await engine.media.fit(job.file,temp,frames*fps.d/fps.n);fs.renameSync(temp,file);}
    finally{fs.rmSync(temp,{force:true});}
  }
  return file;
}
function timecodeAt(frame,fps,drop){
  const rate=Math.round(fps.n/fps.d);
  if(drop){
    if(fps.d!==1001||![30,60].includes(rate))throw Error('不支持该丢帧时间码');
    const skip=rate===30?2:4,minute=rate*60-skip,ten=rate*600-skip*9;
    frame+=skip*9*Math.floor(frame/ten)+skip*Math.max(0,Math.floor((frame%ten-skip)/minute));
  }
  const pad=n=>String(n).padStart(2,'0');
  return [Math.floor(frame/(rate*3600)),Math.floor(frame/(rate*60))%60,Math.floor(frame/rate)%60].map(pad).join(':')+(drop?';':':')+pad(frame%rate);
}
async function inspect(timeline,entries,frames){
  const markers=new Map(entries.map(e=>['EZ_JOB:'+e.markerId,e])),found=new Map();
  const tracks=await timeline.GetTrackCount('audio');
  for(let track=1;track<=tracks;track++){
    const trackName=await timeline.GetTrackName('audio',track);
    for(const item of await timeline.GetItemListInTrack('audio',track)||[]){
      const marks=Object.values(await item.GetMarkers()||{});let entry=marks.map(m=>markers.get(m.customData)).find(Boolean);
      // 仅对上次尚未打完标记的写入，使用本句专属文件、返修轨及位置找回。
      if(!entry && entries.some(e=>e.pending&&e.track===trackName)){
        const file=await (await item.GetMediaPoolItem())?.GetClipProperty('File Path');
        const start=await item.GetStart();
        entry=entries.find(e=>e.pending&&e.track===trackName&&e.file===file&&e.start===start);
      }
      if(!entry)continue;
      if(found.has(entry.jobId))throw Error('发现本句的多个副本，请先在时间线区分目标');
      const media=await item.GetMediaPoolItem(),start=await item.GetStart(),end=await item.GetEnd(),node=await item.GetUniqueId();
      if(!media||await media.GetClipProperty('File Path')!==entry.file||(entry.nodeId&&entry.nodeId!==node)||
         end-start!==frames||await item.GetLeftOffset()!==0||await item.GetRightOffset()!==0)
        throw Error('本句已裁剪、换素材或改变长度，请保留剪辑并人工核对');
      for(const linked of await item.GetLinkedItems()||[])if(await linked.GetUniqueId()!==node)throw Error('本句已与其他片段链接，请先核对链接后返修');
      found.set(entry.jobId,{item,start,end,track,node,enabled:await item.GetClipEnabled()});
    }
  }
  for(const e of entries)if(!found.has(e.jobId)&&!e.pending)throw Error('未找到本句原位片段，已停止。请核对时间线、删除或更换的片段');
  const base=found.get(entries[0].jobId);
  for(const v of found.values())if(v.start!==base.start||v.end!==base.end)throw Error('本句的原版与备选已被分别移动，请核对剪点');
  return found;
}
async function run(engine,scene,request){
  const {revision,rowId,jobId,action='inspect',projectId,timelineId}=request;
  if((!Rhythm.actions.has(action)&&!['inspect','locate','use','original'].includes(action))||scene.revision!==revision)throw Error('场次已更新，请重开本句');
  const ctx=await engine.bridge.context(),tl=ctx.timeline,pid=await ctx.project.GetUniqueId(),tid=await tl.GetUniqueId();
  if(!['inspect','rhythmOpen'].includes(action)&&(pid!==projectId||tid!==timelineId))throw Error('时间线已切换，请重新打开原位返修');
  const plan=scene.placements?.find(p=>p.projectId===pid&&p.timelineId===tid);
  if(!plan)throw Error('这场尚未回填到当前时间线，请回到原时间线');
  const fps=fpsRatio(await tl.GetSetting('timelineFrameRate'));
  if(fps.n*plan.fps.d!==plan.fps.n*fps.d)throw Error('时间线帧率已改变，请核对剪点');
  const drop=String(await tl.GetSetting('timelineDropFrameTimecode'))==='1'||(await tl.GetCurrentTimecode()).includes(';');
  const cacheKey=JSON.stringify([pid,tid,scene.id,rowId,revision]);
  // 只读逐帧预览复用本次打开的剪点，省去每点一帧都扫描整场；任何剪辑写入仍从宿主重新核对。
  if(['rhythmFrame','rhythmHead','rhythmSeek'].includes(action)&&engine.scripts?.lastRhythm?.key===cacheKey){
    return Rhythm.preview(ctx,request,engine.scripts.lastRhythm.state,fps,drop,timecodeAt,checkContext);
  }
  const jobs=engine.store.data.jobs,row=scene.rows.find(r=>r.id===rowId);
  const baseJob=jobs.find(j=>j.rowId===rowId&&j.sessionId===scene.id&&plan.jobIds.includes(j.id));
  if(!row||!baseJob)throw Error('这句还没有初次回填记录');
  const frames=Math.ceil(baseJob.duration*fps.n/fps.d);
  const base={jobId:baseJob.id,markerId:baseJob.id,file:audioFile(baseJob,fps),nodeId:plan.nodes?.[baseJob.id]};
  // 上一版本的场次未随计划保存片段 ID；可从当时回填时留下的本地收据核实。
  if(!base.nodeId && engine.bridge.stateDir){
    const receipt=path.join(engine.bridge.stateDir,'fill-'+crypto.createHash('sha256').update(tid).digest('hex').slice(0,24)+'-'+base.jobId+'.json');
    if(fs.existsSync(receipt)){
      let saved;try{saved=JSON.parse(fs.readFileSync(receipt,'utf8'));}catch{throw Error('原片段回填记录无法读取，请核对原时间线');}
      if(saved.projectId!==pid||saved.timelineId!==tid||saved.jobId!==base.jobId||!saved.nodeId)throw Error('原片段回填记录不一致，请核对原时间线');
      base.nodeId=saved.nodeId;
    }
  }
  const patch=plan.retakes?.[rowId]||{alternates:[]};
  const entries=[base,...patch.alternates];
  let found=await inspect(tl,entries,frames);
  const original=found.get(base.jobId);
  const current=()=>[...found].filter(([,v])=>v.enabled===true).map(([id])=>id);
  const tc=timecodeAt(original.start,fps,drop);
  const sourceSeconds=jobs.find(j=>j.rowId===row.id&&j.id===jobId)?.duration;
  const summary=()=>({sourceSeconds,pending:!!patch.switching,projectId:pid,timelineId:tid,timecode:tc,frames,fps:fps.n/fps.d,baseId:base.jobId,activeId:current().length===1?current()[0]:null});
  async function checkContext(){
    if(scene.revision!==revision||await (await ctx.manager.GetCurrentProject()).GetUniqueId()!==pid||await (await ctx.project.GetCurrentTimeline()).GetUniqueId()!==tid)throw Error('场次或时间线已改变，请重新定位');
  }
  if(Rhythm.actions.has(action)){
    const state=await Rhythm.run({engine,scene,row,plan,ctx,found,original,baseJob,checkContext,summary,timecodeAt,fps,drop},request);
    if(engine.scripts)engine.scripts.lastRhythm={key:cacheKey,state:{...state,picture:null,pauseTake:null}};
    return state;
  }
  if(engine.scripts)engine.scripts.lastRhythm=null;
  if(action==='inspect')return summary();
  if(action==='locate'){
    await checkContext();if(!await tl.SetCurrentTimecode(tc)||timecodeFrame(await tl.GetCurrentTimecode(),fps,drop)!==original.start)throw Error('播放头未定位到本句');
    return summary();
  }
  const wanted=action==='original'?baseJob:recording(engine,scene,row,jobId);
  if(action==='use'&&wanted.params.speaker!==baseJob.params.speaker)throw Error('这句已改归其他角色，请先核对原角色轨');
  // 极少数情况下宿主已插入备选，但插件在静音与保存写入收据之前退出。
  // 能唯一确认两条都属于本次操作时，允许明确切回其中一个，保护其余轨道。
  const recoverable=()=>current().length===2&&current().includes(base.jobId)&&patch.alternates.some(a=>a.pending&&current().includes(a.jobId))&&current().includes(wanted.id);
  if(!patch.switching&&current().length!==1&&!recoverable())throw Error('本句当前为静音或叠声，请核对原版和备选片段的启用状态');
  if(patch.switching&&![patch.switching.from,patch.switching.to].includes(wanted.id))throw Error('上次切换中断，请先恢复原先使用的版本，或完成上次切换');
  if(!patch.switching&&current()[0]===wanted.id)return {...summary(),duplicate:true};
  async function checkTracks(){
    for(const {track} of found.values())if(await tl.GetIsTrackLocked('audio',track)||!await tl.GetIsTrackEnabled('audio',track))throw Error('本句所在轨道已锁定或静音，请核对轨道状态');
  }
  await checkTracks();
  (plan.retakes||={})[rowId]=patch;
  if(!found.has(wanted.id)){
    const file=await conform(engine,wanted,fps,frames,true);
    let alt=patch.alternates.find(e=>e.jobId===wanted.id);
    if(!alt){
      const index=Number(wanted.takeNumber)||jobs.filter(j=>j.rowId===rowId&&j.status==='complete').reverse().findIndex(j=>j.id===wanted.id)+1;
      alt={jobId:wanted.id,markerId:'retake-'+crypto.createHash('sha256').update(baseJob.id+'|'+wanted.id).digest('hex').slice(0,32),
        file,track:'EZ 返修 · '+baseJob.params.speaker+' · V'+index,start:original.start,pending:true};
      patch.alternates.push(alt);engine.changed();
    }
    await checkContext();
    const placed=await engine.bridge.insertAudio({projectId:pid,timelineId:tid,fps,start:original.start,end:original.end},file,
      {kind:'script',jobId:alt.markerId,frames,standby:true,roleColor:new Map(plan.colors).get(baseJob.params.speaker),trackName:alt.track});
    alt.nodeId=placed.nodeId;delete alt.pending;engine.changed();
  }
  found=await inspect(tl,[base,...patch.alternates],frames);
  await checkTracks();await checkContext();
  if(found.get(base.jobId).start!==original.start)throw Error('返修期间剪点发生变化，请重新定位');
  const target=found.get(wanted.id);
  if(!target)throw Error('未找到返修目标');
  const active=current();
  if(!patch.switching&&active.length!==1&&!recoverable())throw Error('本句启用状态已改变，请重新核对');
  const previous=patch.switching?.from||(recoverable()?base.jobId:active[0]);
  // 先记下两端再切换；突然退出时，下次能完成同一切换或回到原先录音。
  patch.switching={from:previous,to:wanted.id};engine.changed();
  try{
    for(const [id,v] of found)if(id!==wanted.id&&v.enabled){
      if(!await v.item.SetClipEnabled(false)||await v.item.GetClipEnabled()!==false)throw Error('原版本未能停用');
      v.enabled=false;
    }
    if(!target.enabled&&(!await target.item.SetClipEnabled(true)||await target.item.GetClipEnabled()!==true))throw Error('备选未能启用');
    target.enabled=true;
    if(!await ctx.manager.SaveProject())throw Error('工程保存失败');
  }catch(error){
    const old=found.get(previous);
    if(old && old!==target && await target.item.SetClipEnabled(false) && await old.item.SetClipEnabled(true) && await ctx.manager.SaveProject()){delete patch.switching;engine.changed();}
    throw Error('切换未完成：'+error.message+'。请核对本句后重试');
  }
  delete patch.switching;patch.activeId=wanted.id;engine.changed();return summary();
}
module.exports={recording,conform,run,timecodeAt};
