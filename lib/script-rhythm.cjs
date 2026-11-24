// 按当前画面编排：移动台词时同时移动本句的所有备选；独立呼吸固定在画面帧上。
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {timecodeFrame}=require('./resolve.cjs');
const actions=new Set(['rhythmOpen','rhythmFrame','rhythmHead','rhythmSeek','editPause','moveDialogue','placeBreath','removeBreath']);
async function capabilities(tl){
  if(Number.isInteger(tl._object))return tl.EZRhythmCapabilities();
  return {move:typeof tl.MoveItems==='function',picture:typeof tl.ExportThumbnails==='function'};
}
async function pictureAt(tl,frame,first,last,supported){
  if(!supported)return {picture:null,pictureMessage:'可点「监看器定位」在达芬奇查看此帧'};
  let picture=null,pictureMessage='';
  // 只读取当前镜头合成图。官方导出接口使用相对时间线起点的帧号。
  try{
    const r=frame<last&&await tl.ExportThumbnails([{frameOffset:frame-first,label:''}],{outputType:'encodedString',encodedImageFormat:'jpg',maxDimension:480,quality:74});
    if(r?.success&&typeof r.data==='string'&&r.data.length<2500000)picture='data:image/jpeg;base64,'+r.data;
    else pictureMessage='当前帧没有可用画面';
  }catch{pictureMessage='当前宿主无法读取预览，可在达芬奇监看器看画面';}
  return {picture,pictureMessage};
}
function checkFrame(frame,first,last,fps){
  if(!Number.isSafeInteger(frame)||frame<first||frame>last+Math.ceil(30*fps.n/fps.d))throw Error('目标帧超出可编辑的镜头范围');
}
async function preview(ctx,q,state,fps,drop,timecodeAt,checkContext){
  const tl=ctx.timeline,first=await tl.GetStartFrame(),last=await tl.GetEndFrame();
  const head=timecodeFrame(await tl.GetCurrentTimecode(),fps,drop),frame=q.action==='rhythmHead'?head:q.frame;
  checkFrame(frame,first,last,fps);
  if(q.action==='rhythmSeek'){
    await checkContext();
    if(!await tl.SetCurrentTimecode(timecodeAt(frame,fps,drop))||timecodeFrame(await tl.GetCurrentTimecode(),fps,drop)!==frame)throw Error('监看器未能定位到目标帧');
  }
  return {...state,first,frame,head:q.action==='rhythmSeek'?frame:head,timecode:timecodeAt(frame,fps,drop),...await pictureAt(tl,frame,first,last,state.capabilities.picture)};
}
async function movable(tl,items,destination){
  const owned=new Set(items.map(v=>v.node));
  for(const v of items){
    if(await tl.GetIsTrackLocked('audio',v.track)||!await tl.GetIsTrackEnabled('audio',v.track))throw Error('目标音轨已锁定或静音');
    for(const item of await tl.GetItemListInTrack('audio',v.track)||[]){
      if(owned.has(await item.GetUniqueId()))continue;
      if(await item.GetStart()<destination+v.end-v.start&&await item.GetEnd()>destination)throw Error('这个位置已有同轨片段，请另选一帧');
    }
  }
}
async function move(tl,items,frame,expected,checkContext,manager,beforeMove){
  const from=items[0].start;if(from===frame){
    await checkContext();
    if(!await manager.SaveProject())throw Error('当前剪点尚未保存，请重试');
    return;
  }
  if(expected!==from)throw Error('剪点已经移动，请重新打开对画面');
  await movable(tl,items,frame);await checkContext();
  for(const v of items)if(await v.item.GetStart()!==from||await v.item.GetEnd()!==v.end)throw Error('操作期间剪点有变，请重新核对');
  // 由宿主一次移动整组，关闭联动与亚帧；禁止波纹剪辑或带动其他角色。
  beforeMove?.();
  if(!await tl.MoveItems(items.map(v=>v.item),{startFrame:frame},false,false))throw Error('达芬奇未能移动本句，请检查锁轨、碰撞或软件版本');
  for(const v of items)if(await v.item.GetStart()!==frame||await v.item.GetEnd()!==frame+v.end-v.start)throw Error('达芬奇读回的位置不符，请检查当前剪点');
  if(!await manager.SaveProject())throw Error('剪点已移动，但工程保存失败，请保存后重新核对');
}
async function findBreath(tl,entry){
  if(!entry)return null;
  let match=null;
  for(let i=1;i<=await tl.GetTrackCount('audio');i++){
    for(const item of await tl.GetItemListInTrack('audio',i)||[]){
      const node=await item.GetUniqueId(),marks=Object.values(await item.GetMarkers()||{});
      const marked=marks.some(m=>m.customData==='EZ_JOB:'+entry.key);
      let media;
      if(node!==entry.node&&!marked){
        if(entry.node)continue;
        // 半途退出时片段可能尚未来得及打标。只按这口呼吸的专属文件找回，多个候选一律停止。
        media=await item.GetMediaPoolItem();
        if(!media||await media.GetClipProperty('File Path')!==entry.file)continue;
      }
      const start=await item.GetStart(),end=await item.GetEnd();media||=await item.GetMediaPoolItem();
      if(match||entry.node&&node!==entry.node||!media||await media.GetClipProperty('File Path')!==entry.file||end-start!==entry.frames||
        await item.GetLeftOffset()!==0||await item.GetRightOffset()!==0)throw Error('呼吸素材或剪点已变更，请核对当前时间线');
      for(const linked of await item.GetLinkedItems()||[])if(await linked.GetUniqueId()!==node)throw Error('呼吸与其他素材已链接，请先核对');
      match={item,track:i,start,end,node};
    }
  }
  if(!match&&entry.node&&!entry.removing)throw Error('原呼吸片段已移除，请核对时间线');
  return match;
}
async function run({engine,scene,row,plan,ctx,found,original,baseJob,checkContext,summary,timecodeAt,fps,drop},q){
  const tl=ctx.timeline,action=q.action;
  const first=await tl.GetStartFrame(),last=await tl.GetEndFrame(),home=original.start;
  const placement=plan.rhythm?.[row.id]||{home};
  const supported=await capabilities(tl);
  let breath=await findBreath(tl,placement.breath);
  const head=timecodeFrame(await tl.GetCurrentTimecode(),fps,drop);
  const frame=action==='rhythmOpen'?home:action==='rhythmHead'?head:q.frame;
  checkFrame(frame,first,Math.max(last,original.end),fps);
  const save=()=>{(plan.rhythm||={})[row.id]=placement;engine.changed();};
  // 原版与各备选的素材身份、长度、位置已经由 inspect 核对。
  // 旧版本在完全没移动时也可能留下 pending；目的地已到但尚未保存的记录留待重试。
  if(placement.pending!==undefined&&home===(placement.start??placement.home)&&home!==placement.pending){
    await checkContext();delete placement.pending;save();
  }
  const isMove=action==='moveDialogue',isBreath=action==='placeBreath';
  if(!supported.move&&(isMove||isBreath&&breath))throw Error('当前达芬奇不支持脚本移动剪点，可用「监看器定位」查看目标帧');
  if(isMove){
    if(plan.retakes?.[row.id]?.switching)throw Error('先完成本句的版本切换');
    const items=[...found.values()];
    try{
      await move(tl,items,frame,q.expected,checkContext,ctx.manager,()=>{placement.pending=frame;save();});
    }catch(error){
      if(placement.pending===frame&&frame!==home){
        // 写入超时或读回失败时保留现场，只有宿主确认所有剪点仍在原位才解除阻止。
        await checkContext();
        const positions=await Promise.all(items.map(async v=>await v.item.GetStart()===v.start&&await v.item.GetEnd()===v.end));
        if(positions.every(Boolean)){delete placement.pending;save();}
      }
      throw error;
    }
    placement.start=frame;delete placement.pending;save();
  }
  if(isBreath&&breath){
    // 同一条呼吸拾取一次，此后改落点不重录、不重新生成。
    await move(tl,[breath],frame,q.expected,checkContext,ctx.manager);breath.start=frame;
    placement.breath.node=breath.node;placement.breath.start=frame;save();
  }else if(isBreath){
    if(q.expected!=null)throw Error('原呼吸已变更，请重开对画面');
    const trackName='EZ 呼吸 · '+baseJob.params.speaker;
    let matchingTracks=0,trackIndex=0;
    for(let i=1;i<=await tl.GetTrackCount('audio');i++){
      if(await tl.GetTrackName('audio',i)!==trackName)continue;
      trackIndex=i;
      if(++matchingTracks>1||await tl.GetIsTrackLocked('audio',i)||!await tl.GetIsTrackEnabled('audio',i))throw Error('请核对呼吸轨是否重名、锁定或静音');
    }
    const sample=row.breath;
    if(!sample||!fs.existsSync(sample.file))throw Error('请先录一口独立呼吸');
    if(placement.breath?.removing)throw Error('请先完成移出呼吸，再重新放置');
    const desiredFrames=placement.breath?.frames??Math.ceil(sample.duration*fps.n/fps.d);
    if(trackIndex){
      for(const item of await tl.GetItemListInTrack('audio',trackIndex)||[]){
        if(await item.GetStart()<frame+desiredFrames&&await item.GetEnd()>frame)throw Error('呼吸轨此处已有片段，请另选一帧');
      }
    }
    if(placement.breath&&placement.breath.start!==frame){
      // 上次只有意图记录且已逐轨确认文件没有落地，可以安全重选落点。
      placement.breath.start=frame;save();
    }
    if(!placement.breath){
      const frames=Math.ceil(sample.duration*fps.n/fps.d);
      const file=path.join(path.dirname(baseJob.file),'回填素材','呼吸',sample.id+'-'+fps.n+'-'+fps.d+'.wav');
      fs.mkdirSync(path.dirname(file),{recursive:true});
      if(!fs.existsSync(file)){
        const temp=file+'.'+randomUUID()+'.wav';try{await engine.media.fit(sample.file,temp,frames*fps.d/fps.n);fs.renameSync(temp,file);}finally{fs.rmSync(temp,{force:true});}
      }
      placement.breath={key:'breath-'+randomUUID(),sampleId:sample.id,file,frames,start:frame};save();
    }
    const b=placement.breath;
    await checkContext();
    const p=await engine.bridge.insertAudio({projectId:plan.projectId,timelineId:plan.timelineId,fps,start:frame,end:frame+b.frames},b.file,
      {kind:'script',jobId:b.key,frames:b.frames,roleColor:new Map(plan.colors).get(baseJob.params.speaker),trackName});
    b.node=p.nodeId;save();breath=await findBreath(tl,b);
  }else if(action==='removeBreath'&&placement.breath){
    if(breath){
      if(q.expected!==breath.start||await tl.GetIsTrackLocked('audio',breath.track))throw Error('呼吸位置已变或音轨已锁定');
      placement.breath.removing=true;save();await checkContext();
      if(!await tl.DeleteClips([breath.item],false))throw Error('达芬奇未能移出呼吸');
    }
    if(!await ctx.manager.SaveProject())throw Error('呼吸已移出，请保存工程后重试');delete placement.breath;breath=null;save();
  }
  let pauseTake=null;
  if(action==='rhythmSeek'){
    await checkContext();
    if(!await tl.SetCurrentTimecode(timecodeAt(frame,fps,drop))||timecodeFrame(await tl.GetCurrentTimecode(),fps,drop)!==frame)throw Error('监看器未能定位到目标帧');
  }
  if(action==='editPause'){
    const active=[...found].filter(([,v])=>v.enabled),delta=q.delta;
    if(active.length!==1||q.expected!==home||q.activeId!==active[0][0])throw Error('正在用的版本或剪点已变，请重开对画面');
    if(!Number.isInteger(delta)||!delta||Math.abs(delta)>48)throw Error('停顿每次可增减 1 至 48 帧');
    const jobs=engine.store.data.jobs,source=jobs.find(j=>j.id===active[0][0]);
    if(!source||source.params.text!==row.text||source.params.voiceId!==scene.voices.find(v=>v.speaker===row.speaker)?.voiceId||source.params.speaker!==row.speaker)throw Error('当前剪辑与剧本的台词或音色不符，请核对');
    const key=[source.id,home===frame?0:frame-home,delta,fps.n,fps.d,original.end-home].join('/');
    if(jobs.some(j=>j.rowId===row.id&&j.sessionId===scene.id&&['running','queued'].includes(j.status)))throw Error('本句正在生成，请稍后再存停顿备选');
    const previous=jobs.find(j=>j.pauseEdit?.key===key&&j.rowId===row.id&&j.sessionId===scene.id&&j.status==='complete'&&fs.existsSync(j.file));
    if(previous)pauseTake=previous.id;
    else{
      await checkContext();
      const file=await (await active[0][1].item.GetMediaPoolItem()).GetClipProperty('File Path');
      const takes=jobs.filter(j=>j.rowId===row.id&&j.sessionId===scene.id);
      const job={id:randomUUID(),status:'complete',createdAt:new Date().toISOString(),sessionId:scene.id,sceneTitle:scene.title,rowId:row.id,revision:row.revision,
        lineNumber:scene.rows.indexOf(row)+1,takeNumber:Math.max(takes.length,...takes.map(j=>j.takeNumber||0))+1,params:{...source.params},
        pauseEdit:{key,sourceId:source.id,frameOffset:frame-home,delta,fps}};
      const audio=await engine.output.write(job,scene,temp=>require('./script-pause.cjs').adjustPause(file,temp,(frame-home)*fps.d/fps.n,delta*fps.d/fps.n));
      job.file=audio.file;job.duration=audio.info.duration;job.sourceAudio=audio.info;
      jobs.unshift(job);engine.changed();pauseTake=job.id;
    }
  }
  return {...summary(),capabilities:supported,pauseTake,first,head,frame,timecode:timecodeAt(frame,fps,drop),lineStart:isMove?frame:home,home:placement.home,breathStart:breath?.start??null,pendingBreath:!!placement.breath&&!breath,...await pictureAt(tl,frame,first,last,supported.picture)};
}
module.exports={actions,run,preview};
