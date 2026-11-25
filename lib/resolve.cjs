// 基于用户提供的 EZ Resolve 0.1.0 bridge 改造：仅保留声音链路。
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {captureWriteLog,writeRejection,writeError}=require('./resolve-write-errors.cjs');
const {atomic}=require('./store.cjs');
const wait = ms => new Promise(r => setTimeout(r, ms));
function fpsRatio(value) {
  const fps = Number.parseFloat(value);
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('无法读取时间线帧率');
  for (const [n,d] of [[24000,1001],[30000,1001],[60000,1001]]) if (Math.abs(fps-n/d)<0.005) return {n,d};
  return {n:Math.round(fps*1000),d:1000};
}
function timecodeFrame(value,fps,drop=false){const m=/^(\d+):(\d{2}):(\d{2})[:;](\d{2})$/.exec(value||'');if(!m)throw Error('无法读取播放头时间码');const [h,min,sec,f]=m.slice(1).map(Number),rate=Math.round(fps.n/fps.d);if(min>59||sec>59||f>=rate)throw Error('无效播放头时间码');let frame=((h*60+min)*60+sec)*rate+f;if(drop||value.includes(';')){if(![30,60].includes(rate)||fps.d!==1001)throw Error('不支持该丢帧时间码');const minutes=h*60+min;frame-=Math.round(rate*0.0666666667)*(minutes-Math.floor(minutes/10));}return frame;}
class ResolveBridge {
  constructor(resolve, stateDir, ffmpeg='ffmpeg') { this.resolve=resolve; this.stateDir=stateDir; this.ffmpeg=ffmpeg; this.busy=false; fs.mkdirSync(stateDir,{recursive:true});this.cleanupFile=path.join(stateDir,'export-cleanup.json'); }
  // 只复用完全相同的片段快照；文件指纹防止缓存被覆盖或截断后继续使用。
  exportCacheKey(binding,cacheId=''){return crypto.createHash('sha256').update(JSON.stringify([cacheId,...['projectId','timelineId','id','mediaId','sourceStart','sourceEnd','start','end','trackType','trackIndex','fps','audioSource'].map(k=>binding[k]??null)])).digest('hex');}
  cacheExport(binding,result,cacheId=''){
    if(binding.trackType!=='audio'||binding.audioSource&&binding.audioSource.mode!=='clip')return;
    atomic(path.join(this.stateDir,'export-cache',this.exportCacheKey(binding,cacheId)+'.json'),{result,sha256:crypto.createHash('sha256').update(fs.readFileSync(result.path)).digest('hex')});
  }
  cachedExport(binding,cacheId=''){
    const record=path.join(this.stateDir,'export-cache',this.exportCacheKey(binding,cacheId)+'.json');
    if(!fs.existsSync(record))return null;
    try{const {result,sha256}=JSON.parse(fs.readFileSync(record));const file=fs.realpathSync(result.path),root=fs.realpathSync(path.join(this.stateDir,'exports'))+path.sep;
      if(!file.startsWith(root)||crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==sha256)return null;
      return result;
    }catch{return null;}
  }
  async restorePlayhead(timeline,timecode){
    // Resolve 页面切换和播放头更新可能延迟生效；不要把一次即时读取当作最终失败。
    for(let attempt=0;attempt<3;attempt++){
      const current=await(await(await this.resolve.GetProjectManager()).GetCurrentProject()).GetCurrentTimeline();
      if(!current||await current.GetUniqueId()!==await timeline.GetUniqueId())return;
      await timeline.SetCurrentTimecode(timecode);await wait(200);
      if(await timeline.GetCurrentTimecode()===timecode)return;
    }
    throw Error('声音已保存，但播放头未能恢复；再次分析会复用声音，不重复导出');
  }
  async relocatedBinding(binding){
    const ctx=await this.context();if(await ctx.project.GetUniqueId()!==binding.projectId||await ctx.timeline.GetUniqueId()!==binding.timelineId)throw Error('请回到原项目和时间线');
    for(let i=1;i<=await ctx.timeline.GetTrackCount(binding.trackType);i++)for(const item of await ctx.timeline.GetItemListInTrack(binding.trackType,i)||[]){
      if(await item.GetUniqueId()!==binding.id)continue;
      const now=await this.snapshot(item,ctx);
      // 仅跟随同一个片段的整体移动；换素材、裁剪或变速不能猜测台词的新位置。
      if(['mediaId','sourceStart','sourceEnd'].some(k=>binding[k]===undefined||now[k]!==binding[k])||now.end-now.start!==binding.end-binding.start||JSON.stringify(now.fps)!==JSON.stringify(binding.fps))throw Error('原片段内容或裁剪已改变，无法自动定位；生成文件已保留，可从文件位置取出');
      return {...binding,...now};
    }
    throw Error('原片段已删除或被替换；生成文件已保留，可从文件位置取出');
  }
  async context() {
    const product=await this.resolve.GetProductName(), version=await this.resolve.GetVersion();
    // 官方 GetVersion 依次返回主版本、次版本、补丁、构建号与后缀。
    const [major, minor, patch] = Array.isArray(version) ? version : [];
    const supported = Number.isInteger(major) && (major >= 21 ||
      (major === 20 && (minor > 3 || (minor === 3 && patch >= 2))));
    if (!product?.includes('Studio') || !supported) {
      throw new Error('需要 DaVinci Resolve Studio 20.3.2 或更新版本');
    }
    const manager=await this.resolve.GetProjectManager(), project=await manager.GetCurrentProject();
    const timeline=project && await project.GetCurrentTimeline();
    if(!timeline)throw Object.assign(Error('请打开一个时间线'),{code:'NO_TIMELINE'});
    return {manager,project,timeline,product,version};
  }
  async snapshot(item, ctx) {
    const [trackType,trackIndex]=await item.GetTrackTypeAndIndex();
    const start=await item.GetStart(), end=await item.GetEnd();
    if(!Number.isInteger(start)||!Number.isInteger(end)||end<=start) throw new Error('首版仅支持整数帧范围');
    const media=await item.GetMediaPoolItem();
    return {id:await item.GetUniqueId(),name:await item.GetName(),color:await item.GetClipColor(),projectId:await ctx.project.GetUniqueId(),timelineId:await ctx.timeline.GetUniqueId(),timelineName:await ctx.timeline.GetName(),sourceStart:await item.GetSourceStartFrame(),sourceEnd:await item.GetSourceEndFrame(),mediaId:media?await media.GetUniqueId():null,start,end,trackType,trackIndex,fps:fpsRatio(await ctx.timeline.GetSetting('timelineFrameRate'))};
  }
  async scan({color='',type='audio',tracks=[],includeResults=false,current=false,timelineId}={}) {
    if(!['video','audio'].includes(type)) throw new Error('无效轨道类型');
    const ctx=await this.context(), rows=[];
    if(timelineId&&await ctx.timeline.GetUniqueId()!==timelineId){ctx.timeline=await this.findTimeline(ctx.project,timelineId);if(current)throw Error('播放头读取只支持当前时间线');}
    const head=current?timecodeFrame(await ctx.timeline.GetCurrentTimecode(),fpsRatio(await ctx.timeline.GetSetting('timelineFrameRate')),String(await ctx.timeline.GetSetting('timelineDropFrameTimecode'))==='1'):null;
    for(let i=1;i<=await ctx.timeline.GetTrackCount(type);i++) {
      if(tracks.length&&!tracks.includes(i))continue;
      const name=await ctx.timeline.GetTrackName(type,i);
      if(!includeResults && /^EZ 声音/.test(name))continue;
      for(const item of await ctx.timeline.GetItemListInTrack(type,i)||[]) {
        const row=await this.snapshot(item,ctx);
        if((head===null||row.start<=head&&row.end>head)&&(!color||(color==='__none__'?!row.color:row.color===color)))rows.push({...row,trackName:name});
      }
    }
    return rows;
  }
  async findTimeline(project,id){for(let i=1;i<=await project.GetTimelineCount();i++){const t=await project.GetTimelineByIndex(i);if(await t.GetUniqueId()===id)return t;}throw Error('原时间线已删除，请重新读取');}
  async inTimeline(binding,fn){
    const ctx=await this.context();if(await ctx.project.GetUniqueId()!==binding.projectId)throw Error('项目已切换，请回到原项目');
    const original=ctx.timeline,originalId=await original.GetUniqueId(),originalTimecode=await original.GetCurrentTimecode();
    if(originalId!==binding.timelineId){const target=await this.findTimeline(ctx.project,binding.timelineId);if(!await ctx.project.SetCurrentTimeline(target))throw Error('无法切换到结果所属时间线');}
    try{return await fn();}
    finally{
      // 只恢复由本任务切换的时间线；若用户在中途主动切换，保留用户的选择。
      const current=await ctx.project.GetCurrentTimeline();
      if(originalId!==binding.timelineId&&current&&await current.GetUniqueId()===binding.timelineId){if(!await ctx.project.SetCurrentTimeline(original))throw Error('处理完成，但未能恢复原时间线，请手动切回');await this.restorePlayhead(original,originalTimecode);}
    }
  }
  async target(binding) {
    const ctx=await this.context();
    if(await ctx.project.GetUniqueId()!==binding.projectId||await ctx.timeline.GetUniqueId()!==binding.timelineId)throw new Error('项目或时间线已切换，请回到原时间线');
    for(let i=1;i<=await ctx.timeline.GetTrackCount(binding.trackType);i++) for(const item of await ctx.timeline.GetItemListInTrack(binding.trackType,i)||[]) {
      if(await item.GetUniqueId()===binding.id){const row=await this.snapshot(item,ctx); if(row.start!==binding.start||row.end!==binding.end||row.trackIndex!==binding.trackIndex||JSON.stringify(row.fps)!==JSON.stringify(binding.fps))throw new Error('原片段位置或帧率已改变，请重新添加');for(const key of ['sourceStart','sourceEnd','mediaId'])if(binding[key]!==undefined&&row[key]!==binding[key])throw Error('原素材或裁剪范围已改变，请重新读取'); return {...ctx,item};}
    }
    throw new Error('原片段已删除');
  }
  async exclusive(fn){if(this.busy)throw new Error('达芬奇操作进行中，请等待导出或回填完成后重试');this.busy=true;try{return await fn();}finally{this.busy=false;}}
  async audioOptions(binding){const ctx=await this.target(binding),tracks=[],clips=[];for(let i=1;i<=await ctx.timeline.GetTrackCount('audio');i++)for(const item of await ctx.timeline.GetItemListInTrack('audio',i)||[])if(await item.GetStart()<binding.end&&await item.GetEnd()>binding.start)clips.push(await this.snapshot(item,ctx));for(let i=1;i<=await ctx.timeline.GetTrackCount('audio');i++)tracks.push({index:i,name:await ctx.timeline.GetTrackName('audio',i)});return {tracks,clips,linked:binding.trackType==='video'?(await ctx.item.GetLinkedItems()||[]).length>0:false};}
  async audioSelection(binding,ctx){const source=binding.audioSource||{mode:binding.trackType==='audio'?'clip':'linked'};if(!['clip','item','linked','track','mix'].includes(source.mode))throw Error('无效声音来源');if(source.mode==='mix')return {mode:'mix',items:[]};let selected=[];
    if(source.mode==='item'){for(let i=1;i<=await ctx.timeline.GetTrackCount('audio');i++)for(const x of await ctx.timeline.GetItemListInTrack('audio',i)||[])if(await x.GetUniqueId()===source.itemId&&await x.GetStart()<binding.end&&await x.GetEnd()>binding.start)selected.push(x);}
    if(source.mode==='clip'){if(binding.trackType!=='audio')throw Error('请先选择音频片段');selected=[ctx.item];}
    if(source.mode==='linked'){if(binding.trackType!=='video')throw Error('关联音频需要选择视频片段');for(const x of await ctx.item.GetLinkedItems()||[]){const [type]=await x.GetTrackTypeAndIndex();if(type==='audio'&&await x.GetStart()<binding.end&&await x.GetEnd()>binding.start)selected.push(x);}if(!selected.length)throw Error('视频没有关联音频，请指定音轨或选择时间线混音');}
    if(source.mode==='track'){if(!Number.isInteger(source.trackIndex)||source.trackIndex<1||source.trackIndex>await ctx.timeline.GetTrackCount('audio'))throw Error('指定音轨不存在');selected=(await ctx.timeline.GetItemListInTrack('audio',source.trackIndex)||[]);const overlapping=[];for(const x of selected)if(await x.GetStart()<binding.end&&await x.GetEnd()>binding.start)overlapping.push(x);selected=overlapping;}
    const items=[];for(const item of selected){const snap=await this.snapshot(item,ctx),list=await ctx.timeline.GetItemListInTrack('audio',snap.trackIndex)||[],ordinal=await Promise.all(list.map(x=>x.GetUniqueId()));items.push({...snap,ordinal:ordinal.indexOf(snap.id)});}if(!items.length)throw Error('指定声音来源在该时间范围没有片段');return {mode:source.mode,items};
  }
  async isolateAudio(work,selection){if(selection.mode==='mix')return;const wanted=new Map(selection.items.map(s=>[s.trackIndex+':'+s.ordinal,s])),remove=[],kept=[];
    for(let i=1;i<=await work.GetTrackCount('audio');i++)for(const [ordinal,item]of (await work.GetItemListInTrack('audio',i)||[]).entries()){const source=wanted.get(i+':'+ordinal);if(!source){remove.push(item);continue;}if(await item.GetStart()!==source.start||await item.GetEnd()!==source.end||await item.GetName()!==source.name)throw Error('临时时间线音频映射不一致');if(!await item.GetClipEnabled()&&(!await item.SetClipEnabled(true)||!await item.GetClipEnabled()))throw Error('临时时间线声音状态校验失败');kept.push(await item.GetUniqueId());wanted.delete(i+':'+ordinal);}
    if(wanted.size)throw Error('临时时间线缺少所选声音');if(remove.length&&!await work.DeleteClips(remove,false))throw Error('无法隔离临时时间线声音');for(let i=await work.GetTrackCount('audio');i>=1;i--)if(!selection.items.some(s=>s.trackIndex===i)&&!await work.DeleteTrack('audio',i))throw Error('无法移除临时无关音轨');const actual=[];for(let i=1;i<=await work.GetTrackCount('audio');i++)for(const item of await work.GetItemListInTrack('audio',i)||[])actual.push(await item.GetUniqueId());if(actual.length!==kept.length||actual.some(id=>!kept.includes(id)))throw Error('临时时间线声音隔离校验失败');}
  async muteSource(binding,muted=true,{previous,onSnapshot=()=>{}}={}){return this.exclusive(async()=>{const ctx=await this.target(binding),audio=[];if(binding.audioSource?.mode==='mix')throw Error('混音包含多轨声音，请在达芬奇手动静音');if(binding.audioSelection?.length){for(const source of binding.audioSelection){if(source.start!==binding.start||source.end!==binding.end)throw Error('声音片段覆盖范围更长，请在达芬奇手动静音');let match;for(const x of await ctx.timeline.GetItemListInTrack('audio',source.trackIndex)||[])if(await x.GetUniqueId()===source.id)match=x;if(!match||await match.GetStart()!==source.start||await match.GetEnd()!==source.end)throw Error('声音来源已改变，请在达芬奇手动静音');audio.push(match);}}else{const items=binding.trackType==='audio'?[ctx.item]:await ctx.item.GetLinkedItems()||[];for(const x of items){const [type]=await x.GetTrackTypeAndIndex();if(type==='audio'&&await x.GetStart()===binding.start&&await x.GetEnd()===binding.end)audio.push(x);}}if(!audio.length)throw Error('未找到对应原音频片段，请在时间线手动静音');const current=[];
    for(const item of audio){const enabled=await item.GetClipEnabled();if(typeof enabled!=='boolean')throw Error('无法读取原声状态，未修改时间线');current.push({id:await item.GetUniqueId(),enabled,start:await item.GetStart(),end:await item.GetEnd()});}
    if(previous&&(!Array.isArray(previous)||previous.length!==current.length||current.some(c=>!previous.some(p=>p.id===c.id&&p.start===c.start&&p.end===c.end&&typeof p.enabled==='boolean'))))throw Error('原声恢复记录与片段不一致，未修改时间线');
    if(!muted&&!previous)throw Error('没有本工具的静音记录，不自动打开原声');
    const snapshot=previous||current;
    // 先让工作台落盘保存原启用状态，再修改时间线；中途失败也可以逐项恢复。
    if(muted)await onSnapshot(snapshot);
    for(const item of audio){const id=await item.GetUniqueId(),enabled=muted?false:snapshot.find(p=>p.id===id).enabled;if(!await item.SetClipEnabled(enabled))throw Error('原音频状态修改失败，恢复记录已保留');}
    if(!await (await this.resolve.GetProjectManager()).SaveProject())throw Error('原声状态已修改，但工程保存失败；恢复记录已保留');return {muted,count:audio.length};});}
  async cleanupExport(){
    let pending=this.exportCleanup;if(!pending&&fs.existsSync(this.cleanupFile)){try{pending=JSON.parse(fs.readFileSync(this.cleanupFile,'utf8'));if(!['projectId','originalId','workId','backup'].every(k=>typeof pending[k]==='string'&&pending[k]))throw Error();this.exportCleanup=pending;}catch{throw Error('临时导出清理记录无法读取，请导出诊断后处理；已停止新建时间线');}}
    if(!pending)return;const manager=await this.resolve.GetProjectManager(),p=await manager.GetCurrentProject();if(!p||await p.GetUniqueId()!==pending.projectId)throw Error('请回到原项目完成临时时间线清理；已停止新建时间线');if(await p.IsRenderingInProgress())throw Error('临时导出尚在渲染，请先结束本工具导出；已停止新建时间线');
    const checkpoint=()=>fs.writeFileSync(this.cleanupFile,JSON.stringify(pending));
    let original,work;for(let n=1;n<=await p.GetTimelineCount();n++){const t=await p.GetTimelineByIndex(n),id=await t.GetUniqueId();if(id===pending.originalId)original=t;if(id===pending.workId)work=t;}
    if(work){const current=await p.GetCurrentTimeline();if(current&&await current.GetUniqueId()===pending.workId){pending.restoreView=true;checkpoint();if(!original||!await p.SetCurrentTimeline(original)||await(await p.GetCurrentTimeline()).GetUniqueId()!==pending.originalId)throw Error('无法恢复原时间线，已停止新建时间线，请返回原时间线后重试');}if(!await(await p.GetMediaPool()).DeleteTimelines([work]))throw Error('无法清理临时时间线，已停止新建时间线，请重试或检查时间线占用');}
    pending.workDeleted=true;checkpoint();
    if(pending.job){const jobs=await p.GetRenderJobList();if((jobs||[]).some(j=>j.JobId===pending.job)&&!await p.DeleteRenderJob(pending.job))throw Error('无法清理本工具导出任务，请检查渲染队列');pending.job=undefined;checkpoint();}
    if(!pending.presetRestored){if(!await p.LoadRenderPreset(pending.backup))throw Error('无法恢复原导出设置，请检查保留的 EZ_RENDER 预设');pending.presetRestored=true;checkpoint();}
    const presets=await p.GetRenderPresetList();if((presets||[]).some(x=>typeof x==='string'?x===pending.backup:x.name===pending.backup||x.Name===pending.backup||x.presetName===pending.backup)&&!await p.DeleteRenderPreset(pending.backup))throw Error('无法清理本工具导出预设，请检查保留的 EZ_RENDER 预设');
    // 渲染会改变播放头；先恢复页面再恢复时间码。仅恢复本工具仍占用的视图，
    // 若用户中途切去其他时间线，则不把用户拉回来。失败记录保留，可重试清理。
    const current=await p.GetCurrentTimeline();
    if(pending.restoreView&&current&&await current.GetUniqueId()===pending.originalId){
      if(!await this.resolve.OpenPage(pending.originalPage||'edit'))throw Error('导出已结束，但无法恢复原页面，请重试清理');
      if(pending.originalTimecode)await this.restorePlayhead(current,pending.originalTimecode);
    }
    fs.unlinkSync(this.cleanupFile);this.exportCleanup=undefined;
  }
  // 在副本里隔离和导出声音；finally 恢复原时间线及导出设置。
  async export(binding,{onProgress=()=>{},cacheId=''}={}) {if(this.exportCleanup||fs.existsSync(this.cleanupFile))await this.exclusive(()=>this.cleanupExport());return this.exclusive(async()=>{
    await this.cleanupExport();
    const ctx=await this.target(binding), p=ctx.project;
    const cached=this.cachedExport(binding,cacheId);if(cached)return {...cached,reused:true};
    const selection=await this.audioSelection(binding,ctx);
    if(await p.IsRenderingInProgress())throw new Error('达芬奇正在渲染，请稍后再试');
    const originalTimecode=await ctx.timeline.GetCurrentTimecode(),originalPage=await this.resolve.GetCurrentPage();
    const backup='EZ_RENDER_'+crypto.randomUUID();if(!await p.SaveAsNewRenderPreset(backup))throw new Error('无法保护当前导出设置');
    const work=await ctx.timeline.DuplicateTimeline('EZ_TEMP_'+crypto.randomUUID()); if(!work){await p.DeleteRenderPreset(backup);throw new Error('无法建立工作时间线');}
    this.exportCleanup={projectId:await p.GetUniqueId(),originalId:await ctx.timeline.GetUniqueId(),workId:await work.GetUniqueId(),backup,originalTimecode,originalPage};fs.writeFileSync(this.cleanupFile,JSON.stringify(this.exportCleanup));
    const directory=path.join(this.stateDir,'exports',crypto.randomUUID());
    let job,rendering=false;
    try {
      fs.mkdirSync(directory,{recursive:true});
      if(!await p.SetCurrentTimeline(work))throw new Error('无法切换工作时间线');
      if(selection)await this.isolateAudio(work,selection);
      // Resolve 21 的 AudioFormat / AudioCodec 支持直接导出 WAV，无需渲染黑色视频。
      const format='wav';
      if(!await p.SetCurrentRenderMode(1))throw Error('无法切换单片导出模式');
      if(!await p.SetRenderSettings({SelectAllFrames:false,MarkIn:binding.start,MarkOut:binding.end-1,TargetDir:directory,CustomName:'source',ExportVideo:false,ExportAudio:true,AudioFormat:'wav',AudioCodec:'lpcm',AudioBitDepth:16,AudioSampleRate:48000}))throw new Error('无法设置声音导出范围');
      job=await p.AddRenderJob();this.exportCleanup.job=job;fs.writeFileSync(this.cleanupFile,JSON.stringify(this.exportCleanup));if(!job||!await p.StartRendering([job],false))throw new Error('无法启动导出');rendering=true;
      const deadline=Date.now()+30*60*1000;let idleSince=null;
      while(Date.now()<deadline){
        const state=await p.GetRenderJobStatus(job),active=await p.IsRenderingInProgress();
        onProgress({stage:'exporting',percent:Number.isFinite(state.CompletionPercentage)?state.CompletionPercentage:undefined});
        if(/^(Complete|Completed|完成)$/i.test(state.JobStatus)||(state.CompletionPercentage===100&&!active)){rendering=false;break;}
        if(/Failed|Cancelled|失败|取消/i.test(state.JobStatus))throw new Error('片段导出失败：'+state.JobStatus);
        // 真实长音频测试中，渲染状态与完成标记会短暂不同步。只等待状态刷新，绝不重复提交渲染。
        if(active)idleSince=null;else if(idleSince===null)idleSince=Date.now();else if(Date.now()-idleSince>3000)throw new Error('渲染已停止，未成功完成（'+state.JobStatus+'）');
        await wait(500);
      }
      if(rendering)throw new Error('导出超时；请在达芬奇检查渲染状态');
      const files=fs.readdirSync(directory).filter(f=>f.endsWith('.'+format));if(files.length!==1)throw new Error('导出文件缺失');
      let file=path.join(directory,files[0]);
      {const target=path.join(directory,'source-normalized.wav');await require('node:util').promisify(require('node:child_process').execFile)(this.ffmpeg,['-hide_banner','-loglevel','error','-y','-i',file,'-vn','-ar','48000','-c:a','pcm_s16le',target],{windowsHide:true,timeout:300000});file=target;}
      const result={path:file,binding:{...binding,audioSource:binding.audioSource||{mode:selection.mode},audioSelection:selection.items}};
      // 必须在清理视图之前落盘。即使 finally 抛错，下一次仍能准确找回这份声音。
      this.cacheExport(binding,result,cacheId);return result;
    } finally {
      await this.cleanupExport();
    }
  });}
  async finishFill(item,ctx,marker,color='Orange'){const marks=await item.GetMarkers()||{};if(!Object.values(marks).some(m=>m.customData===marker)&&!await item.AddMarker(0,'Blue','EZ result','',1,marker))throw Error('结果已导入，但任务标记失败，请重试回填');if(await item.GetClipColor()!==color&&!await item.SetClipColor(color))throw Error('结果已导入，但片段颜色设置失败，请重试回填');if(!await ctx.manager.SaveProject())throw Error('结果已导入，但项目保存失败，请检查项目后重试回填');}
  async fill(binding,file,options){return this.exclusive(()=>this.insertAudio(binding,file,options));}
  // 普通回填和原位返修共用写入与去重。调用方已持有同一宿主写锁。
  async insertAudio(binding,file,{jobId,batchId,kind='voice',frames,retainDuration=false,startOffsetFrames=0,visibleFrames,roleColor,trackName,standby=false}={}) {
    if(!/^[a-zA-Z0-9_-]{1,100}$/.test(jobId||'')||!['voice','script'].includes(kind))throw new Error('无效回填任务');
    // 剧本没有原片段。每次写入前重新核对工程、目标时间线和帧率，避免用户切换后误写。
    const script=kind==='script';
    const target=async()=>{
      if(!script)return this.target(binding);
      const ctx=await this.context();
      if(await ctx.project.GetUniqueId()!==binding.projectId||await ctx.timeline.GetUniqueId()!==binding.timelineId||
          JSON.stringify(fpsRatio(await ctx.timeline.GetSetting('timelineFrameRate')))!==JSON.stringify(binding.fps))throw Error('时间线或帧率已改变，请回到本次回填的时间线。');
      return ctx;
    };
    const ctx=await target(),type='audio';
    if(!Number.isInteger(startOffsetFrames)||startOffsetFrames<0||startOffsetFrames>=binding.end-binding.start)throw Error('无效句子起点');
    const needed=retainDuration?frames:binding.end-binding.start,outputStart=binding.start+startOffsetFrames,outputEnd=outputStart+needed;
    if(!Number.isInteger(frames)||frames<=0||frames<needed)throw Error('结果时长不足，需要处理后再回填');
    const record=path.join(this.stateDir,'fill-'+(script?crypto.createHash('sha256').update(binding.timelineId).digest('hex').slice(0,24)+'-':'')+jobId+'.json');
    let prior,invalidRecord=false;if(fs.existsSync(record)){try{prior=JSON.parse(fs.readFileSync(record));if(typeof prior.nodeId!=='string')throw Error();}catch{invalidRecord=true;}}
    const marker='EZ_JOB:'+jobId;
    for(let i=1;i<=await ctx.timeline.GetTrackCount(type);i++){
      if(script&&await ctx.timeline.GetTrackName(type,i)!==trackName)continue;
      for(const item of await ctx.timeline.GetItemListInTrack(type,i)||[]){const marks=await item.GetMarkers()||{},nodeId=await item.GetUniqueId();let match=prior?.nodeId===nodeId||Object.values(marks).some(m=>m.customData===marker);
      if(script&&!match&&await item.GetStart()===outputStart){
        // 若达芬奇已插入但本机尚未来得及写标记，用该版本专属 WAV 找回同一个片段。
        const media=await item.GetMediaPoolItem();match=!!media&&await media.GetClipProperty('File Path')===file;
      }
      if(match){
      if(await item.GetStart()!==outputStart||await item.GetEnd()!==outputEnd)throw Error('此版本已回填，但位置或时长与本次不同。请核对时间线，或点击「重配所选」生成新版本。');
      const r={nodeId,trackIndex:i,jobId,projectId:binding.projectId,timelineId:binding.timelineId};fs.writeFileSync(record,JSON.stringify(r));await this.finishFill(item,ctx,marker,roleColor);return {...r,duplicate:true};}}}
    if(prior||invalidRecord)throw Error('已有回填记录，但片段不在当前时间线，请核对移动或删除的结果；已阻止重复插入');
    const writeLog=captureWriteLog(this.resolveLogPaths);
    const pool=await ctx.project.GetMediaPool(), imported=await pool.ImportMedia([file]);if(!imported?.length)throw writeError(writeLog,'结果无法导入媒体池，请检查文件是否可读取以及媒体编码');
    // WAV 已由 Media.fit 补齐到目标帧。完整导入避免素材默认 24fps 的截取量化，
    // 尤其防止 25fps 时间线在 88 帧等长度上少一帧。
    await target();
    const name=script?trackName:'EZ 声音 '+String(batchId||jobId).slice(0,12);
    let index=0;
    for(let i=1;i<=await ctx.timeline.GetTrackCount(type);i++){
      if(await ctx.timeline.GetTrackName(type,i)!==name)continue;
      if(await ctx.timeline.GetIsTrackLocked(type,i)){if(script)throw Error(name+' 已锁定，请解锁后重试');continue;}
      const items=await ctx.timeline.GetItemListInTrack(type,i)||[];let overlap=false;
      for(const item of items)if(await item.GetStart()<outputEnd&&await item.GetEnd()>outputStart){overlap=true;break;}
      if(!overlap){index=i;break;}
      if(script)throw Error(name+' 的目标位置已有片段，已停止回填');
    }
    if(!index){
      const before=Number(await ctx.timeline.GetTrackCount(type)),created=await ctx.timeline.AddTrack('audio','stereo');
      if(!created)throw writeError(writeLog,'无法创建结果轨道，请检查时间线编辑权限');
      for(let attempt=0;attempt<20;attempt++){
        const count=Number(await ctx.timeline.GetTrackCount(type));
        if(count===before+1){index=count;break;}
        if(count!==before)throw Error('轨道数量发生变化，请稍后重试导入');
        const rejection=writeRejection(writeLog);if(rejection)throw Error(rejection);
        await wait(100);
      }
      if(!index)throw writeError(writeLog,'创建结果轨道未生效，请检查时间线编辑权限后重试导入；现有结果已保留');
      await target();
      if(!await ctx.timeline.SetTrackName(type,index,name))throw writeError(writeLog,'无法命名结果轨道');
    }
    await target();
    const headBefore=await ctx.timeline.GetCurrentTimecode();
    const added=await pool.AppendToTimeline([{mediaPoolItem:imported[0],trackIndex:index,recordFrame:outputStart,mediaType:2}]);
    if(!added?.length||!added[0])throw writeError(writeLog,'结果无法放入该轨道，请检查时间线编辑权限、媒体类型与解码');
    const item=added[0];
    // 备选音先关掉。只有调用方明确切换这一句时才启用，避免新旧声音同时播放。
    if(standby && (!await item.SetClipEnabled(false)||await item.GetClipEnabled()!==false)){
      if(!await ctx.timeline.DeleteClips(added,false))throw Error('新备选无法静音，请检查刚插入的一条返修片段');
      throw Error('无法准备静音备选，已撤回新片段');
    }
    const actualStart=await item.GetStart(),actualEnd=await item.GetEnd();
    if(actualStart!==outputStart||actualEnd!==outputEnd){if(!await ctx.timeline.DeleteClips(added,false))throw Error('回填位置异常且无法撤回，请检查结果轨道');throw Error(`素材帧率与时间线不匹配，已撤回结果（预期 ${outputStart}–${outputEnd}，实际 ${actualStart}–${actualEnd}）`);}
    const r={nodeId:await item.GetUniqueId(),trackIndex:index,jobId,projectId:binding.projectId,timelineId:binding.timelineId,...(retainDuration?{fullFrames:frames,visibleFrames:needed}:{})};fs.writeFileSync(record,JSON.stringify(r));await this.finishFill(item,ctx,marker,roleColor);
    // AppendToTimeline 会把播放头移到新片段尾部。仅撤销这次自动移动；用户中途手动跳转则保留。
    try{
      const current=await ctx.project.GetCurrentTimeline(),headAfter=await ctx.timeline.GetCurrentTimecode();
      if(current&&await current.GetUniqueId()===binding.timelineId&&headAfter!==headBefore&&timecodeFrame(headAfter,binding.fps,String(await ctx.timeline.GetSetting('timelineDropFrameTimecode'))==='1')===outputEnd){
        if(!await ctx.timeline.SetCurrentTimecode(headBefore))r.warning='回填成功，播放头未能恢复原位置';
      }
    }catch{r.warning='回填成功，请检查播放头位置';}
    return r;
  }
}
module.exports={ResolveBridge,fpsRatio,timecodeFrame};
