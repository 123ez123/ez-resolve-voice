'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icons={settings:'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',refresh:'M20 7v5h-5 M4 17v-5h5 M5 8a8 8 0 0 1 13-3l2 3 M4 16l2 3a8 8 0 0 0 13-3',film:'M4 4h16v16H4z M8 4v16 M16 4v16 M4 9h4 M4 15h4 M16 9h4 M16 15h4',scan:'M8 3H3v5 M16 3h5v5 M3 16v5h5 M21 16v5h-5 M5 12h14 M9 8v8 M13 6v12 M17 9v6',arrow:'M4 12h15 M13 6l6 6-6 6',shield:'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3z M8 12l3 3 5-6',text:'M4 5h16 M12 5v14 M8 19h8',layers:'M12 3l9 5-9 5-9-5 9-5z M3 12l9 5 9-5 M3 16l9 5 9-5',play:'M8 4l12 8-12 8V4z',sparkles:'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3z',sliders:'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0V5z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3 M8 22h8',upload:'M12 16V3 M7 8l5-5 5 5 M4 15v6h16v-6',volume:'M3 9h4l5-4v14l-5-4H3V9z M16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14'};
function icon(name){return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]||icons.mic}"/></svg>`;}
document.querySelectorAll('[data-icon]').forEach(x=>x.outerHTML=icon(x.dataset.icon));
const demo=!window.ez;
let state={sessions:[],jobs:[],roles:[],credentials:{},settings:{},catalog:{}},sessionId=null,mode='playhead',currentRole=null,voices=[],settingTab='asr',draftKeys={},draftSettings={},toastTimer,context,lastBackgroundError='';
const takeChoice=new Map();let rowInteraction=false,activeAudioKey='',playRequest=0,selectionAnchor=null,sourceBusy=false,workspaceExpanded=false,layoutBusy=false;let timelineSelection=[],activeClipId=null,pickerTarget=null,pickerClipId=null,pickerMode='timeline',pickerChoices=[];
const providerNames={runninghub:'RunningHub · 声音',volc:'火山引擎',minimax:'MiniMax',fish:'Fish Audio',eleven:'ElevenLabs'};
const eventNames={whole:'整段表演',breath:'呼吸／喘息',cough:'咳嗽',effort:'哭笑／用力声'};
const models={runninghub:'indextts2',volc:'seed-tts-2.0',minimax:'speech-2.8-hd',fish:'s2.1-pro',eleven:'eleven_multilingual_v2'};
const session=()=>state.sessions.find(s=>s.id===sessionId&&!s.deletedAt);
const activeRoles=()=>state.roles.filter(r=>!r.deletedAt);
const roleLabel=r=>r?r.name+(r.deletedAt?'（回收站）':''):'';
const selected=()=>session()?.rows.filter(r=>r.selected)||[];
const visibleRows=()=>session()?.rows.filter(r=>!activeClipId||r.clipId===activeClipId)||[];
const request=async(method,payload={})=>{
  if(demo)return demoRequest(method,payload);
  return window.ez.request(method,payload);
};
const activity=createActivityLog({onChange:()=>renderActivity()});
let clearedActivity=[];
function toast(message,error=false,detail='',logContext=session()?.context?.timeline||context?.timeline||''){activity.add({message,error,detail,context:logContext});clearTimeout(toastTimer);$('toast-message').textContent=message;$('toast').classList.toggle('error',error);$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,error?10000:5000);}
function renderActivity(){
  const list=$('activity-list');if(!list)return;
  list.innerHTML=activity.entries.map(e=>`<li class="${e.error?'activity-warning':''}"><div><b>${esc(e.message)}</b><time>${esc(new Date(e.time).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}))}</time></div>${e.context?`<small>${esc(e.context)}</small>`:''}${e.detail?`<details><summary>查看详情</summary><p>${esc(e.detail)}</p></details>`:''}</li>`).join('')||'<li class="muted">还没有操作记录</li>';
  $('activity-hint').textContent=activity.persistent?'仅本机保留最近 100 条':'记录暂存于本次窗口，关闭后不保留';
  $('activity-open').classList.toggle('unread',!$('activity-dialog').open&&activity.entries.length>0);
  $('activity-clear').hidden=!activity.entries.length&&!clearedActivity.length;
  $('activity-clear').textContent=clearedActivity.length?'撤销清空':'清空记录';
}
// 批量菜单与回填菜单共享悬浮空间。选择操作或移开时收起，避免遮住进度条上的停止按钮。
const actionMenus=[...document.querySelectorAll('.batch-more,.fill-more')];
for(const menu of actionMenus){
  menu.addEventListener('toggle',()=>{if(menu.open)for(const other of actionMenus)if(other!==menu)other.open=false;});
  menu.addEventListener('click',event=>{if(event.target.closest('button'))menu.open=false;});
}
document.addEventListener('pointerdown',event=>{for(const menu of actionMenus)if(menu.open&&!menu.contains(event.target))menu.open=false;});
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||document.querySelector('dialog:modal'))return;
  const open=actionMenus.find(menu=>menu.open);
  if(open){open.open=false;open.querySelector('summary').focus();event.preventDefault();}
});
function openActivity(){renderActivity();$('activity-dialog').showModal();$('activity-open').classList.remove('unread');}
bind('activity-open',openActivity);bind('toast-history',openActivity);
bind('activity-clear',()=>{
  if(clearedActivity.length){activity.restore(clearedActivity);clearedActivity=[];}
  else clearedActivity=activity.clear();
  renderActivity();
});
async function action(fn,button){
  if(button?.hasAttribute('aria-busy'))return;
  const modal=button?.closest('dialog:modal');
  modal?.querySelector('.action-error')?.remove();
  let pending=false;
  try{
    const result=fn();
    pending=!!button&&typeof result?.then==='function';
    if(pending){button.disabled=true;button.classList.add('busy');button.setAttribute('aria-busy','true');}
    return await result;
  }
  catch(e){
    if(modal?.open){
      const error=document.createElement('p');error.className='action-error';error.setAttribute('role','alert');
      error.textContent=e.message;
      const footer=modal.querySelector('.modal-footer');
      if(footer)footer.before(error);else modal.append(error);
      activity.add({message:e.message,error:true});
    }else toast(e.message,true);
  }finally{
    if(pending){button.disabled=false;button.classList.remove('busy');button.removeAttribute('aria-busy');}
    render();
  }
}
document.addEventListener('close',e=>e.target.querySelector('.action-error')?.remove(),true);
function bind(id,fn){$(id).addEventListener('click',e=>action(()=>fn(e),e.currentTarget));}
function options(){return {voiceMode:$('voice-mode').value,referenceRoleId:currentRole?.reference?currentRole.id:'',provider:$('provider').value,voiceId:$('voice-select').value==='custom'?$('voice-id').value.trim():$('voice-select').value,model:$('model').value.trim(),speed:Number($('speed').value),preserveEmotion:$('emotion').getAttribute('aria-checked')==='true',instruction:$('provider').value==='volc'&&$('resource').value==='seed-tts-2.0'?$('instruction').value.trim():'',resource:$('resource').value,emotion:$('minimax-emotion').value,toneFidelity:$('provider').value==='volc'&&$('resource').value==='seed-icl-2.0'&&$('tone-fidelity').value==='true'};}
let jobsByRow=new Map(),indexedJobs;
function indexJobs(){
  indexedJobs=state.jobs;jobsByRow=new Map();
  for(const job of indexedJobs){
    if(!jobsByRow.has(job.rowId))jobsByRow.set(job.rowId,[]);
    jobsByRow.get(job.rowId).push(job);
  }
}
function jobFor(r){if(indexedJobs!==state.jobs)indexJobs();const jobs=jobsByRow.get(r.id)||[];return jobs.find(j=>j.id===(takeChoice.get(r.id)||r.preferredJobId))||jobs[0];}
function tc(frame,fps){const rate=Math.round(fps.n/fps.d),seconds=Math.floor(frame/rate);return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60,frame%rate].map(n=>String(n).padStart(2,'0')).join(':');}
function isEditingRow(){const el=document.activeElement;return $('rows').contains(el)&&el.matches('textarea,input:not([type=checkbox]),select');}
function sessionSummary(s){
  const parts=[`${s.clips.length} 个片段`,`${s.rows.length} 项`];
  const color=[...$('color-filter').options].find(o=>o.value===s.filter?.color)?.textContent;
  if(s.filter?.color&&color)parts.push(color);
  const date=new Date(s.createdAt);
  if(Number.isFinite(date.getTime()))parts.push(date.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}));
  if(state.jobs.some(j=>j.sessionId===s.id&&['queued','running'].includes(j.status)))parts.push('生成中');
  return parts.join(' · ');
}
function emotionInfo(p,row){
  const fixed=!!(row?.performance?.enabled||p.performanceFile)||p.provider==='runninghub'&&p.model==='convert';
  if(!['runninghub','eleven'].includes(p.provider))return {supported:false,on:false,label:'无录音跟随',fixed:false};
  return {supported:true,on:fixed||!!p.preserveEmotion,fixed,label:fixed?'跟随录音 · 固定':p.preserveEmotion?'参考原声情绪':'不参考情绪'};
}
function renderVoiceScope(){
  const base=options(),rows=selected(),identity=p=>[p.provider,p.voiceMode||'preset',p.voiceMode==='reference'?p.referenceRoleId:p.voiceMode==='original'?'':p.voiceId].join(':');
  const voices=rows.filter(r=>identity({...base,...r.overrides})!==identity(base)).length;
  const emotions=rows.map(r=>emotionInfo({...base,...r.overrides},r)),different=emotions.filter(e=>e.on!==base.preserveEmotion).length;
  const incompatible=emotions.some(e=>!e.supported||e.fixed&&!base.preserveEmotion);
  const parts=[];if(voices)parts.push(`音色另设 ${voices} 项`);if(different)parts.push(`情绪与默认不同 ${different} 项`);
  if(different&&incompatible)parts.push('含不支持或固定录音项，请调整选择');
  $('voice-scope').hidden=!parts.length;$('voice-scope-text').textContent=parts.join(' · ');
  $('apply-emotion').hidden=!different;$('apply-emotion').disabled=incompatible||!!state.operation||!!state.storageError||rows.some(r=>state.jobs.some(j=>j.rowId===r.id&&['queued','running'].includes(j.status)));
}
function render(){
  indexJobs();
  syncSourceScope();
  if(state.backgroundError&&state.backgroundError!==lastBackgroundError){lastBackgroundError=state.backgroundError;toast(state.backgroundError,true);}
  // 历史只在用户主动打开时显示；后台状态推送也不能把首屏重新展开。
  const s=session();
  document.querySelector('.editor').hidden=!workspaceExpanded;
  document.querySelector('.editor').inert=sourceBusy;
  $('clips').inert=sourceBusy;
  document.querySelector('.workspace').classList.toggle('source-only',!workspaceExpanded);
  document.body.classList.toggle('compact',!workspaceExpanded);
  $('workspace-toggle').textContent=workspaceExpanded?'收起 ‹':'展开工作区 ›';
  $('workspace-toggle').setAttribute('aria-expanded',String(workspaceExpanded));
  $('workspace-toggle').disabled=sourceBusy||layoutBusy;
  $('session-count').textContent=state.sessions.filter(s=>!s.deletedAt).length;
  setListMarkup($('sessions'),state.sessions.filter(s=>!s.deletedAt).map(s=>`<button class="session-item ${s.id===sessionId?'active':''}" data-session="${esc(s.id)}"><b>${esc(s.name)}</b><small>${esc(sessionSummary(s))}</small></button>`).join('')||'<p class="muted empty-side">读取声音后，批次会保存在这里。</p>');
  setListMarkup($('role-list'),activeRoles().slice(0,4).map(r=>`<button class="role-pill" data-role="${esc(r.id)}"><span class="role-dot">${esc(r.name.slice(0,1))}</span>${esc(r.name)}</button>`).join('')||'');
  renderClips();$('session-title').textContent=s?s.name:'声音工作室';
  // 多时间线读取不会切换达芬奇当前视图，标题必须来自素材绑定而非当前播放头。
  const sourceTimelines=[...new Set((s?.clips||[]).map(c=>c.binding.timelineName).filter(Boolean))];
  $('session-subtitle').textContent=s?`${sourceTimelines.length>1?sourceTimelines.length+' 条时间线':sourceTimelines[0]||s.context.timeline} · ${s.clips.length} 个原始片段，位置与间隔自动保留`:'';
  const shown=visibleRows(),hidden=selected().filter(r=>!shown.includes(r)).length;
  $('selection-count').textContent=s?`${selected().length} / ${s.rows.length} 项已选`:'0 句台词';
  $('hidden-selection').hidden=!hidden;$('hidden-selection').textContent=`其中 ${hidden} 项在其他片段`;$('select-visible').hidden=!hidden;
  $('select-all').checked=!!shown.length&&shown.every(r=>r.selected);$('select-all').indeterminate=shown.some(r=>r.selected)&&!$('select-all').checked;
  $('storage-alert').hidden=!state.storageError;$('storage-message').textContent=state.storageError?.message||'';
  const selectedClips=s?.clips.filter(c=>c.selected!==false)||[];
  $('mute').textContent=`静音左侧所选 ${selectedClips.length} 段`;$('mute').disabled=!selectedClips.length||!!state.operation;
  $('restore').disabled=!selectedClips.some(c=>c.muteSnapshot)||!!state.operation;
  const op=state.operation,running=state.jobs.filter(j=>['queued','running'].includes(j.status));
  $('operation').hidden=!op&&!running.length;
  if(op){$('operation-text').textContent=(op.kind==='fill'?'正在回填':op.kind==='mute'?'正在更新原声':op.kind==='translate'?'正在翻译':op.kind==='performance'?'正在读取整段表演':'正在取音与识别')+` · ${op.done} / ${op.total}`;$('progress').value=100*op.done/op.total;}
  else if(running.length){$('operation-text').textContent=`正在生成 · 剩余 ${running.length} 句`;$('progress').removeAttribute('value');}
  // 编辑区收起后，后台任务仍要能看见和停止，避免用户误以为已经取消。
  $('source-activity').hidden=workspaceExpanded||(!op&&!running.length);
  $('source-activity-text').textContent=$('operation-text').textContent;
  document.querySelectorAll('#scan,#add-playhead,#new-session,[data-session],#track,#color-filter,[data-mode],#timelines-open,#refresh-context,#library-open,[data-role]').forEach(b=>b.disabled=sourceBusy);
  $('clip-errors').innerHTML=(s?.clips||[]).filter(c=>c.error||c.performanceError).map(c=>`<p>${esc(c.binding.name)}：${esc(c.performanceError||c.error)}${c.error?` <button data-retry-clip="${esc(c.id)}" ${state.operation?'disabled':''}>继续分析</button>`:''}</p>`).join('');
  if(!rowInteraction&&!isEditingRow())renderRows();
  const complete=selected().filter(r=>jobFor(r)?.status==='complete'&&jobFor(r).revision===r.revision);$('ready-count').textContent=s?`${complete.length} 项可回填 · ${selected().length} 项已选`:'准备好，再生成';
  $('action-hint').classList.toggle('warning',complete.some(r=>jobFor(r)?.timing==='long'));$('action-hint').textContent=complete.some(r=>jobFor(r)?.timing==='long')?'有声音超过原时长，请试听后选择回填方式。':'先试听一句，确认角色的声音。';
  $('analyze').disabled=!s||!!op||!s.clips.some(c=>c.selected!==false&&c.status!=='ready');$('generate').disabled=!selected().length||!!op;$('audition').disabled=!selected().length||!!op;$('fill').disabled=!complete.length||!!op;
  $('fill').classList.toggle('stage-primary',!$('fill').disabled);
  $('generate').classList.toggle('stage-primary',$('fill').disabled&&!$('generate').disabled);
  $('prepare-open').disabled=!s||!!op||!s.clips.some(c=>c.selected!==false);
  $('translate-open').disabled=!selected().some(r=>r.kind!=='performance')||!!op;$('regenerate').disabled=!selected().length;$('retry-failed').disabled=!selected().some(r=>['failed','cancelled','interrupted'].includes(jobFor(r)?.status));
  document.querySelectorAll('.step').forEach((e,i)=>e.classList.toggle('active',i===0||i===1&&!!s?.rows.length||i===2&&complete.length>0));
  $('apply-voice').disabled=!selected().length;renderTimeline();renderProviderStatus();renderVoiceScope();
  for(const id of ['generate','regenerate','fill','translate-open','apply-voice'])$(id).title=`作用于全部已选 ${selected().length} 项${hidden?`（含 ${hidden} 项当前隐藏）`:''}`;
  if(state.storageError)document.querySelectorAll('#scan,#add-playhead,#analyze,#prepare-open,#generate,#audition,#fill,#regenerate,#retry-failed,#apply-voice,#translate-open,#mute,#restore,[data-generate],[data-analyze],[data-retry-clip]').forEach(b=>b.disabled=true);
}
const listMarkup=new WeakMap();
function setListMarkup(element,markup){
  if(listMarkup.get(element)===markup)return;
  element.innerHTML=markup;listMarkup.set(element,markup);
}
function renderClips(){
  const s=session(),clips=s?.clips||[],byClip=new Map();$('clip-count').textContent=clips.length;
  // 片段可能包含数百句，先按片段分组，避免每张卡反复扫描全部句子和任务。
  for(const row of s?.rows||[]){if(!byClip.has(row.clipId))byClip.set(row.clipId,[]);byClip.get(row.clipId).push(row);}
  setListMarkup($('clips'),clips.length?clips.map(c=>{
    // 兼容旧批次的 silence 字段，只把它解释为“没有识别文字”。
    const noTranscript=c.status==='ready'&&(c.noTranscript??c.silence);
    const rows=byClip.get(c.id)||[];
    const status=rows.some(r=>r.kind==='performance')?'整段已读取':noTranscript?'未识别出台词':({pending:'待分析',reading:'分析中',ready:'已分析',failed:'分析失败',cancelled:'已停止',interrupted:'可继续分析'}[c.status]||c.status);
    return `<div class="clip ${c.selected!==false?'selected':''} ${activeClipId===c.id?'active':''}" data-clip="${esc(c.id)}">
      <div class="clip-heading-line"><input type="checkbox" data-select-clip="${esc(c.id)}" aria-label="选择片段 ${esc(c.binding.name)}" ${c.selected!==false?'checked':''}><button class="clip-title" title="${esc(c.binding.name)} · 点击只看此片段">${esc(c.binding.name)}</button></div>
      <small>A${c.binding.trackIndex} · ${tc(c.binding.start,c.binding.fps)} · ${status}</small>
      ${session().filter?.timelineIds?.length>1?`<small>${esc(c.binding.timelineName)}</small>`:''}
      ${c.sourceFile?`<button class="listen clip-listen" data-listen-clip="${esc(c.id)}" title="试听完整原声，包括句外气口" aria-label="试听完整原声：${esc(c.binding.name)}" aria-pressed="false">${icon('play')}完整原声</button>`:''}</div>`;
  }).join(''):'<p class="empty-note">移动播放头，添加声音片段。</p>');syncPlayback();
}
function referenceLabel(r,p={...options(),...r.overrides}){
  if(p.voiceMode==='original')return '原句音色';
  if(p.voiceMode==='reference')return roleLabel(state.roles.find(x=>x.id===p.referenceRoleId))||'选择参考音色';
  return voices.find(v=>v.id===p.voiceId)?.name||p.voiceId||'跟随上方音色';
}
function priorVoiceNotice(job,p){
  if(job?.status!=='complete')return '';
  // 上方选择只影响下一次生成；已有音频不能因界面默认值变化被标成“原音色”。
  const before=job.params||{},mode=before.voiceMode||(before.provider==='runninghub'?'original':'preset');
  const sameEmotion=emotionInfo(before).on===emotionInfo(p).on;
  const same=before.provider===p.provider&&mode===p.voiceMode&&(mode==='original'||mode==='reference'?mode==='original'||before.referenceRoleId===p.referenceRoleId:before.voiceId===p.voiceId);
  if(same&&sameEmotion)return '';
  if(same)return `<p class="row-warning result-emotion-note">已有声音：${esc(emotionInfo(before).label)} · 当前情绪设置待生成</p>`;
  const label=mode==='original'?'原句音色':mode==='reference'?'参考音色':(providerNames[before.provider]||'平台')+'音色';
  return `<p class="row-warning result-voice-note" title="切换设置不会改写已有音频。生成新版本后，再试听与回填。">已有声音：${esc(label)} · 当前音色设置待生成</p>`;
}
const performanceRecorder=createPerformanceRecorder({request,onSaved:record=>{renderRows();toast(record.warning||'表演已保存；确认本句音色后生成。');}});
function performanceLine(row,p){
  const f=row.performance;if(!f)return '';
  const compatible=['runninghub','eleven'].includes(p.provider);
  return `<div class="performance-line"><span>表演 ${f.duration.toFixed(1)}s</span><button aria-pressed="false" data-performance-play="${row.id}">试听表演</button><button class="text-button" data-performance-file="${row.id}" title="${esc(f.file||'录音位置')}">录音位置</button><label><input type="checkbox" data-performance-enabled="${row.id}" ${f.enabled?'checked':''}>使用录音</label>${f.enabled&&!compatible?`<button data-performance-original="${row.id}">${row.kind==='performance'?'选择角色换声':'用原句音色跟随'}</button><small class="warning">当前引擎未接入录音跟随；可选左侧按钮或关闭“使用录音”。</small>`:''}${f.enabled&&(p.model==='convert'||p.provider==='eleven')?'<small class="warning">直接换声以录音中实际说出的台词为准。</small>':''}${f.text!==row.text?'<small class="warning">台词已变：改词配音可参考情绪；直接换声需重录。</small>':''}${f.warning?`<small class="warning">${esc(f.warning)}</small>`:''}</div>`;
}
function syncVolcEmotion(){const volc=$('provider').value==='volc',icl=$('resource').value==='seed-icl-2.0';$('fidelity-field').hidden=!volc||!icl;$('instruction-field').hidden=!volc||icl;}
$('resource').onchange=()=>{syncVolcEmotion();renderRows();};
bind('emotion-help',()=>{$('voice-more').open=true;syncVolcEmotion();($('resource').value==='seed-icl-2.0'?$('tone-fidelity'):$('instruction')).focus();});
function taskText(r,i){
  if(r.kind==='performance')return `<div class="performance-task"><span class="performance-badge">整段换声</span><select aria-label="第 ${i+1} 段声音类型" data-event-type="${r.id}">${Object.entries(eventNames).map(([value,label])=>`<option value="${value}" ${r.eventType===value?'selected':''}>${label}</option>`).join('')}</select><small>按完整录音表演 · 不改词</small></div>`;
  return `<div class="original-line"><span class="text-label">原词</span><p>${esc(r.originalText)}</p></div><div class="edit-line"><span class="text-label">改词</span><textarea aria-label="第 ${i+1} 句台词" data-text="${r.id}" rows="1" spellcheck="false" aria-invalid="${!r.text.trim()}">${esc(r.text)}</textarea></div>${!r.text.trim()?'<p class="row-error">台词为空：补上文字，或取消勾选；呼吸等表演请用整段换声。</p>':''}`;
}
let previousRows=[];
function renderRows(){
  renderVoiceScope();
  // 后台推送和鼠标释放都会刷新句子；保留已展开项，避免用户刚点开设置就被折叠。
  const expandedOverrides=new Set([...$('rows').querySelectorAll('.row-override[open]')].map(el=>el.closest('[data-row]').dataset.row));
  const s=session();if(!s){previousRows=[];$('rows').innerHTML='<div class="welcome"><h2>添加声音，开始改词配音</h2><p>点击「读取播放头片段」</p></div>';return;}
  if(!s.rows.length||activeClipId&&!s.rows.some(r=>r.clipId===activeClipId)){
    previousRows=[];
    const clips=activeClipId?s.clips.filter(c=>c.id===activeClipId):s.clips,ready=clips.length&&clips.every(c=>c.status==='ready');
    $('rows').innerHTML=`${activeClipId?'<button class="text-button" data-show-all>← 显示全部句子</button>':''}<div class="welcome"><h2>${ready?'未识别出台词':`已添加 ${clips.length} 个声音片段`}</h2>${ready?'<p>呼吸、咳嗽等声音可能没有文字。点击左侧“完整原声”试听。</p>':`<button class="primary" data-analyze ${state.operation?'disabled':''}>${state.operation?'正在分析…':'开始分析'}</button>`}</div>`;return;
  }
  let lastClip=null;
  const baseOptions=options(),container=$('rows');
  const back=activeClipId?'<button class="text-button" data-show-all>← 显示全部句子</button>':'';
  const rendered=s.rows.map((r,i)=>{
    if(activeClipId&&r.clipId!==activeClipId)return '';
    const job=jobFor(r),jobs=jobsByRow.get(r.id)||[],stale=job&&job.revision!==r.revision;
    const status=job?.submissionPending&&!job.remoteTaskId&&!job.generatedFile&&['failed','cancelled','interrupted'].includes(job.status)?'结果待核对':stale?'台词或声音已修改':({complete:job?.fill?'已回填':'已生成',queued:'排队中',running:job?.stage||'生成中',failed:'生成失败',cancelled:'已取消',interrupted:'上次中断'}[job?.status]||'待配音');
    const duration=(r.frames*r.binding.fps.d/r.binding.fps.n).toFixed(2),timing=job?.status==='complete'?`${job.duration.toFixed(2)}s / 原 ${duration}s`:`原声 ${duration}s`;
    const heading=r.clipId!==lastClip?`<div class="clip-heading">A${r.binding.trackIndex} · ${esc(r.binding.name)}</div>`:'';lastClip=r.clipId;
    const resumable=(job?.remoteTaskId||job?.generatedFile)&&!job.remoteTerminal&&['failed','cancelled','interrupted'].includes(job.status);
    const p={...baseOptions,...r.overrides},voiceLabel=esc(referenceLabel(r,p)),emotion=emotionInfo(p,r),canEmotion=!r.performance?.enabled&&['runninghub','eleven'].includes(p.provider)&&!(p.provider==='runninghub'&&p.model==='convert');
    const html=`<article class="sentence ${r.selected?'selected':''}" data-row="${esc(r.id)}"><div class="sentence-top"><input type="checkbox" aria-label="选择第 ${i+1} 句" data-select="${r.id}" ${r.selected?'checked':''}><span class="sentence-number">${String(i+1).padStart(2,'0')}</span><span class="sentence-time">${tc((job?.fill?job.binding:r.binding).start+r.offset,r.binding.fps)}</span>${s.filter?.timelineIds?.length>1?`<span class="timeline-chip" title="${esc(r.binding.timelineName)}">${esc(r.binding.timelineName)}</span>`:''}<span class="row-voice-label" title="${voiceLabel}">${voiceLabel}</span><span class="row-emotion" title="本句下次生成实际使用的情绪设置">${esc(emotion.label)}</span><span class="status ${job?.status||''} ${stale?'warning':''}">${status}</span></div><div class="sentence-content"><button class="voice-add row-reference" data-reference="${r.id}" aria-label="为第 ${i+1} 句选择音色" title="${voiceLabel} · 从时间线或本地选择音色" ${state.operation||['running','queued'].includes(job?.status)?'disabled':''}><span aria-hidden="true">＋</span><small>${voiceLabel}</small></button><div class="sentence-dialogue">${taskText(r,i)}</div></div><div class="sentence-bottom"><button class="listen" aria-pressed="false" title="试听原声" data-listen="source" data-rowid="${r.id}">${icon('play')}原声</button><button class="listen new" aria-pressed="false" title="试听新声" data-listen="new" data-rowid="${r.id}" ${job?.status==='complete'?'':'disabled'}>${icon('play')}新声</button><button class="row-action" data-compare="${r.id}" ${jobs.some(j=>j.status==='complete')?'':'disabled'}>对比</button>${jobs.length>1?`<select class="row-take" aria-label="第 ${i+1} 句版本" data-take="${r.id}">${jobs.map((j,k)=>`<option value="${j.id}" ${j.id===job?.id?'selected':''}>版本 ${jobs.length-k}${j.fill?' · 已回填':''}${j.status==='complete'?'':' · '+({failed:'失败',running:'生成中',queued:'排队',cancelled:'取消',interrupted:'中断'}[j.status]||j.status)}</option>`).join('')}</select>`:''}<button class="row-action" data-record="${r.id}" title="录一段表演，只用于本句">${icon('mic')}录表演</button><button class="row-action" data-generate="${r.id}" title="生成本句 · ⌘/Ctrl + Enter" ${['running','queued'].includes(job?.status)?'disabled':''}>${job?.submissionPending&&!job.remoteTaskId&&!job.generatedFile&&['failed','cancelled','interrupted'].includes(job.status)?'核对任务':resumable?'继续取回':job?.status==='complete'?'重新生成':'生成本句'}</button><span class="timing ${job?.timing||''}">${timing}</span></div>${priorVoiceNotice(job,{...p,...(r.performance?.enabled?{performanceFile:r.performance.file}:{})})}${performanceLine(r,p)}${job?.error||job?.fillError||job?.fill?.warning?`<p class="${job.fillError||job.error?'row-error':'row-warning'}">${esc(job.fillError||job.error||job.fill?.warning)}${job.fillError&&job.status==='complete'?` <button class="text-button" data-file="${job.id}">取出声音</button>`:''}</p>`:''}${job?.fillFitFailed?`<button class="text-button" data-fill-full="${job.id}">改用完整声音回填</button>`:''}${stale?'<p class="row-warning">已修改台词或声音，生成新版本后回填。旧声音仍可试听。</p>':''}<details class="row-override"><summary>本句设置 ${Object.keys(r.overrides||{}).length?'· 已单独设置':''}</summary><div class="row-extra-actions"><button class="text-button row-file" data-file="${job?.id||''}" ${job?.status==='complete'?'':'disabled'} title="${esc(job?.file||'生成后可查看文件')}">文件位置</button></div><div class="override-grid"><label class="field"><span>本句音色 ID（平台音色）</span><input data-voice-override="${r.id}" value="${esc(r.overrides?.voiceId||'')}" placeholder="跟随上方音色"></label><label class="field"><span>参考原声情绪</span><select data-emotion-override="${r.id}" ${canEmotion?'':'disabled'}><option value="inherit" ${r.overrides?.preserveEmotion===undefined?'selected':''}>跟随上方设置</option><option value="true" ${r.overrides?.preserveEmotion===true?'selected':''}>开启</option><option value="false" ${r.overrides?.preserveEmotion===false?'selected':''}>关闭</option></select></label><button class="text-button" data-reset-row="${r.id}">恢复跟随上方设置</button></div></details></article>`;
    return {id:r.id,heading,html};
  }).filter(Boolean);
  // 后台批次可逐句完成。未变的行继续持有焦点、选择和原生菜单。
  const sameOrder=rendered.length===previousRows.length&&container.dataset.filter===(activeClipId||'')&&
    rendered.every((row,i)=>row.id===previousRows[i].id&&row.heading===previousRows[i].heading);
  if(sameOrder){
    for(const [i,row] of rendered.entries()){
      if(row.html===previousRows[i].html)continue;
      const old=container.querySelector('[data-row="'+CSS.escape(row.id)+'"]');
      old.outerHTML=row.html;
    }
  }else container.innerHTML=back+rendered.map(row=>row.heading+row.html).join('');
  previousRows=rendered;container.dataset.filter=activeClipId||'';
  for(const el of $('rows').querySelectorAll('.row-override'))el.open=expandedOverrides.has(el.closest('[data-row]').dataset.row);
  syncPlayback();
}
let timelineStamp;
function renderTimeline(){
  const rows=session()?.rows||[],strip=$('mini-timeline');
  const stamp=JSON.stringify(rows.map(r=>[r.binding.timelineId,r.binding.timelineName,r.binding.start,r.binding.end,r.binding.fps,r.offset,r.frames,r.kind,r.eventType,r.text]));
  if(stamp===timelineStamp)return;
  timelineStamp=stamp;strip.replaceChildren();
  if(!rows.length){$('timeline-duration').textContent='';strip.classList.remove('multi');return;}
  const groups=new Map();for(const r of rows){const id=r.binding.timelineId||'current';if(!groups.has(id))groups.set(id,[]);groups.get(id).push(r);}
  strip.classList.toggle('multi',groups.size>1);let duration=0;
  for(const group of groups.values()){
    const start=Math.min(...group.map(r=>r.binding.start)),end=Math.max(...group.map(r=>r.binding.end)),span=end-start;
    const lane=groups.size>1?document.createElement('div'):strip;if(groups.size>1){lane.className='timeline-lane';lane.title=group[0].binding.timelineName||'';strip.append(lane);}
    for(const r of group){const e=document.createElement('i');e.className='region';e.style.left=(r.binding.start+r.offset-start)/span*100+'%';e.style.width=r.frames/span*100+'%';e.title=r.kind==='performance'?eventNames[r.eventType]:r.text;lane.append(e);}
    duration+=span*group[0].binding.fps.d/group[0].binding.fps.n;
  }
  $('timeline-duration').textContent=groups.size>1?groups.size+' 条时间线':duration.toFixed(1)+' s';
}
function renderProviderStatus(){const p=$('provider').value,saved=state.credentials[p];$('provider-status').textContent=saved?'● 已配置':'配置 API →';$('provider-status').classList.toggle('missing',!saved);
  // 直接换声始终使用录音表演，不能显示一个实际上不起作用的关闭开关。
  const follows=['runninghub','eleven'].includes(p),convert=p==='runninghub'&&$('model').value==='convert';
  $('emotion').disabled=!follows||convert;
  $('emotion-original').hidden=follows;
  const help=convert?'已固定跟随录音表演；修改台词请选“原音色改台词”':follows?'上方为默认设置；每句实际状态见句子标注，可单独应用情绪到所选':'当前引擎未接入原录音情绪跟随，可点“用原音色跟随”切换 RunningHub';
  $('emotion').title=help;document.querySelector('.switch-line').title=help;
  if(p==='runninghub'){$('emotion-note').textContent=convert?'整段跟随录音表演 · 不改词':$('voice-mode').value==='original'?'每句使用自己的原声 · 可修改新词':'参考音色与原声表演分别使用';if(convert)$('emotion').setAttribute('aria-checked','true');}
  else $('emotion-note').textContent=p==='eleven'?'情绪换声需保留原台词':p==='volc'?'文字情绪／样音风格，不跟随原录音':'当前引擎未接入原录音情绪跟随';
}
async function refreshContext(){
  try{
    const next=await request('context');
    if(next.noTimeline){
      context=null;timelineSelection=[];$('track').replaceChildren(new Option('全部音轨',''));
      $('timelines-open').textContent='当前时间线';$('head').textContent='--:--:--:--';
      $('connection').className='connection online';$('connection').innerHTML='<i></i>达芬奇已连接';
      $('project-name').textContent='暂无活动时间线';$('timeline-name').textContent='打开时间线后点刷新';return;
    }
    context=next;$('project-name').textContent=context.project;$('timeline-name').textContent=context.timeline;$('head').textContent=context.timecode;
    if(timelineSelection.length&&!timelineSelection.some(t=>t.projectId===context.projectId)){timelineSelection=[];$('timelines-open').textContent='当前时间线';}const prev=$('track').value;$('track').innerHTML='<option value="">全部音轨</option>'+context.tracks.map(t=>`<option value="${t.index}">A${t.index} · ${esc(t.name)} (${t.count})</option>`).join('');$('track').value=prev;
    $('connection').className='connection online';$('connection').innerHTML='<i></i>'+esc(demo?'界面预览':'达芬奇已连接');
  }catch(e){context=null;$('head').textContent='--:--:--:--';$('connection').className='connection offline';$('connection').innerHTML='<i></i>等待达芬奇连接';$('project-name').textContent='未连接达芬奇';$('timeline-name').textContent='从工作区菜单打开插件';throw e;}}
async function changeSource(fn){
  if(sourceBusy)return;
  sourceBusy=true;
  try{
    // 先保存输入再重绘；否则点击侧栏导致失焦时，尚未保存的文字可能被旧状态盖掉。
    await flushEdits();render();await fn();
  }finally{sourceBusy=false;render();}
}
async function setWorkspaceExpanded(expanded){
  if(layoutBusy||expanded===workspaceExpanded)return;
  layoutBusy=true;
  try{
    await flushEdits();
    await request('setWorkspaceExpanded',{expanded});
    if(!expanded){playRequest++;$('audio').pause();}
    workspaceExpanded=expanded;render();
  }finally{layoutBusy=false;render();}
}
bind('workspace-toggle',()=>setWorkspaceExpanded(!workspaceExpanded));
async function activateSession(id,{resetVoice=false}={}){
  if(id&&!state.sessions.some(s=>s.id===id&&!s.deletedAt))throw Error('找不到该历史批次，请重新打开');
  playRequest++;$('audio').pause();activeAudioKey='';
  sessionId=id;activeClipId=null;selectionAnchor=null;
  if(resetVoice)await useOriginalVoice();
  // 整段表演没有可合成的新词，主动恢复此类历史时仍使用音频换声。
  if(selected().length&&selected().every(r=>r.kind==='performance')){
    $('provider').value='runninghub';await changeProvider();$('model').value='convert';$('voice-mode').value='reference';syncVoiceMode();
  }
  await setWorkspaceExpanded(!!session()?.clips.length);render();
}
function syncSourceScope(){const track=$('track').value;$('add-playhead').textContent='＋ 播放头 · '+(track?'A'+track:'全部音轨');}
$('track').addEventListener('change',syncSourceScope);
async function scan(forceMode){
  return changeSource(async()=>{
    const scanMode=typeof forceMode==='string'?forceMode:mode;
    const color=scanMode==='playhead'?'':$('color-filter').value;
    const payload={mode:scanMode,timelineIds:scanMode==='track'?timelineSelection.map(t=>t.id):[],color,trackIndex:$('track').value?Number($('track').value):undefined};
    // 指定颜色代表新的处理范围，省略追加 ID，让后台另建批次，旧版本留在历史里。
    if(!color&&session()?.context.projectId&&session().context.projectId===context?.projectId)payload.appendSessionId=sessionId;
    const previousId=sessionId,s=await request('scan',payload);
    // 读取成功才切换；空颜色结果或读取错误不能清空当前工作。
    if(demo)state.sessions=[s,...state.sessions.filter(x=>x.id!==s.id)];else state=await request('state');
    await activateSession(s.id,{resetVoice:!!previousId&&s.id!==previousId});
    mode=scanMode;document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode));
    $('source-caption').textContent=mode==='track'?'读取所选音轨的声音片段':'读取播放头所在的声音片段';
    toast(color?`已导入 ${s.clips.length} 个片段 · 旧批次保留在历史里`:`已读取 ${s.clips.length} 个片段，可以开始分析。`);
  });
}
bind('scan',()=>scan($('color-filter').value?'track':mode));
$('color-filter').onchange=()=>{
  const filtered=!!$('color-filter').value;$('scan').textContent=filtered?'按颜色导入':'添加';
  $('scan').title=filtered?'建立新批次，旧配音保留在历史里':'添加到当前批次';
};
bind('add-playhead',()=>scan('playhead'));bind('refresh-context',refreshContext);
document.querySelectorAll('[data-mode]').forEach(button=>button.onclick=()=>{mode=button.dataset.mode;document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b===button));syncSourceScope();$('source-caption').textContent=mode==='track'?'读取这一轨的全部片段，统一角色声音':'读取播放头所在的声音片段';});
$('sessions').onclick=e=>{const b=e.target.closest('[data-session]');if(b)action(()=>changeSource(()=>activateSession(b.dataset.session,{resetVoice:sessionId!==b.dataset.session})));};
$('clip-errors').onclick=e=>{const b=e.target.closest('[data-retry-clip]');if(b)action(()=>request('analyze',{sessionId,clipIds:[b.dataset.retryClip]}),b);};
bind('analyze',()=>request('analyze',{sessionId}));
bind('prepare-open',()=>{const ids=(session()?.clips||[]).filter(c=>c.selected!==false).map(c=>c.id);if(!ids.length)throw Error('请先添加并选择声音片段');const targetSession=sessionId;simple('整段换声',`<p>读取所选 ${ids.length} 个片段，不识别、不切句。</p><label class="field"><span>声音类型</span><select id="prepare-type">${Object.entries(eventNames).map(([v,n])=>`<option value="${v}">${n}</option>`).join('')}</select></label><small>每段最多 2 分钟。原台词与原声保留。</small>`,async()=>{await request('preparePerformance',{sessionId:targetSession,clipIds:ids,eventType:$('prepare-type').value});$('provider').value='runninghub';await changeProvider();$('model').value='convert';$('voice-mode').value='reference';$('emotion').setAttribute('aria-checked','true');syncVoiceMode();toast('正在读取整段表演；选择角色参考音色后生成。');},'读取整段','仅在点击生成时上传声音。');});
$('rows').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  action(async()=>{
    if(b.hasAttribute('data-analyze'))return request('analyze',{sessionId});
    if(b.hasAttribute('data-show-all')){activeClipId=null;render();return;}
    const rowId=b.dataset.rowid||b.dataset.generate||b.dataset.reference||b.dataset.compare||b.dataset.resetRow||b.dataset.record||b.dataset.performancePlay||b.dataset.performanceOriginal||b.dataset.performanceFile;
    const r=session()?.rows.find(r=>r.id===rowId);
    if(b.dataset.fillFull){const results=await request('fill',{jobIds:[b.dataset.fillFull],fit:false});if(!results[0]?.ok)throw Error(results[0]?.error||'回填失败');toast('已完整回填，未重新生成；请对画面检查时长。');return;}
    if(b.dataset.listen)return play(b.dataset.listen==='new'?{jobId:jobFor(r)?.id}:{sessionId,rowId},b.dataset.listen==='new'?'新声':'原声');
    if(b.dataset.record){await flushEdits();const latest=session().rows.find(x=>x.id===rowId);return performanceRecorder.open({...latest,sessionId,voiceLabel:referenceLabel(latest)});}
    if(b.dataset.performanceFile)return request('revealPerformance',{sessionId,rowId});
    if(b.dataset.performancePlay)return play({sessionId,rowId,performance:true},'表演录音');
    if(b.dataset.performanceOriginal){await flushEdits();if(r.kind==='performance')return openReferencePicker(rowId);return request('updateRow',{sessionId,rowId,overrides:{...r.overrides,provider:'runninghub',model:r.kind==='performance'?'convert':'indextts2',voiceMode:r.kind==='performance'?'reference':'original',referenceRoleId:'',voiceId:'',speed:1,preserveEmotion:true}});}
    if(b.dataset.reference)return openReferencePicker(rowId);
    if(b.dataset.compare)return openComparison(rowId);
    if(b.dataset.file)return request('revealOutput',{jobId:b.dataset.file});
    if(b.dataset.resetRow)return request('updateRow',{sessionId,rowId,overrides:{}});
    if(b.dataset.generate){await flushEdits();validateTexts([session().rows.find(x=>x.id===rowId)]);const job=jobFor(r);if((job?.remoteTaskId||job?.generatedFile)&&!job.remoteTerminal&&['failed','cancelled','interrupted'].includes(job.status))return request('resumeJob',{jobId:job.id});takeChoice.delete(rowId);return submitGeneration({sessionId,rowIds:[rowId],options:options(),force:job?.status==='complete'});}
  },b);
});
$('rows').addEventListener('change',e=>action(async()=>{
  const el=e.target;if(el.dataset.eventType)await request('updateRow',{sessionId,rowId:el.dataset.eventType,eventType:el.value});if(el.dataset.performanceEnabled){const row=session().rows.find(r=>r.id===el.dataset.performanceEnabled);await request('setPerformance',{sessionId,rowId:row.id,performanceId:row.performance.id,enabled:el.checked});}
  if(el.dataset.select)await request('updateRow',{sessionId,rowId:el.dataset.select,selected:el.checked});
  if(el.dataset.text)await request('updateRow',{sessionId,rowId:el.dataset.text,text:el.value});
  if(el.dataset.take){takeChoice.set(el.dataset.take,el.value);await request('selectTake',{sessionId,rowId:el.dataset.take,jobId:el.value});renderRows();}
  const rowId=el.dataset.voiceOverride||el.dataset.emotionOverride;
  if(rowId){const r=session().rows.find(r=>r.id===rowId),overrides={...r.overrides};if(el.dataset.voiceOverride){if(el.value.trim())overrides.voiceId=el.value.trim();else delete overrides.voiceId;}if(el.dataset.emotionOverride){if(el.value==='inherit')delete overrides.preserveEmotion;else overrides.preserveEmotion=el.value==='true';}await request('updateRow',{sessionId,rowId,overrides});}
}));
// 保留按下鼠标的按钮直到 click 完成，避免输入失焦保存触发重绘而吞掉点击。
$('rows').addEventListener('pointerdown',()=>{rowInteraction=true;});
document.addEventListener('pointerup',()=>setTimeout(()=>{if(rowInteraction){rowInteraction=false;if(!isEditingRow())renderRows();}},200));
$('rows').addEventListener('focusout',()=>setTimeout(()=>{if(!rowInteraction&&!isEditingRow())renderRows();},150));
$('select-all').onchange=()=>action(async()=>{const checked=$('select-all').checked;await request('selectRows',{sessionId,rowIds:visibleRows().map(r=>r.id),selected:checked});});
bind('select-visible',()=>request('selectRows',{sessionId,rowIds:visibleRows().map(r=>r.id),selected:true,replace:true}));
bind('retry-storage',async()=>{await request('retryStorage');toast('已保存，未重新提交任务。若脚本连接中断，请从达芬奇脚本菜单重开。');});
bind('export-recovery',async()=>{const result=await request('exportRecovery');if(result?.saved)toast('恢复副本已导出，不含 API Key。');});
async function submitGeneration(payload){
  const uncertain=state.jobs.filter(j=>j.sessionId===payload.sessionId&&payload.rowIds.includes(j.rowId)&&j.submissionPending&&!j.remoteTaskId&&!j.generatedFile&&!j.uncertaintyAcknowledged&&['failed','cancelled','interrupted'].includes(j.status));
  if(uncertain.length){simple('先核对云端任务',`<p>${uncertain.length} 项请求没有取得明确结果，可能已经产生用量。</p><p>请先在平台任务列表核对。继续会创建新版本，可能再次计费。</p>`,async()=>{await request('generate',{...payload,acknowledgeUncertain:uncertain.map(j=>j.id)});toast('已按确认创建新版本。');},'已核对，创建新版本','关闭窗口不会重新提交。');return false;}
  return request('generate',payload);
}
function validateTexts(rows){
  const empty=rows.find(r=>r.kind!=='performance'&&!r.text.trim());if(!empty)return;
  activeClipId=empty.clipId;render();const input=document.querySelector(`[data-text="${empty.id}"]`);input?.focus();input?.scrollIntoView({block:'center'});
  throw Error('有空台词，已定位；补上文字或取消勾选后再生成。');
}
async function generate(first=false,failed=false,force=false){
  await flushEdits();const rows=selected().filter(r=>!failed||['failed','cancelled','interrupted'].includes(jobFor(r)?.status));const ids=(first?rows.slice(0,1):rows).map(r=>r.id);if(!ids.length)throw Error('没有符合条件的句子');validateTexts(first?rows.slice(0,1):rows);
  const resume=failed?rows.filter(r=>(jobFor(r)?.remoteTaskId||jobFor(r)?.generatedFile)&&!jobFor(r)?.remoteTerminal):[];for(const r of resume)await request('resumeJob',{jobId:jobFor(r).id});
  const remaining=ids.filter(id=>!resume.some(r=>r.id===id));for(const id of remaining)takeChoice.delete(id);
  // 引擎会复用相同参数的结果；按返回任务判断反馈，不能把防重命中说成再次提交。
  const before=new Set(state.jobs.map(j=>j.id)),jobs=remaining.length?await submitGeneration({sessionId,rowIds:remaining,options:options(),force:failed||force}):[];if(jobs===false)return;
  const created=jobs.filter(j=>!before.has(j.id)).length,reused=jobs.filter(j=>before.has(j.id)&&j.status==='complete').length,active=jobs.filter(j=>before.has(j.id)&&['running','queued'].includes(j.status)).length,parts=[];
  if(created)parts.push(first?'已提交首句试听':`已提交 ${created} 句配音`);if(reused)parts.push(`已复用 ${reused} 句已有声音`);if(active)parts.push(`${active} 句已在生成，未重复提交`);if(resume.length)parts.push(`继续取回 ${resume.length} 句`);
  toast((parts.join('；')||'所选任务已处理')+'。'+(first?'点击“新声”试听。':''));
}
bind('regenerate',()=>generate(false,false,true));bind('audition',()=>generate(true));bind('generate',()=>generate());bind('retry-failed',()=>generate(false,true));bind('cancel',()=>request('cancel'));
bind('fill',async()=>{
  await flushEdits();const jobIds=selected().filter(r=>jobFor(r)?.status==='complete'&&jobFor(r).revision===r.revision).map(r=>jobFor(r).id);
  const results=await request('fill',{jobIds,fit:$('fit').value==='fit'}),failed=results.filter(r=>!r.ok),duplicate=results.filter(r=>r.ok&&r.duplicate).length,added=results.length-failed.length-duplicate;
  const parts=[];if(added)parts.push(failed.length?`${added} 句回填成功`:`已回填 ${added} 句`);if(duplicate)parts.push(`${duplicate} 句已在时间线，未重复插入`);if(failed.length)parts.push(`${failed.length} 句失败`);
  const details=results.map(r=>{const j=state.jobs.find(j=>j.id===r.id);return r.ok?`${j?.binding?.timelineName||'时间线'}${r.trackIndex?' · A'+r.trackIndex:''}：${r.duplicate?'已存在':'已回填'}${r.warning?' · '+r.warning:''}`:`失败：${r.error||'原因未知'}`;}).join('\n');
  toast(parts.join('，')+(failed.length?'，请查看句子下方提示。':'，原声音保留。'),!!failed.length,details);
});
for(const [button,muted] of [['mute',true],['restore',false]])bind(button,async()=>{if(!sessionId)throw Error('请先读取声音');const clipIds=session().clips.filter(c=>c.selected!==false).map(c=>c.id);const result=await request('mute',{sessionId,muted,clipIds});const errors=result.filter(x=>x.error),done=result.filter(x=>!x.error&&!x.skipped).length;toast(errors.length?errors.map(x=>x.error).join('；'):(muted?'已静音':'已恢复')+`所选 ${done} 段原声`,!!errors.length);});
async function play(p,label){const key=p.performance?'performance:'+(p.jobId||p.rowId):p.jobId?'job:'+p.jobId:p.roleId?'role:'+p.roleId:p.clipId?'clip:'+p.sessionId+':'+p.clipId:'row:'+p.rowId;
  const ticket=++playRequest;
  if(activeAudioKey===key&&!$('audio').paused){$('audio').pause();return;}
  const url=await request('audio',p);
  // 快速切换试听时只响应最后一次选择，防止较慢的旧请求抢回播放器。
  if(ticket!==playRequest)return;
  $('audio').pause();activeAudioKey=key;$('audio').src=url;$('audio').setAttribute('aria-label',label);
  try{await $('audio').play();}catch(e){if(ticket===playRequest)throw e;return;}if(ticket!==playRequest)return;syncPlayback();
}
async function changeProvider(reset=true){const p=$('provider').value;
  if(reset){currentRole=currentRole?.reference?{...currentRole,options:{provider:p,voiceId:'',model:models[p],speed:1}}:null;$('emotion').setAttribute('aria-checked','false');}
  const rh=p==='runninghub';
  $('model').innerHTML=rh?'<option value="indextts2">音色克隆 V1 · 改词配音</option><option value="advanced">进阶克隆 · 试验</option><option value="convert">音色转换 · 原词换声</option>':`<option value="${models[p]}">${models[p]}</option>`;
  if(reset||!$('model').value)$('model').value=models[p];
  if(rh&&$('voice-mode').value==='preset')$('voice-mode').value='original';
  if(!rh)$('voice-mode').value='preset';
  $('emotion-help').hidden=p!=='volc';syncVolcEmotion();
  $('resource-field').hidden=p!=='volc';$('minimax-emotion-field').hidden=p!=='minimax';$('speed-field').hidden=rh;if(rh){$('speed').value=1;$('speed').oninput();}
  // 引擎和模型统一放在声音设置中，避免切换厂商时控件跳回主界面。
  document.querySelector('.advanced-grid').append($('model-field'));
  $('clone-voice').hidden=rh;renderProviderStatus();
  voices=p==='volc'?[{id:'zh_female_vv_uranus_bigtts',name:'Vivi · 自然女声'}]:[];renderVoices();if(reset&&currentRole?.reference&&!rh){$('voice-select').value='custom';$('voice-id').value='';$('clone-voice').disabled=false;voiceChanged();}syncVoiceMode();
}
function syncVoiceMode(){
  const rh=$('provider').value==='runninghub',mode=$('voice-mode').value;
  $('editor-eleven-library').hidden=$('provider').value!=='eleven';document.querySelector('.preset-voice').hidden=rh;$('pick-reference').hidden=!rh;
  if(rh)$('voice-name').textContent=mode==='original'?'原句音色 · 点击更换':roleLabel(currentRole)||'从时间线拾取音色';
  renderProviderStatus();renderClips();renderRows();
}
function renderVoices(value){$('voice-select').innerHTML=voices.map(v=>`<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('')+'<option value="custom">输入音色 ID…</option>';
  if(value){if(voices.some(v=>v.id===value))$('voice-select').value=value;else{$('voice-select').value='custom';$('voice-id').value=value;}}
  if(!voices.length)$('voice-select').value='custom';voiceChanged();}
function voiceChanged(){$('voice-id-field').hidden=$('provider').value==='runninghub'||$('voice-select').value!=='custom';if(!$('voice-id-field').hidden)$('voice-more').open=true;$('voice-name').textContent=roleLabel(currentRole)||voices.find(v=>v.id===$('voice-select').value)?.name||'自定义角色声音';}
$('model').onchange=()=>{renderProviderStatus();renderRows();};
$('provider').onchange=()=>action(()=>changeProvider());$('voice-select').onchange=()=>{voiceChanged();renderClips();renderRows();};
bind('editor-eleven-library',async()=>{await request('openElevenVoices');toast('已打开音色库。官网菜单可复制 Voice ID。');});
bind('refresh-voices',async()=>{const v=options().voiceId;voices=await request('voices',{provider:$('provider').value});renderVoices(v);toast(`已读取 ${voices.length} 个音色。`);});
$('emotion').onclick=()=>{$('emotion').setAttribute('aria-checked',$('emotion').getAttribute('aria-checked')==='true'?'false':'true');renderRows();};
bind('apply-emotion',async()=>{await flushEdits();const result=await request('applyEmotion',{sessionId,rowIds:selected().map(r=>r.id),preserveEmotion:options().preserveEmotion,options:options()});toast(`已更新 ${result.count} 项情绪设置，角色音色不变。`);});
// “原音色改词”必须回到文字合成工作流；不能沿用整段转换，否则新词不会生效。
async function useOriginalVoice(preserveEmotion=false){
  $('provider').value='runninghub';await changeProvider();currentRole=null;
  $('voice-mode').value='original';$('model').value='indextts2';$('reference-info').hidden=true;
  $('emotion').setAttribute('aria-checked',String(preserveEmotion));syncVoiceMode();
}
bind('emotion-original',async()=>{await useOriginalVoice(true);toast('已切换 RunningHub：原音色改台词，并参考原声情绪。');});
$('speed').oninput=()=>$('speed-output').textContent=Number($('speed').value).toFixed(2)+'×';
async function importReference(file){const role=await request('importReference',file?{file}:{});if(role){role.options={...role.options,provider:'runninghub',model:'indextts2',voiceMode:'reference',referenceRoleId:role.id};currentRole=role;await applyRole(role);toast('样音已保存，生成配音时使用这份参考音色。');}}
$('drop-zone').onclick=()=>action(()=>importReference());$('drop-zone').onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();action(()=>importReference());}};
for(const event of ['dragenter','dragover'])$('drop-zone').addEventListener(event,e=>{e.preventDefault();$('drop-zone').classList.add('drag');});
for(const event of ['dragleave','drop'])$('drop-zone').addEventListener(event,e=>{e.preventDefault();$('drop-zone').classList.remove('drag');});
$('drop-zone').addEventListener('drop',e=>{e.stopPropagation();sampleDrop.classList.remove('drag');return action(async()=>{const file=e.dataTransfer.files[0];if(!file)throw Error('请拖入声音文件');if(demo)throw Error('请在达芬奇插件中导入样音');await importReference(window.ez.filePath(file));});});
async function applyRole(role){if(selected().some(r=>r.kind==='performance')&&['runninghub','eleven'].includes(role.options.provider))role={...role,options:{...role.options,...(role.options.provider==='runninghub'?{model:'convert',voiceMode:'reference',referenceRoleId:role.id}:{}),preserveEmotion:true,speed:1}};currentRole=role;$('provider').value=role.options.provider;await changeProvider(false);const p=role.options;renderVoices(p.voiceId);$('model').value=p.model||models[p.provider];$('speed').value=p.speed||1;$('speed').oninput();$('instruction').value=p.instruction||'';$('resource').value=p.resource||'seed-tts-2.0';$('tone-fidelity').value=p.toneFidelity?'true':'false';syncVolcEmotion();$('emotion').setAttribute('aria-checked',['runninghub','eleven'].includes(p.provider)&&!!p.preserveEmotion?'true':'false');$('voice-mode').value=p.voiceMode||(p.provider==='runninghub'?'reference':'preset');$('voice-name').textContent=role.name;
  $('reference-info').hidden=!role.reference;if(role.reference){$('reference-info').innerHTML=`${icon('volume')}<button class="text-button" id="reference-play" aria-pressed="false">${esc(role.reference.name)} · ${role.reference.duration.toFixed(1)}s</button>`;$('reference-play').onclick=()=>action(()=>play({roleId:role.id},role.name));}$('clone-voice').disabled=!role.reference;syncVoiceMode();}
$('role-list').onclick=e=>{const b=e.target.closest('[data-role]');if(b)action(()=>applyRole(state.roles.find(r=>r.id===b.dataset.role)));};
function simple(title,body,submit,label='确定',hint=''){$('simple-body').onclick=null;$('simple-title').textContent=title;$('simple-body').innerHTML=body;$('simple-submit').textContent=label;$('simple-submit').classList.toggle('save-action',label.includes('保存'));$('simple-submit').disabled=false;$('simple-hint').textContent=hint;$('simple-submit').onclick=e=>action(async()=>{await submit();$('simple-dialog').close();},e.currentTarget);$('simple-dialog').showModal();}
bind('timelines-open',async()=>{const items=await request('timelines');const ids=timelineSelection.length?timelineSelection.map(t=>t.id):items.filter(t=>t.current).map(t=>t.id);simple('选择时间线',`<div class="timeline-choices">${items.map(t=>`<label><input type="checkbox" data-timeline-id="${esc(t.id)}" ${ids.includes(t.id)?'checked':''}><span>${esc(t.name)}</span><small>${t.audioTracks} 条音轨</small></label>`).join('')}</div>`,async()=>{const selectedIds=[...$('simple-body').querySelectorAll('[data-timeline-id]:checked')].map(x=>x.dataset.timelineId);if(!selectedIds.length)throw Error('至少选择一条时间线');timelineSelection=items.filter(t=>selectedIds.includes(t.id)).map(t=>({...t,projectId:context.projectId}));$('timelines-open').textContent=timelineSelection.length===1?timelineSelection[0].name:`${timelineSelection.length} 条时间线`;mode='track';document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode));},'使用所选');});
bind('save-role',()=>simple('保存角色声音',`<label class="field"><span>角色名称</span><input id="role-name-input" placeholder="例如：林舟 · 青年" value="${esc(currentRole?.name||'')}"></label>`,async()=>{const r=await request('saveRole',{id:currentRole?.id,name:$('role-name-input').value,options:options(),referenceId:currentRole?.id});currentRole=r;$('voice-name').textContent=r.name;toast('角色声音已保存。');},'保存角色'));
bind('clone-voice',()=>{if(!currentRole?.reference)throw Error('请先导入样音');const p=options();simple('创建角色音色',`<p>将「${esc(currentRole.reference.name)}」上传到 ${esc(providerNames[p.provider])} 创建音色。平台可能收取音色创建或首次合成费用。</p>${p.provider==='volc'?'<p>火山需先在控制台分配 S_ 音色槽位，并在右侧音色 ID 中填入。</p>':''}<label class="field"><span>样音台词（可选）</span><textarea id="reference-transcript" placeholder="帮助平台理解样音"></textarea></label>`,async()=>{const r=await request('cloneRole',{roleId:currentRole.id,options:p,name:currentRole.name,transcript:$('reference-transcript').value});await applyRole(r);toast('角色音色已创建。先试听一句确认效果。');},'上传并创建');});
const library=createLibraryManager({getState:()=>state,esc,summary:item=>sessionSummary(item),providerNames,
  request:async payload=>{await flushEdits();const result=await request('manageLibrary',payload);state=await request('state');
    if(sessionId&&!session())await activateSession(null);syncRoleName();render();return result;},
  open:async(kind,id)=>{if(kind==='sessions')await changeSource(()=>activateSession(id,{resetVoice:sessionId!==id}));else await applyRole(state.roles.find(r=>r.id===id));},notify:toast});
function syncRoleName(){const stored=state.roles.find(r=>r.id===currentRole?.id);if(stored){currentRole={...currentRole,name:stored.name,deletedAt:stored.deletedAt};$('voice-name').textContent=roleLabel(currentRole);}}
bind('library-open',async()=>{await flushEdits();library.open('roles');});
bind('history-manage',async()=>{await flushEdits();library.open('sessions');});
bind('translate-open',()=>simple('翻译所选台词',`<p>翻译 ${selected().filter(r=>r.kind!=='performance').length} 句台词；整段表演自动跳过。</p><label class="field"><span>目标语言</span><select id="target-language"><option>英语</option><option>中文</option><option>日语</option><option>韩语</option><option>法语</option><option>西班牙语</option></select></label>`,async()=>{await request('translate',{sessionId,rowIds:selected().map(r=>r.id),language:$('target-language').value});toast('翻译完成，可以继续修改台词。');},'翻译所选'));
const settingsNames={deepseek:'DeepSeek · 剧本',storage:'输出文件',runninghub:'RunningHub · 声音',asr:'火山 · 语音识别',translation:'豆包 · 台词翻译',volc:'火山 · 声音合成',minimax:'MiniMax',fish:'Fish Audio',eleven:'ElevenLabs'};
// 每个平台保存自己的测试结果。换页或关窗后，迟到的响应仍只属于发起请求的那一页。
const connectionChecks=new Map();
const connectionSettingFields={translation:'translationModel',runninghub:'runninghubSite',minimax:'minimaxRegion'};
function paintConnectionCheck(){
  const button=$('test-key'),result=$('test-result');
  $('save-settings').disabled=[...connectionChecks.values()].some(check=>check.phase==='pending');
  if(!button||!result)return;
  const check=connectionChecks.get(settingTab),busy=check?.phase==='pending';
  button.disabled=busy;button.classList.toggle('busy',busy);
  button.textContent=busy?'连接中':'保存并测试连接';
  for(const id of ['api-key-input','delete-key','translation-model-input','runninghub-site','minimax-region']){
    const field=$(id);if(field)field.disabled=busy;
  }
  result.dataset.phase=check?.phase||'idle';
  result.textContent=check?.message||result.dataset.hint;
}
async function testSettingsConnection(){
  const provider=settingTab;
  if(connectionChecks.get(provider)?.phase==='pending')return;
  captureDraft();
  const key=draftKeys[provider]?.trim(),field=connectionSettingFields[provider];
  const settings=field&&draftSettings[field]!==state.settings[field]?{[field]:draftSettings[field]}:{};
  const check={phase:'pending',message:'正在测试连接…'};
  connectionChecks.set(provider,check);paintConnectionCheck();
  let timer;
  async function run(){
    if(key||Object.keys(settings).length){
      state=await request('configure',{keys:key?{[provider]:key}:{},...settings});
      // 保存中若窗口已关闭或测试已超时，不把后来输入的草稿覆盖掉。
      if(check.phase!=='pending'||connectionChecks.get(provider)!==check)return;
      delete draftKeys[provider];
      if(field)delete draftSettings[field];
      if(settingTab===provider&&$('settings-dialog').open)renderSettings();
      renderProviderStatus();
    }
    const response=await request('testConnection',{provider});
    if(!response?.message)throw Error('未收到连接测试结果，请重试。');
    return response.message;
  }
  try{
    // 只读探测另设界面截止时间，覆盖保存或进程间通信卡住的情况。收费操作不自动重试。
    const task=run();
    check.message=provider==='eleven'?await Promise.race([task,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('测试超时，插件尚未收到结果。请稍后重试。')),20000);
    })]):await task;
    check.phase='success';
  }catch(error){check.phase='error';check.message=error.message;}
  finally{clearTimeout(timer);paintConnectionCheck();}
}
function captureDraft(){const key=$('api-key-input');if(key)draftKeys[settingTab]=key.value;const model=$('translation-model-input');if(model)draftSettings.translationModel=model.value;const region=$('minimax-region');if(region)draftSettings.minimaxRegion=region.value;const site=$('runninghub-site');if(site)draftSettings.runninghubSite=site.value;}
function renderSettings(){
  const groups=[['剧本与配音',['deepseek','eleven','runninghub','volc','minimax','fish']],['识别与翻译',['asr','translation']],['本机',['storage']]];
  $('settings-tabs').innerHTML=groups.map(([label,ids])=>'<div class="settings-group" role="group" aria-label="'+label+'"><b>'+label+'</b>'+ids.map(k=>{
    const saved=!!state.credentials[k];
    const status=k==='storage'?'':saved?'已保存密钥':'尚未配置';
    return '<button type="button" data-setting="'+k+'" aria-current="'+(settingTab===k?'true':'false')+'" title="'+settingsNames[k]+(status?' · '+status:'')+'" class="'+(settingTab===k?'active':'')+'">'+settingsNames[k]+(status?'<i aria-label="'+status+'" class="dot '+(saved?'saved':'')+'"></i>':'')+'</button>';
  }).join('')+'</div>').join('');
  if(settingTab==='storage'){renderOutputSettings();paintConnectionCheck();return;}
  const descriptions={deepseek:'按场分析剧本，提取角色、原台词和表演提示。',runninghub:'原音色改词、参考原声情绪、换音色。仅声音工作流。',asr:'用于识别原声台词，支持 API Key 单项配置。',translation:'用于台词翻译。模型名称可以自行更换。',volc:'配音凭据与识别凭据分别设置，以平台实际权限为准。',minimax:'请按购买密钥的平台选择国内或国际站。',fish:'用于 Fish Audio 配音与角色音色。',eleven:'粘贴创建时显示的完整 API Key（sk_ 开头）。'};
  $('settings-fields').innerHTML=`<h3>${settingsNames[settingTab]}</h3><p>${descriptions[settingTab]}</p><label class="field"><span>API Key<button id="open-provider-key" type="button" aria-label="获取密钥" class="text-button api-key-link" title="在浏览器打开官方密钥页面">获取密钥 ↗</button></span><div class="key-input"><input id="api-key-input" type="password" aria-label="API Key" autocomplete="off" spellcheck="false" placeholder="${state.credentials[settingTab]?'已保存 · 输入新密钥可替换':'粘贴你的 API Key'}" value="${esc(draftKeys[settingTab]||'')}"><button id="show-key" type="button">显示</button></div></label><div class="saved-note">${state.credentials[settingTab]?'✓ 已保存在这台电脑':'尚未配置'}</div>${settingTab==='translation'?`<label class="field"><span>模型名称</span><input id="translation-model-input" value="${esc(draftSettings.translationModel||state.settings.translationModel||'doubao-seed-2-1-turbo-260628')}"></label>`:''}${settingTab==='minimax'?`<label class="field"><span>服务地区</span><select id="minimax-region"><option value="global">国际站 · minimax.io</option><option value="cn">国内站 · minimax.cn</option></select></label>`:''}${settingTab==='runninghub'?'<label class="field"><span>站点</span><select id="runninghub-site"><option value="cn">国内站 · runninghub.cn</option><option value="international">国际站 · runninghub.ai</option></select></label>':''}<div class="key-test"><button id="test-key" class="secondary save-action">保存并测试连接</button><button id="delete-key" class="text-button">清除此密钥</button></div><p id="test-result" class="help" role="status" aria-live="polite">${['asr','translation','volc'].includes(settingTab)?'连接测试会发出一次小规模真实请求，按平台规则计费。':['eleven','deepseek'].includes(settingTab)?'连接测试只读取可用模型。':settingTab==='runninghub'?'连接测试只查询账户；生成会上传原声和样音。':'先测试读取音色，生成权限可通过首句试听验证。'}</p>`;
  if($('runninghub-site'))$('runninghub-site').value=draftSettings.runninghubSite||state.settings.runninghubSite||'cn';
  if($('minimax-region'))$('minimax-region').value=draftSettings.minimaxRegion||state.settings.minimaxRegion||'global';
  $('open-provider-key').onclick=e=>action(()=>request('openProviderKey',{provider:settingTab,region:$('minimax-region')?.value||state.settings.minimaxRegion||'global',site:$('runninghub-site')?.value||state.settings.runninghubSite||'cn'}),e.currentTarget);
  $('show-key').onclick=()=>{const el=$('api-key-input');el.type=el.type==='password'?'text':'password';$('show-key').textContent=el.type==='password'?'显示':'隐藏';};
  $('test-result').dataset.hint=$('test-result').textContent;
  $('test-key').onclick=testSettingsConnection;
  for(const id of ['api-key-input','translation-model-input','minimax-region','runninghub-site']){
    const field=$(id);if(field)field.oninput=()=>{connectionChecks.delete(settingTab);paintConnectionCheck();};
  }
  $('delete-key').hidden=!state.credentials[settingTab];
  $('delete-key').onclick=event=>action(async()=>{
    const provider=settingTab;
    if(!window.confirm('清除这台电脑保存的 '+settingsNames[provider]+' 密钥？下次使用时需要重新填写。'))return;
    state=await request('configure',{keys:{[provider]:'__DELETE__'}});
    delete draftKeys[provider];connectionChecks.delete(provider);
    if(settingTab===provider&&$('settings-dialog').open)renderSettings();
    renderProviderStatus();toast('已清除此平台密钥。');
  },event.currentTarget);
  paintConnectionCheck();
}
async function saveSettings(close=true){captureDraft();const keys=Object.fromEntries(Object.entries(draftKeys).filter(([,v])=>v.trim()));state=await request('configure',{keys,...draftSettings});draftKeys={};draftSettings={};render();if(close){$('settings-dialog').close();toast('API 配置已保存。');}else renderSettings();}
$('provider-status').onclick=()=>{if(!state.credentials[$('provider').value]){settingTab=$('provider').value;$('settings-open').click();}};
bind('settings-open',()=>{draftKeys={};draftSettings={};renderSettings();$('settings-dialog').showModal();});
function selectSetting(id){
  captureDraft();settingTab=id;renderSettings();
  $('settings-tabs').querySelector('[aria-current=true]').focus({preventScroll:true});
}
$('settings-tabs').onclick=e=>{const button=e.target.closest('[data-setting]');if(button)selectSetting(button.dataset.setting);};
$('settings-tabs').onkeydown=e=>{
  const button=e.target.closest('[data-setting]');if(!button||!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
  e.preventDefault();const buttons=[...$('settings-tabs').querySelectorAll('[data-setting]')];
  const index=buttons.indexOf(button);
  let next=index+(e.key==='ArrowUp'?-1:1);
  if(e.key==='Home')next=0;if(e.key==='End')next=buttons.length-1;
  selectSetting(buttons[(next+buttons.length)%buttons.length].dataset.setting);
};
bind('save-settings',()=>saveSettings());
$('settings-dialog').addEventListener('close',()=>{draftKeys={};$('settings-fields').replaceChildren();});
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key===','){e.preventDefault();$('settings-open').click();}if(e.key==='Escape')$('audio').pause();});
async function flushEdits(){
  // 点击生成前先保存尚未失焦的输入，防止最后一次改词仍停留在界面中。
  const edits=[...$('rows').querySelectorAll('[data-text]')].map(el=>({id:el.dataset.text,text:el.value}));
  for(const edit of edits){const row=session()?.rows.find(r=>r.id===edit.id);if(row&&row.text!==edit.text)await request('updateRow',{sessionId,rowId:edit.id,text:edit.text});}
}
bind('new-session',()=>changeSource(()=>activateSession(null,{resetVoice:true})));
bind('source-cancel',()=>request('cancel'));
$('clips').onclick=e=>action(async()=>{
  const check=e.target.closest('[data-select-clip]');if(check)return request('selectClip',{sessionId,clipId:check.dataset.selectClip,selected:check.checked});
  const listen=e.target.closest('[data-listen-clip]');if(listen){const clip=session().clips.find(c=>c.id===listen.dataset.listenClip);return play({sessionId,clipId:clip.id},'完整原声 · '+clip.binding.name);}
  const clip=e.target.closest('[data-clip]');if(clip){await flushEdits();playRequest++;$('audio').pause();activeClipId=activeClipId===clip.dataset.clip?null:clip.dataset.clip;render();}
});
$('voice-mode').onchange=()=>action(async()=>{
  const mode=$('voice-mode').value;
  if(mode==='original')return useOriginalVoice($('emotion').getAttribute('aria-checked')==='true');
  if(mode==='preset'&&$('provider').value==='runninghub'){$('provider').value='volc';await changeProvider();}
  else if(mode!=='preset'&&$('provider').value!=='runninghub'){$('provider').value='runninghub';await changeProvider();$('voice-mode').value=mode;}
  syncVoiceMode();if(mode==='reference'&&!currentRole?.reference)await openReferencePicker();
});
bind('apply-voice',async()=>{await flushEdits();await request('applyVoice',{sessionId,rowIds:selected().map(r=>r.id),options:options()});toast('已将上方声音设置应用到所选句子。');});
bind('output-open',()=>request('openOutputFolder'));
function renderOutputSettings(){
  $('settings-fields').innerHTML=`<h3>声音输出目录</h3><div class="path-display">${esc(state.outputDirectory||'达芬奇插件中可选择输出目录')}</div><div class="key-test"><button id="choose-output" class="secondary">更换目录</button><button id="open-output" class="secondary">打开目录</button></div><p>只影响新生成的声音。已有结果保留在原位置，每句“文件位置”可直接找到。</p><button id="reset-output" class="text-button">恢复默认目录</button>`;
  $('choose-output').onclick=e=>action(async()=>{const next=await request('chooseOutputFolder');if(next){state=next;renderOutputSettings();}},e.currentTarget);
  $('open-output').onclick=e=>action(()=>request('openOutputFolder'),e.currentTarget);
  $('reset-output').onclick=e=>action(async()=>{state=await request('configure',{outputDirectory:''});renderOutputSettings();},e.currentTarget);
}
let pickerTimer=null,pickerLoading=false,pickerCapturing=false,pickerSignature='',pickerEpoch=0,pickerRequest=0,pickerSessionId=null;
function isPickerCurrent(epoch){return epoch===pickerEpoch&&$('simple-dialog').open&&!!$('reference-choices');}
async function bindReference(role,original=false,epoch=pickerEpoch){
  // 关闭选择窗后，晚到的导入结果只能保存到声音库，不能误改另一句或全局音色。
  if(!isPickerCurrent(epoch))return;
  const forClip=!!pickerClipId;
  if(forClip){
    if(sessionId!==pickerSessionId)throw Error('当前批次已改变，请重新选择音色');
    await request('setClipVoice',{sessionId:pickerSessionId,clipId:pickerClipId,voiceMode:original?'original':'reference',referenceRoleId:original?'':role.id});
  }else if(pickerTarget){
    const r=state.sessions.find(s=>s.id===pickerSessionId)?.rows.find(r=>r.id===pickerTarget);
    if(!r||sessionId!==pickerSessionId)throw Error('当前片段已改变，请重新选择音色');
    if(original&&r.kind==='performance')throw Error('整段换声需要选择目标角色音色');
    await request('updateRow',{sessionId:pickerSessionId,rowId:r.id,overrides:{...r.overrides,provider:'runninghub',model:r.kind==='performance'?'convert':original?'indextts2':['indextts2','advanced','convert'].includes(r.overrides?.model)?r.overrides.model:'indextts2',voiceMode:original?'original':'reference',referenceRoleId:original?'':role.id,voiceId:'',speed:1}});
  }else{
    const conversion=$('model').value==='convert',emotion=$('emotion').getAttribute('aria-checked');$('provider').value='runninghub';await changeProvider();
    currentRole=original?null:role;$('voice-mode').value=original?'original':'reference';syncVoiceMode();
    if(role)await applyRole({...role,options:{...role.options,provider:'runninghub',model:conversion?'convert':'indextts2',voiceMode:'reference',referenceRoleId:role.id,speed:1}});$('emotion').setAttribute('aria-checked',emotion);
  }
  if(!isPickerCurrent(epoch))return;
  $('simple-dialog').close();renderClips();renderRows();toast(forClip?'整段音色已设置 · 后续分析的台词也会沿用':original?'已使用原句音色，可直接修改新词。':'已选用参考音色。');
}
async function openReferencePicker(rowId=null,clipId=null){
  if($('simple-dialog').open)return;
  const sourceSession=sessionId;await flushEdits();
  if($('simple-dialog').open)return;
  if(sourceSession!==sessionId||clipId&&!session()?.clips.some(c=>c.id===clipId)||rowId&&!session()?.rows.some(r=>r.id===rowId))throw Error('当前片段已改变，请重新打开音色选择');
  playRequest++;$('audio').pause();pickerTarget=rowId;pickerClipId=clipId;pickerSessionId=sourceSession;pickerMode='timeline';pickerCapturing=false;pickerSignature='';
  const epoch=++pickerEpoch;
  const needsTarget=clipId?session().rows.some(r=>r.clipId===clipId&&r.kind==='performance'):rowId?session().rows.find(r=>r.id===rowId)?.kind==='performance':selected().some(r=>r.kind==='performance');
  simple(clipId?'设置整段音色':rowId?'选择本句音色':'选择参考音色',`<div class="picker-sources"><button data-picker-mode="timeline" class="active">${icon('film')}当前时间线</button><button id="picker-import">${icon('upload')}本地音频</button></div><div class="picker-secondary"><button id="picker-original" ${needsTarget?'hidden':''}>${clipId?'使用原片段音色':rowId?'使用该句原声':'每句使用自己的原声'}</button><div class="picker-tabs"><button data-picker-mode="saved" class="small-button">已存样音</button><button data-picker-mode="pool" class="small-button">媒体池</button></div><button id="picker-refresh" class="text-button">刷新</button></div><p id="picker-source-caption" class="picker-source-caption">移动播放头，选择角色的声音。</p><div id="reference-choices" class="reference-choices"></div><div id="picker-player" class="picker-player" hidden><span id="picker-player-label"></span><audio id="picker-audio" controls></audio></div>`,async()=>{},'关闭',clipId?'作用于本片段全部句子，含之后分析的台词 · 生成时才上传':rowId?'仅用于当前句 · 生成时才上传':'作为默认音色 · 生成时才上传');
  $('simple-body').onclick=e=>{const b=e.target.closest('button');if(!b||pickerCapturing||!isPickerCurrent(epoch))return;action(async()=>{
    if(b.dataset.pickerMode){pickerSignature='';pickerMode=b.dataset.pickerMode;document.querySelectorAll('[data-picker-mode]').forEach(x=>x.classList.toggle('active',x===b));await refreshReferences(false,epoch);return;}
    if(b.id==='picker-refresh'){pickerSignature='';return refreshReferences(false,epoch);}
    pickerCapturing=true;
    try{
      if(b.id==='picker-original')return await bindReference(null,true,epoch);
      if(b.id==='picker-import'){const role=await request('importReference');if(role)return await bindReference(role,false,epoch);return;}
      if(b.dataset.referenceRole){const role=state.roles.find(r=>r.id===b.dataset.referenceRole);if(b.dataset.preview)return await previewReference(role,epoch);return await bindReference(role,false,epoch);}
      if(b.dataset.choice){const role=await request('captureReference',{choiceId:b.dataset.choice});if(b.dataset.preview)return await previewReference(role,epoch);return await bindReference(role,false,epoch);}
    }finally{if(isPickerCurrent(epoch))pickerCapturing=false;}
  },b);};
  await refreshReferences(false,epoch);
  if(isPickerCurrent(epoch)){clearInterval(pickerTimer);pickerTimer=setInterval(()=>{if(pickerMode==='timeline')void refreshReferences(true,epoch);},1500);}
}
async function previewReference(role,epoch=pickerEpoch){
  if(!isPickerCurrent(epoch))return;
  const audio=$('picker-audio');if(!audio)throw Error('请重新打开音色选择窗口');
  if(audio.dataset.roleId===role.id&&!audio.paused){audio.pause();return;}
  const url=await request('audio',{roleId:role.id});if(!isPickerCurrent(epoch))return;audio.pause();audio.src=url;audio.dataset.roleId=role.id;
  $('picker-player-label').textContent=role.name+' · '+role.reference.duration.toFixed(1)+' 秒';$('picker-player').hidden=false;await audio.play();
}
async function refreshReferences(quiet=false,epoch=pickerEpoch){
  if(!isPickerCurrent(epoch)||pickerCapturing||(quiet&&pickerLoading))return;
  // 手动切换来源可以覆盖正在等待的旧列表；仅最后一次请求有权重绘。
  const ticket=++pickerRequest;pickerLoading=true;
  if(!quiet){$('reference-choices').innerHTML='<p class="empty-note"><span class="spinner"></span> 正在读取声音…</p>';const audio=$('picker-audio');audio.pause();$('picker-player').hidden=true;}
  $('picker-source-caption').textContent=pickerMode==='timeline'?'移动播放头，选择角色的声音。':pickerMode==='saved'?'选择已保存的角色样音。':'选择媒体池中的声音。';
  try{
    if(pickerMode==='saved'){$('reference-choices').innerHTML=activeRoles().filter(r=>r.reference).map(r=>`<div class="reference-choice"><div class="reference-name">${esc(r.name)}<small>${r.reference.duration.toFixed(1)} 秒</small></div><button data-reference-role="${r.id}" data-preview="true">试听</button><button data-reference-role="${r.id}">使用</button></div>`).join('')||'<p class="empty-note">还没有样音，从时间线拾取或导入文件即可保存。</p>';return;}
    const modeAtStart=pickerMode,choices=await request('listReferences',{mode:pickerMode});
    if(!isPickerCurrent(epoch)||ticket!==pickerRequest||modeAtStart!==pickerMode||pickerCapturing)return;pickerChoices=choices;
    const signature=JSON.stringify(choices.map(c=>[c.sourceId,c.name,c.trackName,c.origin,c.mode]));if(signature===pickerSignature)return;pickerSignature=signature;
    $('reference-choices').innerHTML=choices.map(c=>`<div class="reference-choice"><div class="reference-name" title="${esc(c.name)}">${esc(c.name)}<small>${esc(c.trackName||(c.origin==='selected'?'媒体池已选':'当前媒体池文件夹'))}</small></div><button data-choice="${c.choiceId}" data-preview="true">试听</button><button data-choice="${c.choiceId}">使用</button></div>`).join('')||`<p class="empty-note">${pickerMode==='timeline'?'播放头处没有启用的声音。移动播放头后会自动刷新。':'当前媒体池文件夹没有声音文件。'}</p>`;
  }catch(e){if(isPickerCurrent(epoch)&&ticket===pickerRequest&&!quiet)$('reference-choices').innerHTML=`<p class="row-error">${esc(e.message)}</p>`;}
  finally{if(ticket===pickerRequest)pickerLoading=false;}
}
bind('pick-reference',()=>openReferencePicker());
$('simple-dialog').addEventListener('close',()=>{clearInterval(pickerTimer);pickerTimer=null;pickerEpoch++;pickerRequest++;pickerLoading=false;pickerCapturing=false;for(const a of $('simple-body').querySelectorAll('audio')){a.pause();a.removeAttribute('src');}pickerTarget=null;pickerClipId=null;pickerSessionId=null;});
async function openComparison(rowId){
  await flushEdits();playRequest++;$('audio').pause();
  const row=session().rows.find(r=>r.id===rowId),jobs=state.jobs.filter(j=>j.rowId===rowId&&j.status==='complete');
  if(!jobs.length)throw Error('请先生成一版声音');
  let chosen=jobFor(row)?.status==='complete'?jobFor(row):jobs[0];
  const sourceURL=await request('audio',{sessionId,rowId});
  simple('原声 / 新声对比',`<div class="compare-grid"><div class="compare-pane"><b>原声</b><p>${esc(row.kind==='performance'?eventNames[row.eventType]+' · 完整原声':row.originalText)}</p><audio id="compare-source" controls src="${esc(sourceURL)}"></audio><small>原句 ${(row.frames*row.binding.fps.d/row.binding.fps.n).toFixed(2)} 秒</small></div><div class="compare-pane"><select id="compare-version" aria-label="对比版本">${jobs.map((j,i)=>`<option value="${j.id}">版本 ${state.jobs.filter(x=>x.rowId===rowId).length-state.jobs.filter(x=>x.rowId===rowId).indexOf(j)} · ${esc(providerNames[j.params.provider])}</option>`).join('')}</select><p id="compare-text"></p><audio id="compare-new" controls></audio><small id="compare-meta"></small></div></div><div class="compare-actions"><button id="compare-sequence">连续听：原声 → 新声</button><button id="compare-switch">切换到同一进度</button><button id="compare-file">文件位置</button></div><div id="compare-performance-panel" class="picker-player" hidden><span>此版本的表演参考</span><audio id="compare-performance" controls></audio></div>`,async()=>{await request('selectTake',{sessionId,rowId,jobId:chosen.id});takeChoice.set(rowId,chosen.id);renderRows();},'选用此版本','播放任意一边会暂停另一边。');
  $('compare-version').value=chosen.id;
  async function loadTake(){
    $('compare-source').onended=null;$('compare-source').pause();$('compare-new').pause();$('compare-performance').pause();$('compare-performance').removeAttribute('src');$('compare-performance-panel').hidden=true;
    chosen=jobs.find(j=>j.id===$('compare-version').value);const chosenId=chosen.id;
    const url=await request('audio',{jobId:chosen.id});if(!$('compare-new')||chosen.id!==chosenId)return;
    $('compare-text').textContent=chosen.params.text||(row.kind==='performance'?eventNames[row.eventType]+' · 角色结果':row.text);$('compare-new').src=url;
    $('compare-meta').textContent=chosen.duration.toFixed(2)+' 秒 · '+emotionInfo(chosen.params).label+(chosen.revision!==row.revision?' · 旧台词/声音版本，仅可试听':'');
    $('simple-submit').disabled=chosen.revision!==row.revision;
    if(chosen.params.performanceFile){const referenceURL=await request('audio',{jobId:chosen.id,performance:true});if(!$('compare-performance')||chosen.id!==chosenId)return;$('compare-performance').src=referenceURL;$('compare-performance-panel').hidden=false;}
  }
  $('compare-version').onchange=()=>action(loadTake);await loadTake();
  const a=$('compare-source'),b=$('compare-new'),c=$('compare-performance');a.onplay=()=>{b.pause();c.pause();};b.onplay=()=>{a.pause();c.pause();};c.onplay=()=>{a.pause();b.pause();a.onended=null;};
  $('compare-sequence').onclick=e=>action(async()=>{a.currentTime=0;b.currentTime=0;a.onended=()=>{a.onended=null;void b.play().catch(err=>toast(err.message,true));};await a.play();},e.currentTarget);
  $('compare-switch').onclick=e=>action(async()=>{const from=a.paused?b:a,to=from===a?b:a;const time=from.currentTime;from.pause();a.onended=null;to.currentTime=Math.min(time,Number.isFinite(to.duration)?Math.max(0,to.duration-.05):time);await to.play();},e.currentTarget);
  $('compare-file').onclick=e=>action(()=>request('revealOutput',{jobId:chosen.id}),e.currentTarget);
}


let playingButton=null;
function syncPlayback(){
  const playing=!$('audio').paused&&!$('audio').ended;
  // 一次只播放一条声音。仅更新前后两个按钮，轮询不会重建整页 SVG。
  let next=null;
  if(playing&&activeAudioKey){
    const [kind,...parts]=activeAudioKey.split(':');
    const id=parts.join(':'),safe=CSS.escape(id);
    if(kind==='row')next=document.querySelector('[data-listen="source"][data-rowid="'+safe+'"]');
    if(kind==='job'){
      const job=state.jobs.find(j=>j.id===id),row=session()?.rows.find(r=>r.id===job?.rowId);
      if(row&&jobFor(row)?.id===id)next=document.querySelector('[data-listen="new"][data-rowid="'+CSS.escape(row.id)+'"]');
    }
    if(kind==='clip'&&id.startsWith(sessionId+':'))next=document.querySelector('[data-listen-clip="'+CSS.escape(id.slice(sessionId.length+1))+'"]');
    if(kind==='performance')next=document.querySelector('[data-performance-play="'+safe+'"]');
    if(kind==='role'&&id===currentRole?.id)next=$('reference-play');
  }
  if(next===playingButton)return;
  for(const button of [playingButton,next]){
    if(!button?.isConnected)continue;
    const active=button===next;
    button.classList.toggle('playing',active);button.setAttribute('aria-pressed',String(active));
    if(button.matches('.listen')){
      button.title=active?'再次点击暂停':button.hasAttribute('data-listen-clip')?'试听完整原声，包括句外气口':button.dataset.listen==='source'?'试听原声':'试听新声';
      button.querySelector('svg path')?.setAttribute('d',active?'M8 5v14 M16 5v14':icons.play);
    }
    if(button.hasAttribute('data-performance-play'))button.textContent=active?'暂停表演':'试听表演';
  }
  playingButton=next;
}
for(const event of ['play','pause','ended','error'])$('audio').addEventListener(event,syncPlayback);
// 拖到声音设置区域即可导入样音；普通文本拖动仍保留浏览器默认编辑行为。
const sampleDrop=document.querySelector('.voice-controls');
for(const event of ['dragenter','dragover'])sampleDrop.addEventListener(event,e=>{if([...e.dataTransfer.types].includes('Files')){e.preventDefault();sampleDrop.classList.add('drag');}});
sampleDrop.addEventListener('dragleave',e=>{if(!sampleDrop.contains(e.relatedTarget))sampleDrop.classList.remove('drag');});
sampleDrop.addEventListener('drop',e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();e.stopPropagation();sampleDrop.classList.remove('drag');action(()=>{if(demo)throw Error('请在达芬奇插件中导入样音');return importReference(window.ez.filePath(e.dataTransfer.files[0]));});});
$('rows').addEventListener('click',e=>{
  const input=e.target.closest('[data-select]');if(!input)return;
  const rows=(session()?.rows||[]).filter(r=>!activeClipId||r.clipId===activeClipId),index=rows.findIndex(r=>r.id===input.dataset.select),anchor=rows.findIndex(r=>r.id===selectionAnchor);
  if(e.shiftKey&&anchor>=0){e.preventDefault();const checked=input.checked;action(()=>request('selectRows',{sessionId,rowIds:rows.slice(Math.min(index,anchor),Math.max(index,anchor)+1).map(r=>r.id),selected:checked}));}
  selectionAnchor=input.dataset.select;
});
// 声音设置改为页内折叠后，只允许用户主动收起。
// 在 pointerdown 时自动收起会移动下方按钮，导致随后 click 丢失或点到别处。
$('selection-count').title='勾选句子；按住 Shift 可连续选择';
document.addEventListener('keydown',e=>{
  if(e.isComposing||document.querySelector('dialog[open]'))return;
  if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){
    const rowId=document.activeElement?.dataset.text;if(rowId){e.preventDefault();$('rows').querySelector(`[data-generate="${CSS.escape(rowId)}"]`)?.click();}
  }
});

async function demoRequest(method,p={}){
  if(method==='setWorkspaceExpanded')return {expanded:p.expanded};
  if(method==='state')return state;
  if(method==='context')return {project:'山海之间 · 第三集',timeline:'EP03_SC12_对白精修',timecode:'01:00:12:08',tracks:[{index:1,name:'林舟 · 原声',count:3},{index:2,name:'阿遥 · 原声',count:2}]};
  if(method==='applyEmotion'){for(const row of session().rows)if(p.rowIds.includes(row.id)){if((row.overrides.preserveEmotion??p.options.preserveEmotion)!==p.preserveEmotion)row.revision++;row.overrides.preserveEmotion=p.preserveEmotion;}render();return {count:p.rowIds.length};}
  if(method==='applyVoice'){for(const row of state.sessions[0].rows)if(p.rowIds.includes(row.id)){row.overrides={...p.options};row.revision++;}render();return {count:p.rowIds.length};}
  if(method==='selectTake'){const row=state.sessions[0].rows.find(r=>r.id===p.rowId);row.preferredJobId=p.jobId;return row;}
  if(method==='selectClip'){const c=state.sessions[0].clips.find(c=>c.id===p.clipId);c.selected=p.selected;for(const row of state.sessions[0].rows)if(row.clipId===c.id)row.selected=p.selected;render();return c;}
  if(method==='selectRows'){if(p.replace)for(const row of state.sessions[0].rows)row.selected=false;for(const row of state.sessions[0].rows)if(p.rowIds.includes(row.id))row.selected=p.selected;render();return {count:p.rowIds.length};}
  if(method==='updateRow'){const row=state.sessions[0].rows.find(r=>r.id===p.rowId);if(p.text!==undefined){row.text=p.text;row.revision++;}if(p.selected!==undefined)row.selected=p.selected;if(p.overrides)row.overrides=p.overrides;render();return row;}
  if(method==='timelines')return [{id:'demo-tl',name:'EP03_SC12_对白精修',audioTracks:2,current:true},{id:'demo-tl-2',name:'EP03_SC13_对白精修',audioTracks:2}];
  if(method==='voices')return p.provider==='volc'?[{id:'zh_female_vv_uranus_bigtts',name:'Vivi · 自然女声'}]:[];
  throw Error('这是界面预览。请在达芬奇插件中使用真实声音与 API 配置。');
}
async function init(){
  if(demo){$('demo-banner').hidden=false;const binding={start:90000,end:90750,fps:{n:25,d:1},trackIndex:1,name:'林舟_对白.wav'};
    const rows=['你听，风停了。','这条路，我已经等了很久。','别回头。往有光的地方走。'].map((text,i)=>({id:'demo-row-'+i,clipId:'demo-clip-'+i,binding:{...binding,start:90000+i*125,end:90100+i*125},offset:8,frames:70+i*15,text,originalText:text,selected:true,revision:0,overrides:{}}));
    state={...state,settings:{translationModel:'doubao-seed-2-1-turbo-260628'},sessions:[{id:'demo',name:'林舟 · 角色配音',context:await demoRequest('context'),clips:rows.map((r,i)=>({id:'demo-clip-'+i,binding:r.binding,status:'ready'})),rows}],roles:[{id:'role-demo',name:'林舟 · 青年',options:{provider:'volc',voiceId:'zh_female_vv_uranus_bigtts'}}],jobs:[{id:'demo-job',sessionId:'demo',rowId:'demo-row-0',status:'complete',revision:0,params:{provider:'volc',text:'你听，风停了。'},duration:2.94,frames:74,timing:'long'}]};
  }else {state=await request('state');activity.observe(state);window.ez.onState(s=>{state=s;syncRoleName();library.refresh();activity.observe(s,(...args)=>toast(...args));render();});}
  render();await changeProvider();
  try{await refreshContext();}catch(e){toast(state.connectionError||e.message,true);}
}
init().catch(e=>toast(e.message,true));
