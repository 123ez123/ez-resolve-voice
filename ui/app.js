'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icons={settings:'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',refresh:'M20 7v5h-5 M4 17v-5h5 M5 8a8 8 0 0 1 13-3l2 3 M4 16l2 3a8 8 0 0 0 13-3',film:'M4 4h16v16H4z M8 4v16 M16 4v16 M4 9h4 M4 15h4 M16 9h4 M16 15h4',scan:'M8 3H3v5 M16 3h5v5 M3 16v5h5 M21 16v5h-5 M5 12h14 M9 8v8 M13 6v12 M17 9v6',arrow:'M4 12h15 M13 6l6 6-6 6',shield:'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3z M8 12l3 3 5-6',text:'M4 5h16 M12 5v14 M8 19h8',layers:'M12 3l9 5-9 5-9-5 9-5z M3 12l9 5 9-5 M3 16l9 5 9-5',play:'M8 4l12 8-12 8V4z',sparkles:'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3z',sliders:'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0V5z M5 10v2a7 7 0 0 0 14 0v-2 M12 19v3 M8 22h8',upload:'M12 16V3 M7 8l5-5 5 5 M4 15v6h16v-6',volume:'M3 9h4l5-4v14l-5-4H3V9z M16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14'};
function icon(name){return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]||icons.mic}"/></svg>`;}
document.querySelectorAll('[data-icon]').forEach(x=>x.outerHTML=icon(x.dataset.icon));
const demo=!window.ez;
let state={sessions:[],jobs:[],roles:[],credentials:{},settings:{},catalog:{}},sessionId=null,mode='playhead',currentRole=null,voices=[],settingTab='asr',draftKeys={},draftSettings={},toastTimer,context;
const takeChoice=new Map();let timelineSelection=[];
const providerNames={volc:'火山引擎',minimax:'MiniMax',fish:'Fish Audio',eleven:'ElevenLabs'};
const models={volc:'seed-tts-2.0',minimax:'speech-2.8-hd',fish:'s2.1-pro',eleven:'eleven_multilingual_v2'};
const session=()=>state.sessions.find(s=>s.id===sessionId);
const selected=()=>session()?.rows.filter(r=>r.selected)||[];
const request=async(method,payload={})=>{
  if(demo)return demoRequest(method,payload);
  return window.ez.request(method,payload);
};
function toast(message,error=false){clearTimeout(toastTimer);$('toast').textContent=message;$('toast').classList.toggle('error',error);$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,error?10000:5000);}
async function action(fn,button){if(button){button.disabled=true;button.classList.add('busy');}try{return await fn();}catch(e){toast(e.message,true);}finally{if(button){button.disabled=false;button.classList.remove('busy');}}}
function bind(id,fn){$(id).addEventListener('click',e=>action(()=>fn(e),e.currentTarget));}
function options(){return {provider:$('provider').value,voiceId:$('voice-select').value==='custom'?$('voice-id').value.trim():$('voice-select').value,model:$('model').value.trim(),speed:Number($('speed').value),preserveEmotion:$('emotion').getAttribute('aria-checked')==='true',instruction:$('instruction').value.trim(),resource:$('resource').value,emotion:$('minimax-emotion').value};}
function jobFor(r){const jobs=state.jobs.filter(j=>j.rowId===r.id);return jobs.find(j=>j.id===takeChoice.get(r.id))||jobs[0];}
function tc(frame,fps){const rate=Math.round(fps.n/fps.d),seconds=Math.floor(frame/rate);return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60,frame%rate].map(n=>String(n).padStart(2,'0')).join(':');}
function render(){
  if(!sessionId&&state.sessions.length)sessionId=state.sessions[0].id;
  $('session-count').textContent=state.sessions.length;
  $('sessions').innerHTML=state.sessions.map(s=>`<button class="session-item ${s.id===sessionId?'active':''}" data-session="${esc(s.id)}"><b>${esc(s.name)}</b><small>${s.clips.length} 个片段 · ${s.rows.length} 句台词</small></button>`).join('')||'<p class="muted empty-side">读取声音后，批次会保存在这里。</p>';
  $('role-list').innerHTML=state.roles.slice(0,4).map(r=>`<button class="role-pill" data-role="${esc(r.id)}"><span class="role-dot">${esc(r.name.slice(0,1))}</span>${esc(r.name)}</button>`).join('')||'<p class="muted empty-side">保存角色，下次直接使用。</p>';
  const s=session();$('session-title').textContent=s?s.name:'配音工作台';$('session-subtitle').textContent=s?`${s.context.timeline} · ${s.clips.length} 个原始片段，位置与间隔自动保留`:'';
  $('selection-count').textContent=s?`${selected().length} / ${s.rows.length} 句已选`:'0 句台词';
  $('select-all').checked=!!s?.rows.length&&s.rows.every(r=>r.selected);$('select-all').indeterminate=!!s?.rows.some(r=>r.selected)&&!$('select-all').checked;
  const op=state.operation,running=state.jobs.filter(j=>['queued','running'].includes(j.status));
  $('operation').hidden=!op&&!running.length;
  if(op){$('operation-text').textContent=(op.kind==='fill'?'正在回填':op.kind==='mute'?'正在更新原声':op.kind==='translate'?'正在翻译':'正在取音与识别')+` · ${op.done} / ${op.total}`;$('progress').value=100*op.done/op.total;}
  else if(running.length){$('operation-text').textContent=`正在生成 · 剩余 ${running.length} 句`;$('progress').removeAttribute('value');}
  $('clip-errors').innerHTML=(s?.clips||[]).filter(c=>c.error).map(c=>`<p>${esc(c.binding.name)}：${esc(c.error)}</p>`).join('');
  if(s?.clips.every(c=>c.status==='ready')&&!s.rows.length)$('clip-errors').innerHTML='<p>识别完成，未检测到可用台词。可检查音轨或换一个声音片段。</p>';
  if(!$('rows').contains(document.activeElement))renderRows();
  const complete=selected().filter(r=>jobFor(r)?.status==='complete');$('ready-count').textContent=s?`${complete.length} 句已生成 · ${selected().length} 句已选`:'准备好，再生成';
  $('action-hint').textContent=complete.some(r=>jobFor(r)?.timing==='long')?'有声音超过原时长，请试听后选择回填方式。':'先试听一句，确认角色的声音。';
  $('analyze').disabled=!s||!!op;$('generate').disabled=!selected().length;$('audition').disabled=!selected().length;$('fill').disabled=!complete.length||!!op;
  $('translate-open').disabled=!selected().length||!!op;$('regenerate').disabled=!selected().length;$('retry-failed').disabled=!selected().some(r=>['failed','cancelled','interrupted'].includes(jobFor(r)?.status));
  document.querySelectorAll('.step').forEach((e,i)=>e.classList.toggle('active',i===0||i===1&&!!s?.rows.length||i===2&&complete.length>0));
  renderTimeline();renderProviderStatus();
}
function renderRows(){
  const s=session();if(!s)return;
  if(!s.rows.length){$('rows').innerHTML=`<div class="welcome"><div class="welcome-wave">${'<i></i>'.repeat(9)}</div><h2>已找到 ${s.clips.length} 个声音片段</h2><p>识别台词后，你可以逐句改词、试听，<br>也可以给整个角色统一换声。</p><button class="primary" data-analyze>识别台词</button><div class="welcome-features"><span>原音轨保留</span><span>逐句保存进度</span></div></div>`;return;}
  $('rows').innerHTML=s.rows.map((r,i)=>{
    const job=jobFor(r),jobs=state.jobs.filter(j=>j.rowId===r.id),stale=job&&job.revision!==r.revision;
    const status=stale?'台词已修改':({complete:job?.fill?'已回填':'已生成',queued:'排队中',running:'生成中',failed:'生成失败',cancelled:'已取消',interrupted:'上次中断'}[job?.status]||'待配音');
    const duration=(r.frames*r.binding.fps.d/r.binding.fps.n).toFixed(2),timing=job?.status==='complete'?`${job.duration.toFixed(2)}s / 原 ${duration}s`:`原声 ${duration}s`;
    return `<article class="sentence ${r.selected?'selected':''}" data-row="${esc(r.id)}"><div class="sentence-top"><input type="checkbox" aria-label="选择第 ${i+1} 句" data-select="${r.id}" ${r.selected?'checked':''}><span class="sentence-number">${String(i+1).padStart(2,'0')}</span><span class="sentence-time">${tc(r.binding.start+r.offset,r.binding.fps)}</span>${s.filter?.timelineIds?.length>1?`<span class="timeline-chip" title="${esc(r.binding.timelineName)}">${esc(r.binding.timelineName)}</span>`:''}<span class="status ${job?.status||''}">${status}</span></div><textarea aria-label="第 ${i+1} 句台词" data-text="${r.id}" rows="1" spellcheck="false">${esc(r.text)}</textarea><div class="sentence-bottom"><button class="listen" data-listen="source" data-rowid="${r.id}">${icon('play')}原声</button><button class="listen new" data-listen="new" data-rowid="${r.id}" ${job?.status==='complete'?'':'disabled'}>${icon('play')}新声</button>${jobs.length>1?`<select class="row-take" aria-label="第 ${i+1} 句版本" data-take="${r.id}">${jobs.map((j,k)=>`<option value="${j.id}" ${j.id===job?.id?'selected':''}>版本 ${jobs.length-k}${j.fill?' · 已回填':''}</option>`).join('')}</select>`:''}<span class="timing ${job?.timing||''}">${timing}</span></div>${job?.error||job?.fillError?`<p class="row-error">${esc(job.fillError||job.error)}</p>`:''}${stale?'<p class="row-error">已修改台词，回填前请重新生成。</p>':''}<details class="row-override"><summary>单句设置 ${Object.keys(r.overrides||{}).length?'· 已覆盖角色默认':''}</summary><div class="override-grid"><label class="field"><span>本句音色 ID（留空跟随角色）</span><input data-voice-override="${r.id}" value="${esc(r.overrides?.voiceId||'')}" placeholder="跟随角色"></label><label class="field"><span>参考原声情绪</span><select data-emotion-override="${r.id}"><option value="inherit" ${r.overrides?.preserveEmotion===undefined?'selected':''}>跟随角色</option><option value="true" ${r.overrides?.preserveEmotion===true?'selected':''}>开启（ElevenLabs）</option><option value="false" ${r.overrides?.preserveEmotion===false?'selected':''}>关闭</option></select></label></div></details></article>`;
  }).join('');
}
function renderTimeline(){
  const rows=session()?.rows||[],strip=$('mini-timeline');strip.replaceChildren();
  if(!rows.length){$('timeline-duration').textContent='';strip.classList.remove('multi');return;}
  const groups=new Map();for(const r of rows){const id=r.binding.timelineId||'current';if(!groups.has(id))groups.set(id,[]);groups.get(id).push(r);}
  strip.classList.toggle('multi',groups.size>1);let duration=0;
  for(const group of groups.values()){
    const start=Math.min(...group.map(r=>r.binding.start)),end=Math.max(...group.map(r=>r.binding.end)),span=end-start;
    const lane=groups.size>1?document.createElement('div'):strip;if(groups.size>1){lane.className='timeline-lane';lane.title=group[0].binding.timelineName||'';strip.append(lane);}
    for(const r of group){const e=document.createElement('i');e.className='region';e.style.left=(r.binding.start+r.offset-start)/span*100+'%';e.style.width=r.frames/span*100+'%';e.title=r.text;lane.append(e);}
    duration+=span*group[0].binding.fps.d/group[0].binding.fps.n;
  }
  $('timeline-duration').textContent=groups.size>1?groups.size+' 条时间线':duration.toFixed(1)+' s';
}
function renderProviderStatus(){const p=$('provider').value,saved=state.credentials[p];$('provider-status').textContent=saved?'● 已配置':'配置 API →';$('provider-status').classList.toggle('missing',!saved);}
async function refreshContext(){
  try{context=await request('context');$('project-name').textContent=context.project;$('timeline-name').textContent=context.timeline;$('head').textContent=context.timecode;
    if(timelineSelection.length&&!timelineSelection.some(t=>t.projectId===context.projectId)){timelineSelection=[];$('timelines-open').textContent='当前时间线';}const prev=$('track').value;$('track').innerHTML='<option value="">全部音轨</option>'+context.tracks.map(t=>`<option value="${t.index}">A${t.index} · ${esc(t.name)} (${t.count})</option>`).join('');$('track').value=prev;
    $('connection').className='connection online';$('connection').innerHTML='<i></i>'+esc(demo?'界面预览':'达芬奇已连接');
  }catch(e){$('connection').className='connection offline';$('connection').innerHTML='<i></i>等待达芬奇连接';$('project-name').textContent='未连接达芬奇';$('timeline-name').textContent='从工作区菜单打开插件';throw e;}}
async function scan(){const s=await request('scan',{mode,timelineIds:mode==='track'?timelineSelection.map(t=>t.id):[],color:$('color-filter').value,trackIndex:$('track').value?Number($('track').value):undefined});sessionId=s.id;if(demo)state.sessions.unshift(s);else state=await request('state');render();toast(`已读取 ${s.clips.length} 个片段，可以开始识别台词。`);}
bind('scan',scan);bind('welcome-scan',scan);bind('refresh-context',refreshContext);
document.querySelectorAll('[data-mode]').forEach(button=>button.onclick=()=>{mode=button.dataset.mode;document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b===button));if(mode==='track'&&!$('track').value&&context?.tracks[0])$('track').value=context.tracks[0].index;$('source-caption').textContent=mode==='track'?'读取这一轨的全部片段，统一角色声音':'读取播放头所在的声音片段';});
$('sessions').onclick=e=>{const b=e.target.closest('[data-session]');if(b){sessionId=b.dataset.session;render();}};
bind('analyze',()=>request('analyze',{sessionId}));
$('rows').addEventListener('click',e=>{const analyze=e.target.closest('[data-analyze]');if(analyze)return action(()=>request('analyze',{sessionId}),analyze);const b=e.target.closest('[data-listen]');if(b)action(()=>play(b.dataset.listen==='new'?{jobId:jobFor(session().rows.find(r=>r.id===b.dataset.rowid))?.id}:{sessionId,rowId:b.dataset.rowid},b.dataset.listen==='new'?'新声音':'原声音'),b);});
$('rows').addEventListener('change',e=>action(async()=>{
  const el=e.target;if(el.dataset.select)await request('updateRow',{sessionId,rowId:el.dataset.select,selected:el.checked});
  if(el.dataset.text)await request('updateRow',{sessionId,rowId:el.dataset.text,text:el.value});
  if(el.dataset.take){takeChoice.set(el.dataset.take,el.value);renderRows();}
  const rowId=el.dataset.voiceOverride||el.dataset.emotionOverride;
  if(rowId){const r=session().rows.find(r=>r.id===rowId),overrides={...r.overrides};if(el.dataset.voiceOverride){if(el.value.trim())overrides.voiceId=el.value.trim();else delete overrides.voiceId;}if(el.dataset.emotionOverride){if(el.value==='inherit')delete overrides.preserveEmotion;else overrides.preserveEmotion=el.value==='true';}await request('updateRow',{sessionId,rowId,overrides});}
}));
$('rows').addEventListener('focusout',()=>setTimeout(()=>{if(!$('rows').contains(document.activeElement))renderRows();},150));
$('select-all').onchange=()=>action(async()=>{const checked=$('select-all').checked;await request('selectRows',{sessionId,rowIds:(session()?.rows||[]).map(r=>r.id),selected:checked});});
async function generate(first=false,failed=false,force=false){const rows=selected().filter(r=>!failed||['failed','cancelled','interrupted'].includes(jobFor(r)?.status));const ids=(first?rows.slice(0,1):rows).map(r=>r.id);if(!ids.length)throw Error('没有符合条件的句子');await request('generate',{sessionId,rowIds:ids,options:options(),force:failed||force});toast(first?'已提交首句试听，生成完成后点击“新声”。':`已提交 ${ids.length} 句配音。`);}
bind('regenerate',()=>generate(false,false,true));bind('audition',()=>generate(true));bind('generate',()=>generate());bind('retry-failed',()=>generate(false,true));bind('cancel',()=>request('cancel'));
bind('fill',async()=>{const jobIds=selected().map(jobFor).filter(j=>j?.status==='complete').map(j=>j.id);const results=await request('fill',{jobIds,fit:$('fit').value==='fit'});const failed=results.filter(r=>!r.ok);toast(failed.length?`${results.length-failed.length} 句回填成功，${failed.length} 句失败，请查看句子下方提示。`:`已回填 ${results.length} 句，原声音保留。`,!!failed.length);});
for(const [button,muted] of [['mute',true],['restore',false]])bind(button,async()=>{if(!sessionId)throw Error('请先读取声音');const result=await request('mute',{sessionId,muted});const errors=result.filter(x=>x.error);toast(errors.length?errors.map(x=>x.error).join('；'):(muted?'已静音':'已恢复')+'当前批次原声',!!errors.length);});
async function play(p,label){const url=await request('audio',p);$('audio').pause();$('audio').src=url;$('player-label').textContent=label;$('player').hidden=false;await $('audio').play();
  try{const bytes=await(await fetch(url)).arrayBuffer();const ac=new AudioContext(),buffer=await ac.decodeAudioData(bytes);const samples=buffer.getChannelData(0),canvas=$('waveform'),ctx=canvas.getContext('2d');ctx.clearRect(0,0,240,36);ctx.fillStyle='#c9e9a1';for(let x=0;x<80;x++){let peak=0;const start=Math.floor(x*samples.length/80),end=Math.floor((x+1)*samples.length/80);for(let i=start;i<end;i++)peak=Math.max(peak,Math.abs(samples[i]));const h=Math.max(2,peak*34);ctx.fillRect(x*3,(36-h)/2,1,h);}ac.close();}catch{const ctx=$('waveform').getContext('2d');ctx.clearRect(0,0,240,36);}}
bind('player-close',()=>{$('audio').pause();$('player').hidden=true;});
async function changeProvider(reset=true){const p=$('provider').value;if(reset){currentRole=null;$('model').value=models[p];$('emotion').setAttribute('aria-checked','false');}
  $('emotion').disabled=p!=='eleven';$('emotion-note').textContent=p==='eleven'?'使用原音频直接换声。开启时保留原台词；情绪还原效果请试听确认。':p==='volc'?'当前支持文字语气指令。直接参考原声表演请切换 ElevenLabs。':'当前使用台词重新合成，不能直接保留原声表演。';
  $('instruction-field').hidden=p!=='volc';$('resource-field').hidden=p!=='volc';$('minimax-emotion-field').hidden=p!=='minimax';$('emotion-note').title=$('emotion-note').textContent;$('emotion-note').textContent=p==='eleven'?'原声表演换声':'原声情绪参考仅 ElevenLabs 可用';renderProviderStatus();
  voices=p==='volc'?[{id:'zh_female_vv_uranus_bigtts',name:'Vivi · 自然女声'}]:[];renderVoices();
}
function renderVoices(value){$('voice-select').innerHTML=voices.map(v=>`<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('')+'<option value="custom">输入音色 ID…</option>';
  if(value){if(voices.some(v=>v.id===value))$('voice-select').value=value;else{$('voice-select').value='custom';$('voice-id').value=value;}}
  if(!voices.length)$('voice-select').value='custom';voiceChanged();}
function voiceChanged(){$('voice-id-field').hidden=$('voice-select').value!=='custom';$('voice-name').textContent=currentRole?.name||voices.find(v=>v.id===$('voice-select').value)?.name||'自定义角色声音';}
$('provider').onchange=()=>action(()=>changeProvider());$('voice-select').onchange=voiceChanged;
bind('refresh-voices',async()=>{const v=options().voiceId;voices=await request('voices',{provider:$('provider').value});renderVoices(v);toast(`已读取 ${voices.length} 个音色。`);});
$('emotion').onclick=()=>{$('emotion').setAttribute('aria-checked',$('emotion').getAttribute('aria-checked')==='true'?'false':'true');};
$('speed').oninput=()=>$('speed-output').textContent=Number($('speed').value).toFixed(2)+'×';
async function importReference(file){const role=await request('importReference',file?{file}:{});if(role){currentRole=role;await applyRole(role);toast('样音已保存在本机。点击“用样音创建音色”后才会上传。');}}
$('drop-zone').onclick=()=>action(()=>importReference());$('drop-zone').onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();action(()=>importReference());}};
for(const event of ['dragenter','dragover'])$('drop-zone').addEventListener(event,e=>{e.preventDefault();$('drop-zone').classList.add('drag');});
for(const event of ['dragleave','drop'])$('drop-zone').addEventListener(event,e=>{e.preventDefault();$('drop-zone').classList.remove('drag');});
$('drop-zone').addEventListener('drop',e=>action(async()=>{const file=e.dataTransfer.files[0];if(!file)throw Error('请拖入声音文件');if(demo)throw Error('请在达芬奇插件中导入样音');await importReference(window.ez.filePath(file));}));
async function applyRole(role){currentRole=role;$('provider').value=role.options.provider;await changeProvider(false);const p=role.options;renderVoices(p.voiceId);$('model').value=p.model||models[p.provider];$('speed').value=p.speed||1;$('speed').oninput();$('instruction').value=p.instruction||'';$('resource').value=p.resource||'seed-tts-2.0';$('emotion').setAttribute('aria-checked',p.provider==='eleven'&&!!p.preserveEmotion?'true':'false');$('voice-name').textContent=role.name;
  $('reference-info').hidden=!role.reference;if(role.reference){$('reference-info').innerHTML=`${icon('volume')}<button class="text-button" id="reference-play">${esc(role.reference.name)} · ${role.reference.duration.toFixed(1)}s</button>`;$('reference-play').onclick=()=>action(()=>play({roleId:role.id},role.name));}$('clone-voice').disabled=!role.reference;}
$('role-list').onclick=e=>{const b=e.target.closest('[data-role]');if(b)action(()=>applyRole(state.roles.find(r=>r.id===b.dataset.role)));};
function simple(title,body,submit,label='确定',hint=''){$('simple-title').textContent=title;$('simple-body').innerHTML=body;$('simple-submit').textContent=label;$('simple-hint').textContent=hint;$('simple-submit').onclick=e=>action(async()=>{await submit();$('simple-dialog').close();},e.currentTarget);$('simple-dialog').showModal();}
bind('timelines-open',async()=>{const items=await request('timelines');const ids=timelineSelection.length?timelineSelection.map(t=>t.id):items.filter(t=>t.current).map(t=>t.id);simple('选择时间线',`<div class="timeline-choices">${items.map(t=>`<label><input type="checkbox" data-timeline-id="${esc(t.id)}" ${ids.includes(t.id)?'checked':''}><span>${esc(t.name)}</span><small>${t.audioTracks} 条音轨</small></label>`).join('')}</div>`,async()=>{const selectedIds=[...$('simple-body').querySelectorAll('[data-timeline-id]:checked')].map(x=>x.dataset.timelineId);if(!selectedIds.length)throw Error('至少选择一条时间线');timelineSelection=items.filter(t=>selectedIds.includes(t.id)).map(t=>({...t,projectId:context.projectId}));$('timelines-open').textContent=timelineSelection.length===1?timelineSelection[0].name:`${timelineSelection.length} 条时间线`;mode='track';document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode));},'使用所选');});
bind('save-role',()=>simple('保存角色声音',`<label class="field"><span>角色名称</span><input id="role-name-input" placeholder="例如：林舟 · 青年" value="${esc(currentRole?.name||'')}"></label>`,async()=>{const r=await request('saveRole',{id:currentRole?.id,name:$('role-name-input').value,options:options(),referenceId:currentRole?.id});currentRole=r;$('voice-name').textContent=r.name;toast('角色声音已保存。');},'保存角色'));
bind('clone-voice',()=>{if(!currentRole?.reference)throw Error('请先导入样音');const p=options();simple('创建角色音色',`<p>将「${esc(currentRole.reference.name)}」上传到 ${esc(providerNames[p.provider])} 创建音色。平台可能收取音色创建或首次合成费用。</p>${p.provider==='volc'?'<p>火山需先在控制台分配 S_ 音色槽位，并在右侧音色 ID 中填入。</p>':''}<label class="field"><span>样音台词（可选）</span><textarea id="reference-transcript" placeholder="帮助平台理解样音"></textarea></label>`,async()=>{const r=await request('cloneRole',{roleId:currentRole.id,options:p,name:currentRole.name,transcript:$('reference-transcript').value});await applyRole(r);toast('角色音色已创建。先试听一句确认效果。');},'上传并创建');});
bind('library-open',()=>{simple('角色声音库',state.roles.length?state.roles.map(r=>`<button class="role-pill" data-library-role="${esc(r.id)}"><span class="role-dot">${esc(r.name[0])}</span>${esc(r.name)} · ${esc(providerNames[r.options.provider])}</button>`).join(''):'<p>在右侧选择声音或导入样音，然后点击“保存角色”。</p>',async()=>{},'关闭');$('simple-body').onclick=e=>{const b=e.target.closest('[data-library-role]');if(b)action(async()=>{await applyRole(state.roles.find(r=>r.id===b.dataset.libraryRole));$('simple-dialog').close();});};});
bind('translate-open',()=>simple('翻译所选台词',`<p>翻译 ${selected().length} 句台词。原始识别文本会保留，时点保持不变。</p><label class="field"><span>目标语言</span><select id="target-language"><option>英语</option><option>中文</option><option>日语</option><option>韩语</option><option>法语</option><option>西班牙语</option></select></label>`,async()=>{await request('translate',{sessionId,rowIds:selected().map(r=>r.id),language:$('target-language').value});toast('翻译完成，可以继续修改台词。');},'翻译所选'));
const settingsNames={asr:'火山 · 语音识别',translation:'豆包 · 台词翻译',volc:'火山 · 声音合成',minimax:'MiniMax',fish:'Fish Audio',eleven:'ElevenLabs'};
function captureDraft(){const key=$('api-key-input');if(key)draftKeys[settingTab]=key.value;const model=$('translation-model-input');if(model)draftSettings.translationModel=model.value;const region=$('minimax-region');if(region)draftSettings.minimaxRegion=region.value;}
function renderSettings(){
  $('settings-tabs').innerHTML=Object.entries(settingsNames).map(([k,n])=>`<button data-setting="${k}" class="${settingTab===k?'active':''}">${n}<i class="dot ${state.credentials[k]?'saved':''}"></i></button>`).join('');
  const descriptions={asr:'用于识别原声台词，支持 API Key 单项配置。',translation:'用于台词翻译。模型名称可以自行更换。',volc:'配音凭据与识别凭据分别设置，以平台实际权限为准。',minimax:'请按购买密钥的平台选择国内或国际站。',fish:'用于 Fish Audio 配音与角色音色。',eleven:'用于 ElevenLabs 配音、声音复刻和参考原声换声。'};
  $('settings-fields').innerHTML=`<h3>${settingsNames[settingTab]}</h3><p>${descriptions[settingTab]}</p><label class="field"><span>API Key</span><div class="key-input"><input id="api-key-input" type="password" autocomplete="off" spellcheck="false" placeholder="${state.credentials[settingTab]?'已保存 · 输入新密钥可替换':'粘贴你的 API Key'}" value="${esc(draftKeys[settingTab]||'')}"><button id="show-key" type="button">显示</button></div></label><div class="saved-note">${state.credentials[settingTab]?'✓ 已保存在这台电脑':'尚未配置'}</div>${settingTab==='translation'?`<label class="field"><span>模型名称</span><input id="translation-model-input" value="${esc(draftSettings.translationModel||state.settings.translationModel||'doubao-seed-2-1-turbo-260628')}"></label>`:''}${settingTab==='minimax'?`<label class="field"><span>服务地区</span><select id="minimax-region"><option value="global">国际站 · minimax.io</option><option value="cn">国内站 · minimaxi.com</option></select></label>`:''}<div class="key-test"><button id="test-key" class="secondary">保存并测试连接</button><button id="delete-key" class="text-button">清除此密钥</button></div><p id="test-result" class="help">${['asr','translation','volc'].includes(settingTab)?'连接测试会发出一次小规模真实请求，按平台规则计费。':'先测试读取音色，生成权限可通过首句试听验证。'}</p>`;
  if($('minimax-region'))$('minimax-region').value=draftSettings.minimaxRegion||state.settings.minimaxRegion||'global';
  $('show-key').onclick=()=>{const el=$('api-key-input');el.type=el.type==='password'?'text':'password';$('show-key').textContent=el.type==='password'?'显示':'隐藏';};
  $('test-key').onclick=e=>action(async()=>{captureDraft();await saveSettings(false);$('test-key').disabled=true;$('test-key').classList.add('busy');$('test-result').textContent='正在发送测试请求…';try{const result=await request('testConnection',{provider:settingTab});$('test-result').textContent=result.message;}catch(err){$('test-result').textContent=err.message;throw err;}finally{if($('test-key')){$('test-key').disabled=false;$('test-key').classList.remove('busy');}}},e.currentTarget);
  $('delete-key').onclick=()=>action(async()=>{await request('configure',{keys:{[settingTab]:'__DELETE__'}});delete draftKeys[settingTab];state=await request('state');renderSettings();renderProviderStatus();toast('已清除此平台密钥。');});
}
async function saveSettings(close=true){captureDraft();const keys=Object.fromEntries(Object.entries(draftKeys).filter(([,v])=>v.trim()));state=await request('configure',{keys,...draftSettings});draftKeys={};draftSettings={};render();if(close){$('settings-dialog').close();toast('API 配置已保存。');}else renderSettings();}
$('provider-status').onclick=()=>{if(!state.credentials[$('provider').value]){settingTab=$('provider').value;$('settings-open').click();}};
bind('settings-open',()=>{draftKeys={};draftSettings={};renderSettings();$('settings-dialog').showModal();});
$('settings-tabs').onclick=e=>{const b=e.target.closest('[data-setting]');if(b){captureDraft();settingTab=b.dataset.setting;renderSettings();}};
bind('save-settings',()=>saveSettings());
$('settings-dialog').addEventListener('close',()=>{draftKeys={};$('settings-fields').replaceChildren();});
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key===','){e.preventDefault();$('settings-open').click();}if(e.key==='Escape')$('audio').pause();});
async function demoRequest(method,p={}){
  if(method==='state')return state;
  if(method==='context')return {project:'山海之间 · 第三集',timeline:'EP03_SC12_对白精修',timecode:'01:00:12:08',tracks:[{index:1,name:'林舟 · 原声',count:3},{index:2,name:'阿遥 · 原声',count:2}]};
  if(method==='selectRows'){for(const row of state.sessions[0].rows)if(p.rowIds.includes(row.id))row.selected=p.selected;render();return {count:p.rowIds.length};}
  if(method==='updateRow'){const row=state.sessions[0].rows.find(r=>r.id===p.rowId);if(p.text!==undefined){row.text=p.text;row.revision++;}if(p.selected!==undefined)row.selected=p.selected;if(p.overrides)row.overrides=p.overrides;render();return row;}
  if(method==='timelines')return [{id:'demo-tl',name:'EP03_SC12_对白精修',audioTracks:2,current:true},{id:'demo-tl-2',name:'EP03_SC13_对白精修',audioTracks:2}];
  if(method==='voices')return p.provider==='volc'?[{id:'zh_female_vv_uranus_bigtts',name:'Vivi · 自然女声'}]:[];
  throw Error('这是界面预览。请在达芬奇插件中使用真实声音与 API 配置。');
}
async function init(){
  if(demo){$('demo-banner').hidden=false;const binding={start:90000,end:90750,fps:{n:25,d:1},trackIndex:1,name:'林舟_对白.wav'};
    const rows=['你听，风停了。','这条路，我已经等了很久。','别回头。往有光的地方走。'].map((text,i)=>({id:'demo-row-'+i,clipId:'demo-clip-'+i,binding:{...binding,start:90000+i*125,end:90100+i*125},offset:8,frames:70+i*15,text,originalText:text,selected:true,revision:0,overrides:{}}));
    state={...state,settings:{translationModel:'doubao-seed-2-1-turbo-260628'},sessions:[{id:'demo',name:'林舟 · 角色配音',context:await demoRequest('context'),clips:rows.map((r,i)=>({id:'demo-clip-'+i,binding:r.binding,status:'ready'})),rows}],roles:[{id:'role-demo',name:'林舟 · 青年',options:{provider:'volc',voiceId:'zh_female_vv_uranus_bigtts'}}],jobs:[{id:'demo-job',rowId:'demo-row-0',status:'complete',revision:0,params:{provider:'volc'},duration:2.94,frames:74,timing:'long'}]};
  }else {state=await request('state');window.ez.onState(s=>{state=s;render();});}
  render();await changeProvider();try{await refreshContext();}catch(e){toast(state.connectionError||e.message,true);}
}
init().catch(e=>toast(e.message,true));
