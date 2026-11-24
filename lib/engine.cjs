const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {EventEmitter}=require('node:events');
const {manageLibrary}=require('./library-management.cjs');
const {Store,atomic,read}=require('./store.cjs');
const {OutputStorage}=require('./output-storage.cjs');
const {VoiceReference}=require('./voice-reference.cjs');
const {Performances}=require('./performance.cjs');
const {Providers,CATALOG}=require('./providers.cjs');
const {MAX_SECONDS,validateEvent,assertConversion,assertExclusive}=require('./performance-task.cjs');
const id=()=>crypto.randomUUID();
const SCRIPT_CONCURRENCY=3;
const clone=x=>JSON.parse(JSON.stringify(x));
class Engine extends EventEmitter {
  constructor({dir,vault,media,bridge,providers,defaultOutputDirectory}){
    super();this.dir=dir;this.vault=vault;this.media=media;this.bridge=bridge;this.store=new Store(dir);
    this.settingsFile=path.join(dir,'preferences.json');this.settings=read(this.settingsFile,{translationModel:'doubao-seed-2-1-turbo-260628',minimaxRegion:'global'});
    this.output=new OutputStorage(defaultOutputDirectory||path.join(dir,'outputs'),()=>this.settings);
    this.scripts=new (require('./script-board.cjs').ScriptBoard)(this);
    this.performances=new Performances(dir,media);this.recordingWrites=new Set();
    this.referenceChoices=new Map();if(bridge)this.references=new VoiceReference(bridge,path.join(dir,'timeline-references'),media.ffmpeg,media.ffprobe);
    this.providers=providers||new Providers(vault,{settings:()=>this.settings});this.pending=[];this.running=false;this.operation=null;this.audioFiles=new Map();
    this.activeJobs=new Map();this.wakeDrain=null;
  }
  notify(){this.emit('change',this.state());}
  assertWritable(){if(this.storageError)throw Error(this.storageError.message);}
  storageFailed(error,message='本地保存失败，已暂停处理。请腾出磁盘空间后重试保存；关闭前可导出恢复副本。'){
    this.storageError={message,detail:this.vault.redact(error.message)};
    this.controller?.abort();
    for(const controller of this.activeJobs.values())controller.abort();
    for(const j of this.pending){j.status='interrupted';j.error='保存失败，尚未提交；恢复保存后可继续。';}this.pending=[];
    this.notify();const failure=Error(message);failure.code='STORAGE_BLOCKED';return failure;
  }
  changed(){
    try{this.store.save();}catch(error){
      throw this.storageFailed(error);
    }
    this.notify();
  }
  saveQuietly(){try{this.changed();return true;}catch{return false;}}
  beginOperation(){try{this.changed();}catch(error){this.operation=null;this.controller=null;throw error;}}
  retryStorage(){
    if(this.running||this.operation)throw Error('正在结束当前任务，请稍后重试保存');
    this.changed();this.storageError=null;this.notify();return {saved:true};
  }
  finishBackground(error){
    // 后台任务没有等待它的界面调用，必须收住异常，不能让 Promise 拒绝逃出进程。
    if(error&&!this.storageError)this.backgroundError=this.vault.redact(error.message);
    this.operation=null;this.controller=null;this.saveQuietly();this.notify();
  }
  state(){return {version:require('../package.json').version,outputDirectory:this.output.directory(),catalog:CATALOG,credentials:this.vault.status(),settings:this.settings,roles:this.store.data.roles,sessions:this.store.data.sessions,jobs:this.store.data.jobs.filter(job=>job.params?.kind!=='script'),operation:this.operation,storageError:this.storageError,backgroundError:this.backgroundError,connected:!!this.bridge};}
  manageLibrary(payload){return manageLibrary(this,payload);}
  async context(){
    if(!this.bridge)throw Error('请从达芬奇「工作区 → 脚本 → EZ Voice」打开');
    const {project,timeline}=await this.bridge.context(),tracks=[];
    for(let i=1;i<=await timeline.GetTrackCount('audio');i++)tracks.push({index:i,name:await timeline.GetTrackName('audio',i),count:(await timeline.GetItemListInTrack('audio',i)||[]).length});
    return {project:await project.GetName(),projectId:await project.GetUniqueId(),timeline:await timeline.GetName(),timelineId:await timeline.GetUniqueId(),timecode:await timeline.GetCurrentTimecode(),tracks};
  }
  async timelines(){const {project,timeline}=await this.bridge.context(),list=[];for(let i=1;i<=await project.GetTimelineCount();i++){const t=await project.GetTimelineByIndex(i);list.push({id:await t.GetUniqueId(),name:await t.GetName(),audioTracks:await t.GetTrackCount('audio'),current:await t.GetUniqueId()===await timeline.GetUniqueId()});}return list;}
  async configure({keys={},translationModel,minimaxRegion,runninghubSite,outputDirectory}){
    this.assertWritable();
    const next={...this.settings};
    if(translationModel!==undefined){if(typeof translationModel!=='string'||!translationModel.trim()||translationModel.length>150)throw Error('模型名称不能为空');next.translationModel=translationModel.trim();}
    if(minimaxRegion!==undefined){if(!['cn','global'].includes(minimaxRegion))throw Error('无效地区');next.minimaxRegion=minimaxRegion;}
    if(runninghubSite!==undefined){if(!['cn','international'].includes(runninghubSite))throw Error('无效 RunningHub 站点');next.runninghubSite=runninghubSite;}
    if(outputDirectory!==undefined)next.outputDirectory=outputDirectory?this.output.check(outputDirectory):'';
    this.vault.set(keys);
    try{atomic(this.settingsFile,next);}catch{throw Error('偏好设置未写入，请检查磁盘后重试。密钥独立保存，请保留当前草稿。');}
    this.settings=next;this.notify();return this.state();
  }
  async scan({mode='playhead',trackIndex,timelineIds=[],color='',appendSessionId}){
    this.assertWritable();
    if(!['playhead','track'].includes(mode))throw Error('无效读取范围');
    await this.context();if(this.operation)throw Error('请等待当前取音完成');
    if(trackIndex!==undefined&&(!Number.isInteger(trackIndex)||trackIndex<1))throw Error('请选择有效音轨');
    if(!Array.isArray(timelineIds)||timelineIds.length>100)throw Error('一次最多选择 100 条时间线');
    if(mode==='playhead'&&timelineIds.length>1)throw Error('多时间线读取请使用角色整轨模式');
    const bindings=[];
    for(const timelineId of [...new Set(timelineIds.length?timelineIds:[undefined])])bindings.push(...await this.bridge.scan({type:'audio',tracks:trackIndex?[trackIndex]:[],current:mode==='playhead',timelineId,color}));
    if(!bindings.length)throw Error(mode==='track'?'该轨道没有可读取的片段':'播放头处没有声音片段，请移动播放头或选择整轨读取');
    if(bindings.length>500)throw Error('一次最多读取 500 个片段，请拆分轨道');
    bindings.sort((a,b)=>a.timelineId.localeCompare(b.timelineId)||a.start-b.start||a.trackIndex-b.trackIndex);
    const ctx=await this.context();
    if(appendSessionId){
      const existing=this.session(appendSessionId);
      if(existing.context.projectId!==ctx.projectId)throw Error('工程已切换，请新建一组片段');
      const same=(a,b)=>a.id===b.id&&a.timelineId===b.timelineId;
      for(const b of bindings){const prior=existing.clips.find(c=>same(c.binding,b));if(prior&&['start','end','sourceStart','sourceEnd','mediaId','trackIndex','trackType'].some(k=>prior.binding[k]!==b[k]))throw Error('已添加片段的位置或范围发生变化，请新建一组片段重新读取');}
      const added=bindings.filter(b=>!existing.clips.some(c=>same(c.binding,b)));
      if(existing.clips.length+added.length>500)throw Error('一组最多 500 个片段');
      existing.clips.push(...added.map(binding=>({id:id(),binding,status:'pending',selected:true})));
      existing.filter.timelineIds=[...new Set(existing.clips.map(c=>c.binding.timelineId))];this.changed();return existing;
    }
    const session={id:id(),name:timelineIds.length>1?`${timelineIds.length} 条时间线 · 批量配音`:mode==='track'?(ctx.tracks.find(t=>t.index===trackIndex)?.name||'角色音轨'):'播放头声音',createdAt:new Date().toISOString(),context:ctx,filter:{timelineIds,color,trackIndex},clips:bindings.map(binding=>({id:id(),binding,status:'pending',selected:true})),rows:[]};
    this.store.data.sessions.unshift(session);this.changed();return session;
  }
  session(sessionId){const s=this.store.data.sessions.find(x=>x.id===sessionId);if(!s)throw Error('配音批次不存在');if(s.deletedAt)throw Error('配音批次在回收站，请先恢复');return s;}
  row(sessionId,rowId){const s=this.session(sessionId),r=s.rows.find(x=>x.id===rowId);if(!r)throw Error('句子不存在');return r;}
  async preparePerformance({sessionId,clipIds,eventType='whole'}){
    this.assertWritable();
    if(this.operation)throw Error('请等待当前读取或回填完成');validateEvent(eventType);
    const s=this.session(sessionId),ids=clipIds??s.clips.filter(c=>c.selected!==false).map(c=>c.id);
    if(!Array.isArray(ids)||!ids.length||ids.length>500)throw Error('请选择 1–500 个声音片段');
    const clips=[...new Set(ids)].map(cid=>{const c=s.clips.find(c=>c.id===cid);if(!c)throw Error('片段不存在');const seconds=(c.binding.end-c.binding.start)*c.binding.fps.d/c.binding.fps.n;if(!Number.isFinite(seconds)||seconds<=0||seconds>MAX_SECONDS)throw Error('整段表演每段最多 2 分钟，请先在时间线上分段');return c;});
    const controller=new AbortController(),prepared=[];this.controller=controller;this.operation={kind:'performance',sessionId,done:0,total:clips.length};this.beginOperation();
    // 不调用识别；沿用完整导出的原声和精确绑定。失败可逐片重试，不重新建同一任务。
    this.background=(async()=>{
      for(const c of clips){
        if(controller.signal.aborted)break;
        try{
          delete c.performanceError;
          if(!c.sourceFile||!fs.existsSync(c.sourceFile)){if(!this.bridge)throw Error('请从达芬奇脚本菜单打开');const out=await this.bridge.inTimeline(c.binding,()=>this.bridge.export(c.binding,{cacheId:c.id}));c.sourceFile=out.path;c.binding=out.binding;}
          const info=await this.media.probe(c.sourceFile);if(info.duration>MAX_SECONDS+.1)throw Error('整段表演每段最多 2 分钟');
          if(controller.signal.aborted)throw Error('已停止读取，原声保留');
          let row=s.rows.find(r=>r.clipId===c.id&&r.kind==='performance');
          if(!row){row={id:id(),clipId:c.id,kind:'performance',eventType,binding:clone(c.binding),offset:0,frames:c.binding.end-c.binding.start,text:'',originalText:'',sourceFile:c.sourceFile,revision:0,selected:false,overrides:this.clipVoiceOptions(c,'performance')};s.rows.push(row);}
          else {row.eventType=eventType;if(row.sourceFile!==c.sourceFile){row.sourceFile=c.sourceFile;row.revision++;}}
          prepared.push(row.id);
        }catch(e){c.performanceError=this.vault.redact(e.message);}
        this.operation.done++;this.changed();
      }
      if(prepared.length){for(const row of s.rows)row.selected=prepared.includes(row.id);s.rows.sort((a,b)=>a.binding.timelineId.localeCompare(b.binding.timelineId)||(a.binding.start+a.offset)-(b.binding.start+b.offset));}
    })().then(()=>this.finishBackground(),error=>this.finishBackground(error));
    return {started:true};
  }
  async analyze({sessionId,clipIds}){
    this.assertWritable();
    if(this.operation)throw Error('当前正在读取声音，请稍候');
    this.providers.key('asr');const s=this.session(sessionId),clips=clipIds?s.clips.filter(c=>clipIds.includes(c.id)):s.clips.filter(c=>c.selected!==false);if(!clips.length)throw Error('请选择待分析的片段');const controller=new AbortController();this.operation={kind:'analyze',sessionId,done:0,total:clips.length};this.controller=controller;this.beginOperation();
    // 导出与 Resolve 操作按顺序进行，避免多个副本同时切换当前时间线。
    this.background=(async()=>{
      for(const c of clips){
        if(controller.signal.aborted)break;
        if(c.status==='ready'){this.operation.done++;continue;}
        try{
          c.status='reading';delete c.error;this.changed();
          if(!c.sourceFile||!fs.existsSync(c.sourceFile)){const out=await this.bridge.inTimeline(c.binding,()=>this.bridge.export(c.binding,{cacheId:c.id}));c.sourceFile=out.path;c.binding=out.binding;this.changed();}
          if(controller.signal.aborted)throw Error('已取消');
          const mp3=path.join(path.dirname(c.sourceFile),'asr.wav'),bytes=await this.media.asr(c.sourceFile,mp3);
          const result=await this.providers.recognize(bytes,{signal:controller.signal,requestId:c.asrId,onSubmitted:rid=>{c.asrId=rid;this.changed();}});
          const fps=c.binding.fps.n/c.binding.fps.d,totalFrames=c.binding.end-c.binding.start;
          const rows=[];
          for(const u of result){
            const offset=Math.max(0,Math.round(u.start*fps)),end=Math.min(totalFrames,Math.round(u.end*fps));
            if(offset>=totalFrames||end<=offset)continue;
            const rowId=id(),sourceFile=path.join(path.dirname(c.sourceFile),rowId+'.wav');
            await this.media.slice(c.sourceFile,sourceFile,offset/fps,(end-offset)/fps);
            rows.push({id:rowId,clipId:c.id,binding:c.binding,offset,frames:end-offset,text:u.text,originalText:u.text,sourceFile,revision:0,selected:true,overrides:this.clipVoiceOptions(c)});
          }
          // 同一个片段的识别结果一次性替换，失败时不会留下半组句子。
          // 识别不到台词不代表无声：完整原声中仍可能有呼吸、咳嗽或用力声。
          s.rows=s.rows.filter(r=>r.clipId!==c.id||r.kind==='performance').concat(rows).sort((a,b)=>a.binding.timelineId.localeCompare(b.binding.timelineId)||(a.binding.start+a.offset)-(b.binding.start+b.offset));c.status='ready';c.noTranscript=!rows.length;delete c.silence;
        }catch(e){c.status=controller.signal.aborted?'cancelled':'failed';c.error=this.vault.redact(e.message);}
        this.operation.done++;this.changed();
      }
    })().then(()=>this.finishBackground(),error=>this.finishBackground(error));
    return {started:true};
  }
  updateRow({sessionId,rowId,text,selected,overrides,eventType}){
    this.assertWritable();
    const r=this.row(sessionId,rowId);
    if(r.kind==='performance'&&text?.trim())throw Error('整段换声不修改文字，请使用分句配音改台词');
    if(eventType!==undefined){if(r.kind!=='performance')throw Error('只有整段表演可以设置声音类型');validateEvent(eventType);r.eventType=eventType;}
    if(text!==undefined){if(typeof text!=='string'||text.length>5000)throw Error('台词不能超过 5000 字');if(text!==r.text){r.text=text;r.revision++;}}
    if(selected!==undefined)r.selected=!!selected;
    if(overrides!==undefined){r.overrides=this.options(overrides,true);r.revision++;}
    this.changed();return r;
  }
  selectRows({sessionId,rowIds,selected,replace=false}){
    this.assertWritable();
    if(!Array.isArray(rowIds)||rowIds.length>5000)throw Error('选择数量超出范围');
    const rows=[...new Set(rowIds)].map(rid=>this.row(sessionId,rid));
    // 全选只持久化、刷新一次，避免数百句逐条 IPC 造成界面卡顿。
    if(replace)for(const row of this.session(sessionId).rows)row.selected=false;
    for(const row of rows)row.selected=!!selected;this.changed();return {count:rows.length};
  }
  options(p,partial=false){
    const out={};if(!partial||p.provider!==undefined){if(!CATALOG[p.provider])throw Error('请选择配音平台');out.provider=p.provider;}
    for(const k of ['voiceId','model','instruction','emotion','resource','referenceRoleId'])if(p[k]!==undefined){if(typeof p[k]!=='string'||p[k].length>500)throw Error('配音参数格式错误');out[k]=p[k].trim();}
    if(p.voiceMode!==undefined){if(!['preset','original','reference'].includes(p.voiceMode))throw Error('无效音色方式');out.voiceMode=p.voiceMode;}
    if(p.speed!==undefined){if(!Number.isFinite(Number(p.speed))||p.speed<0.5||p.speed>2)throw Error('语速不正确');out.speed=Number(p.speed);}
    if(p.preserveEmotion!==undefined)out.preserveEmotion=!!p.preserveEmotion;
    if(p.toneFidelity!==undefined)out.toneFidelity=!!p.toneFidelity;return out;
  }
  async savePerformance({sessionId,rowId,revision,bytes,mime}){
    this.assertWritable();
    const row=this.row(sessionId,rowId),key=sessionId+':'+rowId;
    if(row.revision!==revision)throw Error('录音期间台词或设置已改变，请重新打开录音窗口');
    if(this.recordingWrites.has(key))throw Error('正在保存这句录音，请勿重复点击');
    this.recordingWrites.add(key);let record;
    try{
      record=await this.performances.save({bytes,mime,text:row.text});
      if(this.row(sessionId,rowId)!==row||row.revision!==revision)throw Error('录音期间句子已改变，没有覆盖原表演');
      // 表演单独绑定到句子，不进入角色音色库；整轨套用角色不会串用某一句的表演。
      const prior=row.performance,revisionBefore=row.revision;row.performance=record;row.revision++;
      try{this.changed();}catch(e){row.performance=prior;row.revision=revisionBefore;throw e;}return record;
    }catch(e){if(record&&row.performance!==record)this.performances.discardNew(record);throw e;}
    finally{this.recordingWrites.delete(key);}
  }
  setPerformance({sessionId,rowId,performanceId,enabled}){
    this.assertWritable();
    const row=this.row(sessionId,rowId);
    if(!row.performance||row.performance.id!==performanceId)throw Error('表演录音已更新，请刷新后重试');
    if(typeof enabled!=='boolean')throw Error('表演开关格式错误');
    if(row.performance.enabled!==enabled){const old=row.performance.enabled,revision=row.revision;row.performance.enabled=enabled;row.revision++;try{this.changed();}catch(e){row.performance.enabled=old;row.revision=revision;throw e;}}return row;
  }
  saveRole(p){
    this.assertWritable();
    const name=String(p.name||'').trim();if(!name||name.length>60)throw Error('角色名称须为 1–60 字');
    const options=this.options(p.options),old=this.store.data.roles.find(r=>r.id===p.id);
    if(old?.deletedAt)throw Error('音色在回收站，请先恢复再保存');
    const ref=p.referenceId?this.store.data.roles.find(r=>r.id===p.referenceId)?.reference:old?.reference;
    const role={id:old?.id||id(),name,options,reference:ref,updatedAt:new Date().toISOString()};
    if(old)Object.assign(old,role);else this.store.data.roles.push(role);this.changed();return old||role;
  }
  async importReference(file){
    this.assertWritable();
    const rid=id(),reference=await this.media.import(file,path.join(this.dir,'references',rid));
    const role={id:rid,name:path.parse(reference.name).name,options:{provider:'runninghub',model:'indextts2',voiceMode:'reference',referenceRoleId:rid,speed:1},reference,updatedAt:new Date().toISOString()};
    this.store.data.roles.push(role);this.changed();return role;
  }
  applyVoice({sessionId,rowIds,options}){
    this.assertWritable();
    if(!Array.isArray(rowIds)||!rowIds.length||rowIds.length>500)throw Error('请选择 1–500 句');
    const settings=this.options(options),rows=[...new Set(rowIds)].map(id=>this.row(sessionId,id));
    for(const row of rows){if(JSON.stringify(row.overrides)!==JSON.stringify(settings)){row.overrides={...settings};row.revision++;}}
    this.changed();return {count:rows.length};
  }
  clipVoiceOptions(clip,kind){
    const voice=clip.voice;
    // 未设置过的旧片段仍沿用上方设置。无台词整段必须有目标角色，不能继承“原音色改词”。
    if(!voice||kind==='performance'&&voice.voiceMode==='original')return {};
    return {provider:'runninghub',model:kind==='performance'?'convert':'indextts2',voiceMode:voice.voiceMode,referenceRoleId:voice.referenceRoleId||'',voiceId:'',speed:1};
  }
  applyEmotion({sessionId,rowIds,preserveEmotion,options}){
    this.assertWritable();
    if(typeof preserveEmotion!=='boolean'||!Array.isArray(rowIds)||!rowIds.length||rowIds.length>500)throw Error('请选择 1–500 句并指定情绪开关');
    if(this.operation)throw Error('请等待当前处理完成');
    const base=this.options(options),rows=[...new Set(rowIds)].map(id=>this.row(sessionId,id));
    if(this.store.data.jobs.some(j=>j.sessionId===sessionId&&rowIds.includes(j.rowId)&&['queued','running'].includes(j.status)))throw Error('所选声音正在生成，请完成或停止后再改情绪');
    // 整组预检，固定录音表演不能假装关闭；只改变情绪，不覆盖各角色的身份和台词。
    const prepared=rows.map(row=>{const p={...base,...row.overrides},fixed=!!row.performance?.enabled||p.provider==='runninghub'&&p.model==='convert';
      if(!['runninghub','eleven'].includes(p.provider))throw Error('所选包含未接入录音情绪跟随的引擎，请调整选择');
      if(fixed&&!preserveEmotion)throw Error('所选包含固定跟随录音的声音，不能关闭；请单独选择分句配音');
      return {row,before:row.overrides,revision:row.revision,changed:(fixed||!!p.preserveEmotion)!==preserveEmotion};});
    for(const u of prepared){u.row.overrides={...u.row.overrides,preserveEmotion};if(u.changed)u.row.revision++;}
    try{this.changed();}catch(error){for(const u of prepared){u.row.overrides=u.before;u.row.revision=u.revision;}throw error;}
    return {count:rows.length};
  }
  setClipVoice({sessionId,clipId,voiceMode,referenceRoleId=''}){
    this.assertWritable();
    const s=this.session(sessionId),clip=s.clips.find(c=>c.id===clipId);
    if(!clip)throw Error('片段不存在');
    if(!['original','reference'].includes(voiceMode))throw Error('请选择原片段音色或参考样音');
    if(voiceMode==='reference'&&!this.store.data.roles.some(r=>r.id===referenceRoleId&&r.reference))throw Error('参考样音不存在，请重新选择');
    if(this.operation)throw Error('请等待当前取音或回填完成，再设置整段音色');
    const rows=s.rows.filter(r=>r.clipId===clipId),rowIds=new Set(rows.map(r=>r.id));
    if(this.store.data.jobs.some(j=>j.sessionId===sessionId&&rowIds.has(j.rowId)&&['queued','running'].includes(j.status)))throw Error('该片段正在生成，请等待完成或停止后再换音色');
    if(voiceMode==='original'&&rows.some(r=>r.kind==='performance'))throw Error('整段换声需要目标角色音色；改词保留原声请在单句中选择');
    const voice={voiceMode,referenceRoleId:voiceMode==='reference'?referenceRoleId:''};
    // 整段选择覆盖此片段的全部句子（含未勾选项），但保留台词、录音、情绪及原有生成版本。
    // 先在内存中完成整组校验，再一次保存；未来识别出的句子从 clip.voice 继承同一身份。
    const updates=rows.map(row=>({row,before:row.overrides,revision:row.revision,after:{...row.overrides,...this.clipVoiceOptions({voice},row.kind)}})).filter(x=>JSON.stringify(x.before)!==JSON.stringify(x.after));
    if(JSON.stringify(clip.voice)===JSON.stringify(voice)&&!updates.length)return {count:rows.length,updated:0};
    const before=clip.voice;
    clip.voice=voice;for(const u of updates){u.row.overrides=u.after;u.row.revision++;}
    try{this.changed();}catch(e){if(before===undefined)delete clip.voice;else clip.voice=before;for(const u of updates){u.row.overrides=u.before;u.row.revision=u.revision;}throw e;}
    return {count:rows.length,updated:updates.length};
  }
  selectTake({sessionId,rowId,jobId}){
    this.assertWritable();
    const row=this.row(sessionId,rowId),job=this.store.data.jobs.find(j=>j.id===jobId&&j.rowId===rowId&&j.sessionId===sessionId);if(!job)throw Error('配音版本不存在');row.preferredJobId=jobId;this.changed();return row;
  }
  selectClip({sessionId,clipId,selected}){
    this.assertWritable();
    const s=this.session(sessionId),c=s.clips.find(c=>c.id===clipId);if(!c)throw Error('片段不存在');
    c.selected=!!selected;for(const row of s.rows.filter(r=>r.clipId===clipId))row.selected=!!selected;this.changed();return c;
  }
  async listReferences({mode='timeline'}={}){
    if(!this.references)throw Error('请从达芬奇脚本菜单打开');
    if(this.operation)throw Error('请等当前取音或回填完成，再拾取音色');
    const context=await this.context(),choices=await this.references.choices(context,mode);if(this.referenceChoices.size>1000)this.referenceChoices.clear();
    return choices.map(choice=>{const choiceId=id();this.referenceChoices.set(choiceId,{context,choice});return {choiceId,sourceId:choice.binding?.id||choice.id,name:choice.name,trackName:choice.trackName,mode:choice.mode,origin:choice.origin};});
  }
  async captureReference({choiceId}){
    this.assertWritable();
    const selected=this.referenceChoices.get(choiceId);if(!selected)throw Error('音色列表已刷新，请重新选择');
    if(this.operation)throw Error('请等待当前取音或回填完成');
    const ref=await this.references.capture(selected.context,selected.choice);
    let role=this.store.data.roles.find(r=>!r.deletedAt&&r.reference?.captureKey===ref.key);
    if(!role){role={id:id(),name:ref.name,options:{provider:'runninghub',voiceMode:'reference',model:'indextts2',speed:1},reference:{file:ref.path,name:ref.name,duration:ref.duration,captureKey:ref.key},updatedAt:new Date().toISOString()};this.store.data.roles.push(role);this.changed();}
    return role;
  }
  outputFile({jobId}){
    const job=this.store.data.jobs.find(j=>j.id===jobId);if(!job?.file||!fs.existsSync(job.file))throw Error('输出文件不存在');return job.file;
  }
  performanceFile({sessionId,rowId}){
    const file=this.row(sessionId,rowId).performance?.file;
    if(!file||!fs.existsSync(file))throw Error('表演录音文件不存在');return file;
  }
  resumeJob({jobId}){
    this.assertWritable();
    const j=this.store.data.jobs.find(j=>j.id===jobId);
    if(!j||j.remoteTerminal||!(j.remoteTaskId&&j.params.provider==='runninghub'||j.generatedFile&&fs.existsSync(j.generatedFile)))throw Error('这项任务没有可继续取回的任务号或本地声音');
    if(['running','queued','complete'].includes(j.status))return j;
    j.outputDirectory=this.output.check(this.output.directory());j.status='queued';delete j.error;this.pending.push(j);this.changed();void this.drain().catch(e=>{this.backgroundError=this.vault.redact(e.message);this.notify();});return j;
  }
  async cloneRole({roleId,options,name,transcript}){
    this.assertWritable();
    const r=this.store.data.roles.find(x=>x.id===roleId);if(!r?.reference)throw Error('请先导入角色样音');
    if(r.cloning)throw Error('该样音正在上传，请勿重复提交');
    const validated=this.options(options);
    const fingerprint=crypto.createHash('sha256').update(fs.readFileSync(r.reference.file)).update(JSON.stringify({provider:options.provider,voiceId:options.provider==='volc'?options.voiceId:'',transcript:transcript||''})).digest('hex');
    r.clones=r.clones||{};const prior=r.clones[fingerprint];
    if(prior?.status==='ready'){r.options={...this.options(options),...prior.result};this.changed();return r;}
    if(prior&&['running','uncertain'].includes(prior.status))throw Error('上次音色创建结果尚未确认，请先到平台查看已创建的音色，再填写音色 ID。已阻止重复上传。');
    const record={status:'running',startedAt:new Date().toISOString(),submitted:false};r.clones[fingerprint]=record;r.cloning=true;
    try{
      this.changed();
      const out=await this.providers.clone({...validated,file:r.reference.file,name:name||r.name,transcript},{onSubmitting:()=>{record.submitted=true;this.changed();}});
      r.options={...validated,...out};record.status='ready';record.result=out;this.changed();return r;
    }catch(e){
      // 音色已经创建成功但本地写盘失败，仍保留音色 ID；不能误记为失败后再次创建。
      if(record.status!=='ready'){record.status=record.submitted&&!e.definitelyRejected?'uncertain':'failed';record.error=this.vault.redact(e.message);}throw e;
    }finally{delete r.cloning;this.saveQuietly();}
  }
  generate({sessionId,rowIds,options,force=false,acknowledgeUncertain=[]}){
    this.assertWritable();
    if(this.operation?.kind==='performance')throw Error('请等待整段表演读取完成');
    const s=this.session(sessionId),base=this.options(options),outputDirectory=this.output.check(this.output.directory());
    if(!Array.isArray(rowIds)||!rowIds.length||rowIds.length>500)throw Error('请选择 1–500 句');
    assertExclusive([...new Set(rowIds)].map(rid=>this.row(sessionId,rid)));
    // 先整组校验，再入队，避免后一句参数错误时前面已经开始计费。
    const prepared=[...new Set(rowIds)].map(rid=>{
      const row=this.row(sessionId,rid),p={...base,...row.overrides,text:row.text,originalText:row.originalText,sourceFile:row.sourceFile};
      if(row.kind==='performance'){p.kind='performance';p.eventType=row.eventType;if(!fs.existsSync(row.sourceFile))throw Error('整段原声缺失，请重新读取');}
      else if(!p.text.trim())throw Error('所选句子含空台词，请填写后生成');
      if(row.performance?.enabled){
        if(!['runninghub','eleven'].includes(p.provider))throw Error('本句已启用表演录音；当前引擎未接入录音跟随。请选择 RunningHub / ElevenLabs，或关闭本句“使用录音”');
        if(!fs.existsSync(row.performance.file))throw Error('表演录音文件缺失，请重录或关闭“使用录音”');
        p.performance=clone(row.performance);p.performanceFile=row.performance.file;p.performanceText=row.performance.text;p.preserveEmotion=true;
      }
      if(p.provider==='runninghub'){
        p.voiceMode=p.voiceMode||'original';p.site=this.settings.runninghubSite||'cn';p.model=p.model||'indextts2';
        if(!['indextts2','advanced','convert'].includes(p.model))throw Error('请选择有效的声音工作流');
        if(p.voiceMode==='preset')throw Error('声音工作流需要原声音色或参考样音');
        p.referenceFile=p.voiceMode==='original'?row.sourceFile:this.store.data.roles.find(r=>r.id===p.referenceRoleId)?.reference?.file;
        if(!p.referenceFile||!fs.existsSync(p.referenceFile))throw Error('请从时间线拾取音色或导入样音');
        if(p.speed&&p.speed!==1)throw Error('声音工作流请使用原始语速；可在回填时适配时长');
        if(p.model==='convert'&&p.text!==(p.performanceText??p.originalText))throw Error('台词与表演录音不一致，请重录，或选择“音色克隆 V1”改词配音');
      }else{
        if(p.voiceMode&&p.voiceMode!=='preset')throw Error('保留原音色或直接参考样音，请选择 RunningHub 声音引擎');
        if(!p.voiceId)throw Error('请先选择音色，或用样音创建角色声音');
        if(p.preserveEmotion&&(p.provider!=='eleven'||p.text!==(p.performanceText??p.originalText)))throw Error('当前录音跟随仅接入 RunningHub 与 ElevenLabs；ElevenLabs 换声台词须与表演一致');
        if(p.provider==='volc'){
          if(p.instruction&&p.resource==='seed-icl-2.0')throw Error('当前火山复刻接口不发送文字情绪指令；请清空表演提示，可选“还原复刻样音风格”');
          if(p.toneFidelity&&p.resource!=='seed-icl-2.0')throw Error('还原样音风格仅适用于火山复刻音色');
        }
      }
      assertConversion(p);this.providers.key(p.provider);return {row,p};
    });
    return this.enqueuePrepared({s,rowIds,prepared,outputDirectory,force,acknowledgeUncertain});
  }
  generateScript({id:sceneId,revision,rowIds,force=false,acknowledgeUncertain=[]}){
    this.assertWritable();
    if(this.scripts.placing)throw Error('请等待本次时间线操作完成');
    const s=this.scripts.get(sceneId);
    if(revision!==s.revision)throw Error('场次已更新，请重新打开');
    if(!Array.isArray(rowIds)||!rowIds.length||rowIds.length>200)throw Error('请选择要生成的台词');
    const rows=[...new Set(rowIds)].map(id=>{
      const row=s.rows.find(r=>r.id===id);
      if(!row)throw Error('找不到所选台词');
      return row;
    });
    const prepared=this.scripts.prepare(s,rows);
    this.providers.key('eleven');
    const outputDirectory=this.output.check(this.output.directory());
    return this.enqueuePrepared({s,rowIds,prepared,outputDirectory,force,acknowledgeUncertain});
  }
  enqueuePrepared({s,rowIds,prepared,outputDirectory,force,acknowledgeUncertain}){
    const sessionId=s.id,jobs=[];
    const uncertain=this.store.data.jobs.filter(j=>j.sessionId===sessionId&&rowIds.includes(j.rowId)&&j.submissionPending&&!j.remoteTaskId&&!j.generatedFile&&!j.uncertaintyAcknowledged&&['failed','cancelled','interrupted'].includes(j.status));
    if(!Array.isArray(acknowledgeUncertain)||uncertain.some(j=>!acknowledgeUncertain.includes(j.id)))throw Error('原请求结果待核对，可能已产生用量。请核对平台任务后再明确创建新版本。');
    for(const j of uncertain)j.uncertaintyAcknowledged=true;
    for(const {row,p} of prepared){
      // 分类不参与声音生成；改“呼吸/咳嗽”标签不能使已完成结果失效或重复计费。
      const fingerprintParams={...p};
      if(p.kind==='performance')delete fingerprintParams.eventType;
      if(p.kind==='script'){
        // 演法笔记不参与计费去重。只有实际送去合成的文字和参数变化才形成不同请求。
        delete fingerprintParams.score;
        const legacyText=[p.cue,p.direction].filter(Boolean).map(tag=>'['+tag+'] ').join('')+p.text;
        if(p.taggedText===legacyText)delete fingerprintParams.taggedText;
      }
      const fingerprint=crypto.createHash('sha256').update(JSON.stringify({sessionId,rowId:row.id,p:fingerprintParams,revision:row.revision})).digest('hex');
      const prior=this.store.data.jobs.find(j=>j.fingerprint===fingerprint&&(['queued','running'].includes(j.status)||(!force&&j.status==='complete')));
      if(prior){row.preferredJobId=prior.id;jobs.push(prior);continue;}
      const resumable=!force&&this.store.data.jobs.find(j=>j.fingerprint===fingerprint&&(j.remoteTaskId||j.generatedFile)&&!j.remoteTerminal&&['failed','cancelled','interrupted'].includes(j.status));
      if(resumable){row.preferredJobId=resumable.id;resumable.status='queued';delete resumable.error;this.pending.push(resumable);jobs.push(resumable);continue;}
      const lineNumber=s.rows.findIndex(r=>r.id===row.id)+1;
      const job={id:id(),lineNumber,sessionId,rowId:row.id,outputDirectory,revision:row.revision,fingerprint,params:clone(p),...(p.kind==='script'?{sceneTitle:s.title}:{binding:clone(row.binding),offset:row.offset,targetFrames:row.frames}),status:'queued',createdAt:new Date().toISOString()};
      this.store.data.jobs.unshift(job);row.preferredJobId=job.id;this.pending.push(job);jobs.push(job);
    }
    this.changed();void this.drain().catch(e=>{this.backgroundError=this.vault.redact(e.message);this.notify();});return jobs;
  }
  nextPendingIndex(){
    if(!this.activeJobs.size)return 0;
    const active=[...this.activeJobs.keys()];
    if(active.some(job=>job.params.kind!=='script'))return -1;
    for(const [index,waiting] of this.pending.entries()){
      // 时间线任务独占队列。同一句的多个版本依次写入，其他台词可先行。
      if(waiting.params.kind!=='script')break;
      if(!active.some(job=>job.sessionId===waiting.sessionId&&job.rowId===waiting.rowId))return index;
    }
    return -1;
  }
  async drain(){
    if(this.running){this.wakeDrain?.();return;}
    if(this.storageError)return;
    this.running=true;
    try{
      do{
        this.pending=this.pending.filter(job=>job.status==='queued');
        while(!this.storageError&&this.pending.length&&this.activeJobs.size<SCRIPT_CONCURRENCY){
          const index=this.nextPendingIndex();
          if(index<0)break;
          const [job]=this.pending.splice(index,1),controller=new AbortController();
          this.activeJobs.set(job,controller);
          void this.runJob(job,controller).finally(()=>{
            this.activeJobs.delete(job);
            this.wakeDrain?.();
          });
        }
        if(this.activeJobs.size){
          await new Promise(resolve=>{this.wakeDrain=resolve;});
          this.wakeDrain=null;
        }
      }while(this.activeJobs.size||(!this.storageError&&this.pending.length));
    }finally{this.running=false;this.notify();}
  }
  async runJob(j,controller){
    try{
      j.status='running';j.stage='正在生成';this.changed();
      const output=path.join(this.dir,'outputs',j.id);fs.mkdirSync(output,{recursive:true});
      // 云端声音已取回时，从本地文件继续处理；改输出目录或重试写盘不重复计费。
      const generated=j.generatedFile||path.join(output,j.params.outputFormat?.startsWith('wav_')?'generated.wav':'generated.mp3');
      if(!j.generatedFile||!fs.existsSync(j.generatedFile)){
        const bytes=await this.providers.synthesize(j.params,{signal:controller.signal,requestId:j.remoteTaskId,outputDir:output,onSubmitting:()=>{j.submissionPending=true;this.changed();},onProgress:stage=>{if(j.stage!==stage){j.stage=stage;this.changed();}},onSubmitted:taskId=>{j.remoteTaskId=taskId;j.submissionPending=false;this.changed();}});
        if(controller.signal.aborted)throw Error('已取消');
        fs.writeFileSync(generated,bytes);j.generatedFile=generated;j.submissionPending=false;this.changed();
      }
      j.stage='正在保存声音';this.changed();
      const script=j.params.kind==='script';
      if(script&&this.media.probe)j.sourceAudio=await this.media.probe(generated);
      const source=script?this.scripts.get(j.sessionId):this.session(j.sessionId);
      j.lineNumber ||= Math.max(1,source.rows.findIndex(r=>r.id===j.rowId)+1);
      const previous=this.store.data.jobs.filter(other=>other.id!==j.id&&other.sessionId===j.sessionId&&other.rowId===j.rowId&&other.status==='complete');
      j.takeNumber ||= Math.max(previous.length,...previous.map(other=>other.takeNumber||0))+1;
      if(script){
        const output=await this.output.write(j,source,async temp=>{
          controller.signal.throwIfAborted();
          const info=await this.media.normalize(generated,temp);
          controller.signal.throwIfAborted();
          return info;
        });
        Object.assign(j,{file:output.file,duration:output.info.duration,status:'complete'});
        return;
      }
      const normalized=path.join(output,'normalized.wav'),info=await this.media.normalize(generated,normalized);
      j.duration=info.duration;j.frames=Math.ceil(info.duration*j.binding.fps.n/j.binding.fps.d);
      const ready=await this.output.write(j,source,temp=>this.media.fit(normalized,temp,j.frames*j.binding.fps.d/j.binding.fps.n));
      j.file=ready.file;j.status='complete';
      j.timing=j.frames>j.targetFrames+1?'long':j.frames<j.targetFrames-1?'short':'fit';
    }catch(e){j.status=this.storageError?'interrupted':controller.signal.aborted?'cancelled':'failed';j.error=this.vault.redact(e.message);if(e.formatDenied){
      // 同一档位已被服务端明确拒绝。取消本场尚未发送的同档任务，保留其他场次和已完成录音。
      for(const waiting of this.pending)if(waiting.sessionId===j.sessionId&&waiting.params.outputFormat===j.params.outputFormat){
        waiting.status='cancelled';waiting.error='该源音档位不可用，未提交生成';
      }
    }if(e.remoteTerminal)j.remoteTerminal=true;if(e.definitelyRejected||e.remoteTerminal)j.submissionPending=false;}
    finally{this.saveQuietly();}
  }
  stopScript(id){
    this.scripts.get(id);
    for(const job of this.pending)if(job.sessionId===id)job.status='cancelled';
    this.pending=this.pending.filter(job=>job.sessionId!==id);
    for(const [job,controller] of this.activeJobs)if(job.sessionId===id)controller.abort();
    this.changed();
    return {stopped:true};
  }
  cancel(all=false){
    this.controller?.abort();
    const affected=job=>all||job?.params?.kind!=='script';
    for(const [job,controller] of this.activeJobs)if(affected(job))controller.abort();
    for(const job of this.pending)if(affected(job))job.status='cancelled';
    this.pending=this.pending.filter(job=>!affected(job));
    this.saveQuietly();return {cancelled:true};
  }
  async translate({sessionId,rowIds,language}){
    this.assertWritable();
    if(this.operation)throw Error('请等待当前批量操作完成');
    if(!Array.isArray(rowIds)||!rowIds.length||rowIds.length>500)throw Error('请选择 1–500 句');
    const rows=[...new Set(rowIds)].map(rid=>this.row(sessionId,rid)).filter(r=>r.kind!=='performance'),revisions=rows.map(r=>r.revision),texts=rows.map(r=>r.text),translated=[];
    if(!rows.length)throw Error('整段表演没有待翻译台词，请选择分句配音');
    this.providers.key('translation');const controller=new AbortController();this.controller=controller;
    this.operation={kind:'translate',done:0,total:rows.length};this.beginOperation();
    try{
      // 分小组请求，整批成功后才一次性修改台词；中途失败不会留下半份翻译。
      for(let i=0;i<rows.length;i+=50){
        if(controller.signal.aborted)throw Error('翻译已取消，原台词保留');
        const chunk=await this.providers.translate(texts.slice(i,i+50),language,{signal:controller.signal});
        if(chunk.length!==Math.min(50,rows.length-i))throw Error('翻译句数不一致，原台词保留');
        translated.push(...chunk);this.operation.done=translated.length;this.changed();
      }
      if(controller.signal.aborted)throw Error('翻译已取消，原台词保留');
      if(rows.some((r,i)=>r.revision!==revisions[i]))throw Error('翻译期间台词已修改，请重试；没有覆盖你的编辑');
      rows.forEach((r,i)=>{r.text=translated[i];r.revision++;});this.changed();return translated;
    }finally{this.operation=null;this.controller=null;this.changed();}
  }
  async fill({jobIds,fit=false}){
    this.assertWritable();
    if(!this.bridge)throw Error('尚未连接达芬奇');
    if(this.operation)throw Error('正在读取或回填，请等待完成');
    const jobs=[...new Set(jobIds)].map(jid=>{const j=this.store.data.jobs.find(x=>x.id===jid);if(!j||j.status!=='complete')throw Error('所选结果尚未生成成功');return j;});
    if(!jobs.length)throw Error('请选择已生成的句子');
    if(jobs.some(j=>j.params.kind==='script'))throw Error('剧本配音没有原片段，请从输出文件定位声音');
    assertExclusive(jobs.map(j=>({...this.row(j.sessionId,j.rowId),binding:j.binding})));
    const controller=new AbortController();this.controller=controller;this.operation={kind:'fill',done:0,total:jobs.length};this.beginOperation();const result=[];
    try{for(const j of jobs){
      try{
        if(controller.signal.aborted)throw Error('已停止，尚未回填');
        const row=this.row(j.sessionId,j.rowId);if(row.revision!==j.revision)throw Error('台词或单句设置已改变，请先生成新版本');
        let file=j.file,frames=j.frames;
        if(fit){
          file=j.takeNumber?path.join(path.dirname(j.file),'适配原时长',path.basename(j.file)):path.join(this.dir,'outputs',j.id,'fit.wav');
          fs.mkdirSync(path.dirname(file),{recursive:true});
          if(!fs.existsSync(file)){
            const temp=file+'.partial.wav';
            try{await this.media.fit(j.file,temp,j.targetFrames*j.binding.fps.d/j.binding.fps.n);fs.renameSync(temp,file);}
            finally{fs.rmSync(temp,{force:true});}
          }
          frames=j.targetFrames;
        }
        // 完整保留台词。超长时使用空闲结果轨，不覆盖相邻句子；用户可选适配原时长。
        j.fill=await this.bridge.inTimeline(j.binding,async()=>{
          if(this.row(j.sessionId,j.rowId).revision!==j.revision)throw Error('回填准备期间台词或表演已改变，请先生成新版本');
          // 首次回填可以跟随同一片段移动；已有回填记录仍走防重检查，绝不重复插入。
          const target=!j.fill&&this.bridge.relocatedBinding?await this.bridge.relocatedBinding(j.binding):j.binding;
          const moved=target.start!==j.binding.start||target.trackIndex!==j.binding.trackIndex;
          const result=await this.bridge.fill(target,file,{jobId:j.id,batchId:j.sessionId,frames,retainDuration:true,startOffsetFrames:j.offset});
          if(moved){j.originalBinding=j.originalBinding||clone(j.binding);j.binding=clone(target);result.warning='已跟随原片段的新位置回填';}
          return result;
        });delete j.fillError;delete j.fillFitFailed;
        result.push({id:j.id,ok:true,duplicate:!!j.fill.duplicate,trackIndex:j.fill.trackIndex,warning:j.fill.warning});
      }catch(e){j.fillError=this.vault.redact(e.message);j.fillFitFailed=fit&&/加速超过/.test(e.message);result.push({id:j.id,ok:false,error:j.fillError});}
      this.operation.done++;this.changed();
    }}finally{this.operation=null;this.controller=null;this.changed();}return result;
  }
  async mute({sessionId,muted,clipIds}){
    this.assertWritable();
    if(typeof muted!=='boolean')throw Error('原声操作无效');
    if(!this.bridge)throw Error('尚未连接达芬奇');const s=this.session(sessionId),results=[];
    if(this.operation)throw Error('请等待取音或回填完成');
    const ids=clipIds??s.clips.filter(c=>c.selected!==false).map(c=>c.id);
    if(!Array.isArray(ids)||!ids.length||ids.length>500)throw Error('请在左侧选择 1–500 个原声片段');
    const clips=[...new Set(ids)].map(id=>{const c=s.clips.find(c=>c.id===id);if(!c)throw Error('原声片段不存在');return c;});
    // 同一原声可出现在多个历史批次；不能让后一次静音把“已静音”误记为原始状态。
    if(muted)for(const clip of clips){
      const conflict=this.store.data.sessions.find(other=>other.id!==s.id&&other.clips.some(c=>c.muteSnapshot&&c.binding.id===clip.binding.id&&c.binding.timelineId===clip.binding.timelineId&&c.binding.projectId===clip.binding.projectId));
      if(conflict)throw Error(`这段原声已在“${conflict.name||'历史批次'}”静音，请先在那里恢复。`);
    }
    const controller=new AbortController();this.controller=controller;this.operation={kind:'mute',done:0,total:clips.length};this.beginOperation();
    try{for(const clip of clips){
      try{
        if(controller.signal.aborted)throw Error('已停止，后续原声未更改');
        if(!muted&&!clip.muteSnapshot){results.push({clipId:clip.id,skipped:true});continue;}
        const result=await this.bridge.inTimeline(clip.binding,()=>this.bridge.muteSource(clip.binding,muted,{previous:clip.muteSnapshot,onSnapshot:snapshot=>{clip.muteSnapshot=clone(snapshot);this.changed();}}));
        if(!muted)delete clip.muteSnapshot;
        results.push({clipId:clip.id,...result});
      }catch(e){results.push({clipId:clip.id,error:this.vault.redact(e.message)});}
      finally{this.operation.done++;this.changed();}
    }}finally{this.operation=null;this.controller=null;this.saveQuietly();}
    return results;
  }
  audio({sessionId,rowId,clipId,jobId,roleId,scriptId,breath=false,performance=false}){
    let file;if(jobId){const job=this.store.data.jobs.find(j=>j.id===jobId);file=performance?job?.params.performanceFile:job?.file;}
    else if(scriptId){const r=this.scripts.get(scriptId).rows.find(r=>r.id===rowId);file=r?.[breath?'breath':'performance']?.file;}
    else if(roleId)file=this.store.data.roles.find(r=>r.id===roleId)?.reference?.file;
    // 通过本批次的片段 ID 获取完整原声，不接受界面传入任意文件路径。
    else if(clipId){const clip=this.session(sessionId).clips.find(c=>c.id===clipId);if(!clip)throw Error('片段不存在');file=clip.sourceFile;}
    else {const row=this.row(sessionId,rowId);file=performance?row.performance?.file:row.sourceFile;}
    if(!file||!fs.existsSync(file))throw Error('声音文件不存在，请重新读取或生成');
    const token=id();this.audioFiles.set(token,file);if(this.audioFiles.size>200)this.audioFiles.delete(this.audioFiles.keys().next().value);return token;
  }
  async testConnection({provider}){
    if(provider==='eleven')return this.providers.testElevenConnection();
    if(provider==='deepseek'){
      const resp=await this.providers.request('https://api.deepseek.com/models',{headers:{Authorization:'Bearer '+this.providers.key('deepseek')}});
      const result=await resp.json();
      if(!result.data?.some(m=>m.id==='deepseek-flash'))throw Error('账号没有列出剧本分析模型 deepseek-flash');
      return {message:'可访问 DeepSeek 剧本分析模型'};
    }
    if(provider==='runninghub')return this.providers.runninghub.test();
    if(provider==='translation'){const result=await this.providers.translate(['你好。'],'英语');return {message:'翻译调用成功：'+result[0]};}
    if(provider==='asr'){
      const f=path.join(this.dir,'connection-test.wav'),mp3=path.join(this.dir,'connection-test-16k.wav');
      this.media.silence(f);
      const bytes=await this.media.asr(f,mp3);await this.providers.recognize(bytes);return {message:'语音识别接口已通过真实请求验证（1 秒静音）'};
    }
    if(provider==='volc'){
      const bytes=await this.providers.synthesize({provider:'volc',voiceId:'zh_female_vv_uranus_bigtts',text:'你好。'});
      fs.writeFileSync(path.join(this.dir,'tts-connection-test.mp3'),bytes);return {message:'火山配音调用成功（短句测试）'};
    }
    const voices=await this.providers.voices(provider);return {message:`音色列表连接成功，可用音色 ${voices.length} 个；生成权限需试听验证`};
  }
}
module.exports={Engine};
