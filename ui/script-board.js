'use strict';
(() => {
  const dlg = $('script-dialog');
  let scene, voices = [{id:'EXAVITQu4vr4xnSDxMaL',name:'Sarah'},{id:'JBFqnCBsd6RMkjVDRZzb',name:'George'},{id:'TX3LPaxmHKxFdv7VOQHJ',name:'Liam'},{id:'Xb7hH8MSUJpSbSDYk0k2',name:'Alice'}], jobs = [], busy = false, dirty = false, timer, poll = false;
  let selected = new Set(), filter = '', choices = new Map(), voiceMap = new Map();
  let playing = null, playbackId=0, sequence=[], contextRow=null, gapTimer;
  const roleSettings=new Map();
  const portraitLabels=['女孩','青年女性','中年女性','老年女性','男孩','青年男性','中年男性','老年男性'];
  function portraitIndex(name){
    const saved=scene?.portraits?.find(item=>item.speaker===name);
    if(saved&&Number.isInteger(saved.index)&&portraitLabels[saved.index])return saved.index;
    // 未选时给同名角色稳定的视觉标记；不从角色名判断演员年龄或性别。
    let hash=0;for(const c of name)hash=(hash*31+c.codePointAt(0))>>>0;
    return hash%portraitLabels.length;
  }
  function portrait(name){return '<span aria-hidden="true" class="cast-portrait portrait-'+portraitIndex(name)+'"></span>';}
  function portraitButton(name){
    const label=portraitLabels[portraitIndex(name)];
    return '<button type="button" class="portrait-cycle" data-portrait-role="'+esc(name)+'" title="当前头像：'+label+'，点击循环切换" aria-label="'+esc(name+'的头像：'+label+'，换下一张')+'">'+portrait(name)+'<small>换头像</small></button>';
  }
  let voiceHistory=[],previewRole='',previewUrl='';
  // 只缓存用户读到的音色名称。历史 ID 仍取自本机工作区，平台仍决定是否可用。
  let voiceNames=new Map();
  try{voiceNames=new Map(JSON.parse(localStorage.getItem('ez-voice-names')||'[]'));}catch{}
  function setEdited(value){
    dirty=value;
    const button=$('script-save');
    button.textContent=value?'保存修改':'已保存';
    button.dataset.edited=String(value);
  }
  function filterRole(name){
    filter=name;
    $('script-filter').value=name;
    for(const button of $('script-roles').querySelectorAll('[data-filter-role]')){
      button.setAttribute('aria-pressed',String(button.dataset.filterRole===name));
    }
    renderRows();
    $('script-lines').closest('.script-dialogue').scrollTop=0;
  }
  function showCast(open){
    $('cast-panel').hidden=!open;
    $('cast-toggle').setAttribute('aria-expanded',String(open));
    $('script-review').classList.toggle('cast-closed',!open);
  }
  $('cast-toggle').onclick=()=>showCast($('cast-panel').hidden);
  const sound = new Audio();
  const message = value => { $('script-status').textContent = value; };
  function stopSound(){previewRole='';updatePreviewButtons();playbackId++;clearTimeout(gapTimer);sound.pause();if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl='';}sequence=[];playing=null;contextRow=null;if($('script-retake').open&&retakeView)showRetake();}
  async function playNext(token){
    const entry=sequence.shift();if(!entry){if(token===playbackId){stopSound();renderTakes();}return;}
    try{
      playing=entry.id;renderTakes();
      const src=await request('audio',entry.source||{jobId:entry.id});if(token!==playbackId)return;
      sound.src=src;await sound.play();
    }catch(error){if(token===playbackId){stopSound();message('试听失败：'+error.message);if($('script-retake').open&&retakeView)showRetake('试听失败：'+error.message);renderTakes();}}
  }
  sound.onended=()=>{const token=playbackId;gapTimer=setTimeout(()=>playNext(token),(sequence[0]?.gap||0)*1000);};
  sound.onerror=()=>{if(playing){stopSound();message('当前音频无法播放');renderTakes();}};
  function playContext(row){
    const same=contextRow===row.id;stopSound();if(same){renderTakes();return;}
    const i=scene.rows.indexOf(row),around=scene.rows.slice(Math.max(0,i-1),i+2),parts=[];
    for(const r of around){
      const takes=jobs.filter(j=>j.rowId===r.id&&j.status==='complete');
      const take=r===row
        ? takes.find(j=>j.id===(choices.get(r.id)||r.adoption?.jobId))||takes[0]
        : approvedTake(r,takes);
      if(r!==row&&takes.length&&!take)throw Error('请先为邻句「'+r.text+'」采用与当前台词和音色一致的版本');
      if(!take){if(r===row)throw Error('请先试配本句');continue;}
      parts.push({id:take.id,label:r.speaker+' V'+(take.takeNumber||takes.length-takes.indexOf(take)),gap:parts.length?r.leadSeconds||0:0});
    }
    contextRow=row.id;sequence=parts;message('剧本连听 · '+parts.map(p=>p.label).join(' → '));return playNext(playbackId);
  }
  function guard(fn) {
    return async () => {
      if (busy) { if(dlg.open)message('正在处理，请稍候…');return; }
      busy = true; $('script-scenes').disabled = true;$('script-actions').inert=true;
      dlg.querySelector('.script-body').inert = true;
      try { await fn(); } catch (error) { if(dlg.open){message(error.message);activity.add({message:error.message,error:true,context:scene?.title||'剧本分析配音'});}else toast(error.message,true); }
      finally { busy = false;$('script-actions').inert=false; dlg.querySelector('.script-body').inert = false; $('script-scenes').disabled = false; }
    };
  }
  const cues={whispers:'低声',shouts:'喊出',crying:'哽咽',curious:'试探',sighs:'叹气',laughs:'笑出声',hesitates:'迟疑',calmly:'平静',angrily:'愤怒',relieved:'释然'};
  const names = () => [...new Set(scene.rows.map(row => row.speaker))];
  const visible = () => scene.rows.filter(row => !filter || row.speaker === filter);
  const director=createDirector({
    rows:()=>scene.rows,getRow:id=>scene.rows.find(r=>r.id===id),notify:message,
    dirty:()=>{setEdited(true);renderTakes();},
    navigate:id=>{const el=[...$('script-lines').children].find(el=>el.dataset.id===id);if(el){const details=el.querySelector('.line-director');details.open=true;details.querySelector('summary').focus({preventScroll:true});el.scrollIntoView({block:'start'});}}
  });
  director.bind($('script-lines'));
  $('script-lines').addEventListener('toggle',event=>{
    if(event.target.matches('.line-director')&&scene)renderTakes();
  },true);
  function updatePreviewButtons(){
    for(const button of $('script-roles').querySelectorAll('[data-preview-role]')){
      const role=button.dataset.previewRole,active=role===previewRole;
      button.disabled=!voiceMap.get(role);
      button.textContent=active?'停止样音':'▶ 试听音色';
      button.setAttribute('aria-pressed',String(active));
    }
  }
  function renderRoles() {
    if (!names().includes(filter)) filter = '';
    $('script-filter').innerHTML = '<option value="">全部角色</option>'+names().map(n=>'<option>'+esc(n)+'</option>').join('');
    $('script-filter').value = filter;
    const counts=new Map();
    for(const row of scene.rows)counts.set(row.speaker,(counts.get(row.speaker)||0)+1);
    $('script-roles').innerHTML = names().map(n=>{
      const tuning=roleSettings.get(n)||{stability:0.5,similarity_boost:0.75};
      const chosen=voiceMap.get(n)||'';
      const reuse=new Map();
      for(const [role,id] of [...voiceMap].filter(([role])=>role!==n))if(id)reuse.set(id,role);
      for(const {speaker,voiceId} of voiceHistory)if(!reuse.has(voiceId))reuse.set(voiceId,speaker);
      const custom=chosen&&!voices.some(v=>v.id===chosen)&&!reuse.has(chosen);
      const reused=[...reuse].map(([id,role])=>'<option value="'+esc(id)+'" '+(id===chosen?'selected':'')+'>'+esc(role+' · '+(voiceNames.get(id)||voices.find(v=>v.id===id)?.name||id))+'</option>').join('');
      return '<div class="field"><div class="cast-choice">'+portraitButton(n)+'<button type="button" class="cast-name" data-filter-role="'+esc(n)+'" aria-label="只看'+esc(n)+'的对白" aria-pressed="'+(n===filter)+'" title="筛选此角色，再点一次显示全部">'+esc(n)+' <small>'+counts.get(n)+'</small></button><select aria-label="'+esc(n)+'的音色" data-voice-for="'+esc(n)+'"><option value="">选择角色声音</option>'+
        voices.filter(v=>!reuse.has(v.id)).map(v=>'<option value="'+esc(v.id)+'" '+(v.id===chosen?'selected':'')+'>'+esc(v.name)+'</option>').join('')+
        (reused?'<optgroup label="复用角色音色">'+reused+'</optgroup>':'')+'<option value="custom" '+(custom?'selected':'')+'>输入 Voice ID…</option></select></div>'+
        '<button type="button" data-preview-role="'+esc(n)+'">▶ 试听音色</button><button data-enter-voice="'+esc(n)+'" type="button" class="text-button enter-voice" aria-label="为'+esc(n)+'粘贴音色 ID">粘贴音色 ID</button><input aria-label="'+esc(n)+' 的音色 ID" data-speaker="'+esc(n)+'" placeholder="粘贴 Voice ID" '+(custom?'':'hidden')+' value="'+esc(chosen)+'"><details class="role-tuning"><summary>声音精调</summary>'+[['stability','稳定度'],['similarity_boost','音色相似度']].map(([key,label])=>'<label>'+label+' <output>'+Math.round(tuning[key]*100)+'%</output><input type="range" data-tuning="'+key+'" data-role="'+esc(n)+'" aria-label="'+esc(n+' '+label)+'" min="0" max="100" step="1" value="'+Math.round(tuning[key]*100)+'"></label>').join('')+'<button data-reset-role="'+esc(n)+'" type="button">用平台默认值</button></details></div>';
    }).join('');
    updatePreviewButtons();
  }
  let savedLines=new Map();
  const takeFields=r=>JSON.stringify([r.speaker,r.text,PerformanceScore.soundKey(r),roleSettings.get(r.speaker)||null]);
  function rememberLines(){savedLines=new Map((scene?.rows||[]).map(r=>[r.id,{take:takeFields(r),speaker:r.speaker}]));}
  function listEdited(){return !!scene&&scene.rows.some(r=>savedLines.get(r.id)?.speaker!==r.speaker);}
  const pendingReviews=new Set(), auditErrors=new Map();
  function renderReview(){
    if(!scene)return;
    const report=scene.review, loading=pendingReviews.has(scene.id), error=auditErrors.get(scene.id);
    const count=report?.findings.length||0, edited=listEdited();
    $('script-proof-count').textContent=edited?'清单已改':loading?'核查中':error?'待重试':report?(count?count+' 项待核对':'已核对'):'待核查';
    $('script-proof-status').textContent=edited?'保存后可重新核查。':loading?'DeepSeek 正在独立重读原文…':error||(!report?'可用 DeepSeek 逐句复核角色与原文。':count?'请对照原文确认差异。':'原文发言与当前角色清单已核对。');
    $('script-audit').disabled=loading;
    $('script-findings').innerHTML=(loading||error||edited?[]:report?.findings||[]).map((f,i)=>'<div><b>'+esc('原文第 '+f.line+' 行 · '+f.speaker)+'</b><p>'+esc(f.text)+'</p>'+
      (f.kind==='check'?'<small>请对照原文人工核对</small>':'<button data-accept="'+i+'">'+(f.kind==='speaker'?'改归此角色':'补入此句')+'</button>')+'</div>').join('');
  }
  async function auditScene(id){
    if(pendingReviews.has(id))return;
    pendingReviews.add(id);auditErrors.delete(id);renderReview();
    try{
      const review=await request('scriptAudit',{id});
      if(scene?.id===id && review && Array.isArray(review.findings)){
        scene.review=review;
        if(review.findings.length){showCast(true);$('script-proof').open=true;}
      }
    } catch(error){auditErrors.set(id,error.message);if(scene?.id===id){showCast(true);$('script-proof').open=true;}}
    finally{pendingReviews.delete(id);if(scene?.id===id)renderReview();}
  }
  $('script-audit').onclick=guard(async()=>{await save();void auditScene(scene.id);});
  $('script-findings').onclick=guardAccept;
  function guardAccept(e){
    const button=e.target.closest('[data-accept]');if(!button)return;
    const index=Number(button.dataset.accept),stamp=scene.review.stamp;
    return guard(async()=>{
      await save();
      const updated=await request('scriptAccept',{id:scene.id,revision:scene.revision,index,stamp});
      const oldIds=new Set(scene.rows.map(r=>r.id));
      for(const row of updated.rows)if(!oldIds.has(row.id))selected.add(row.id);
      scene=updated;rememberLines();renderReview();renderRoles();renderRows();message('核查修改已保存');
    })();
  }
  $('script-format').innerHTML=Object.entries(PerformanceScore.formats).map(([value,name])=>'<option value="'+value+'">'+esc(name)+'</option>').join('');
  $('script-format').onchange=e=>{scene.outputFormat=e.target.value;setEdited(true);message('此音质用于下次生成，已有录音可继续试听和回填');};
  function renderGaps(){
    if(!$('script-timing').open||!scene)return;
    $('script-gaps').innerHTML=scene.rows.map((r,i)=>'<label><span>'+esc((i+1)+' · '+r.speaker+' · '+r.text)+'</span><input data-gap="'+esc(r.id)+'" type="number" aria-label="第 '+(i+1)+' 句前留白秒数" step="0.01" min="0" max="30" value="'+esc(r.leadSeconds||0)+'"> 秒</label>').join('');
  }
  $('script-timing').ontoggle=renderGaps;
  $('script-gaps').oninput=e=>{if(e.target.dataset.gap){const r=scene.rows.find(r=>r.id===e.target.dataset.gap);r.leadSeconds=e.target.valueAsNumber;setEdited(true);}};
  function renderRows() {
    renderGaps();
    $('script-lines').innerHTML = visible().map(row => {
      const id = esc(row.id);
      return '<article class="script-line" data-id="'+id+'"><div class="script-speaker">'+
        '<input type="checkbox" aria-label="选中本句" data-pick '+(selected.has(row.id)?'checked':'')+'>'+
        portrait(row.speaker)+'<span class="script-number">'+String(scene.rows.indexOf(row)+1).padStart(2,'0')+'</span><input data-field="speaker" aria-label="角色" maxlength="64" value="'+esc(row.speaker)+'"></div>'+
        '<textarea data-field="text" aria-label="台词" maxlength="4000" rows="1">'+esc(row.text)+'</textarea>'+
        director.shell(row,'<div class="script-direction"><span>手写演法</span><input aria-label="情绪与表演" data-field="direction" maxlength="240" placeholder="如：压低声音，句尾别哭出来" value="'+esc(row.direction)+'">'+
        '<select data-field="cue" aria-label="演法标签" title="选择送给 ElevenLabs 的演法标签"><option value="">按指导</option>'+Object.entries(cues).map(([key,label])=>'<option value="'+key+'" '+(row.cue===key?'selected':'')+'>'+label+'</option>').join('')+'</select></div>')+
        (row.temporary?'<button data-discard>移除补句</button>':'')+'<div class="script-takes"></div></article>';
    }).join('');
    $('script-all').checked = visible().length>0 && visible().every(r=>selected.has(r.id));
    director.mount($('script-lines'));
    for(const el of $('script-lines').children){const locked=scene.rows.find(r=>r.id===el.dataset.id)?.scoreLocked;el.querySelectorAll('[data-field=direction],[data-field=cue]').forEach(e=>e.disabled=!!locked);}
    renderTakes();
  }
  function approvedTake(row,takes){
    if(savedLines.get(row.id)?.take!==takeFields(row))return null;
    const voice=voiceMap.get(row.speaker);
    if(row.adoption)return row.adoption.revision===row.revision&&takes.find(j=>j.id===row.adoption.jobId&&j.voiceId===voice);
    const valid=takes.filter(j=>j.revision===row.revision&&j.voiceId===voice);
    return valid.length===1?valid[0]:null;
  }
  function groupJobs(){
    const grouped=new Map();
    for(const job of jobs){
      if(!grouped.has(job.rowId))grouped.set(job.rowId,[]);
      grouped.get(job.rowId).push(job);
    }
    return grouped;
  }
  function fillChoices(grouped=groupJobs()){
    return scene.rows.map(row=>approvedTake(row,(grouped.get(row.id)||[]).filter(j=>j.status==='complete'))?.id||null);
  }
  function renderTakes() {
    const rowsById = new Map(scene.rows.map(r=>[r.id,r]));
    const grouped=groupJobs();
    let revisingLine=false;
    for (const article of $('script-lines').children) {
      const rowJobs = grouped.get(article.dataset.id)||[];
      const takes = rowJobs.filter(j=>j.status==='complete');
      const latest = rowJobs[0];
      const row=rowsById.get(article.dataset.id);
      const oldTake=j=>savedLines.get(row.id)?.take!==takeFields(row)||j.revision!==row?.revision||j.voiceId!==voiceMap.get(row?.speaker);
      const key = choices.get(article.dataset.id)||row.adoption?.jobId||row.preferredJobId;
      const waiting=rowJobs.some(j=>j.id===key&&['running','queued'].includes(j.status));
      const pick = waiting?null:takes.find(j=>j.id===key) || takes[0];
      let html = latest && latest.status!=='complete' ? '<small>'+esc(({queued:'排队中',running:latest.stage||'生成中',failed:'失败',cancelled:'已停止',interrupted:'中断',complete:''})[latest.status] || '')+' '+esc(latest.error||'')+'</small>' : '';
      const hasPlacement=scene.placements?.some(p=>p.jobIds?.some(id=>takes.some(t=>t.id===id)));
      html+='<button data-act title="录下本句表演，用角色音色配音">我来演</button>';
      if(row.performance){
        html+='<button data-mode>'+ (row.performance.enabled?'输入：我的表演':'输入：文字')+'</button><button data-listen-act aria-pressed="'+(playing===row.performance.id)+'">'+(playing===row.performance.id?'停止表演':'听表演')+'</button>';
        if(row.performance.enabled)html+='<button data-generate-act class="performance-primary" '+(['queued','running'].includes(latest?.status)?'disabled':'')+'>按表演配一版</button>';
      }
      if(hasPlacement)html+='<button data-rhythm>对画面</button>';
      if (pick) {
        const inspectorOpen=article.querySelector('.line-director').open;
        const revising=inspectorOpen&&oldTake(pick);
        revisingLine||=revising;
        const editing=inspectorOpen||oldTake(pick);
        const retry='<button data-new class="'+(revising?'revise-primary':'')+'" '+(['queued','running'].includes(latest?.status)?'disabled':'')+'>重配本句</button>';
        const adopted=row.adoption?.jobId===pick.id&&row.adoption?.revision===row.revision&&row.adoption&&savedLines.get(row.id)?.take===takeFields(row)&&pick.voiceId===voiceMap.get(row.speaker);
        const canAdopt=(!pick.text||pick.text===row.text)&&(!pick.speaker||pick.speaker===row.speaker)&&pick.voiceId===voiceMap.get(row.speaker);
        const adoption='<button data-adopt="'+esc(pick.id)+'" '+(adopted||!canAdopt?'disabled':'')+'>'+ (adopted?'已采用':'采用此版')+'</button>';
        const retake=scene.placements?.some(p=>p.jobIds?.some(id=>takes.some(t=>t.id===id)))?'<button data-retake="'+esc(pick.id)+'">原位返修</button>':'';
        html += '<select aria-label="试听版本" data-take>'+takes.map((j,i)=>'<option value="'+esc(j.id)+'" '+(j===pick?'selected':'')+'>版本 '+(j.takeNumber||takes.length-i)+(j.performanceId?' · 表演换声':' · 文字配音')+(row.adoption?.jobId===j.id?(row.adoption.revision===row.revision?' · 已采用':' · 原定版'):'')+(oldTake(j)?' · 旧设置':'')+'</option>').join('')+'</select>'+adoption+retake+
          '<button aria-pressed="'+(playing===pick.id)+'" data-play="'+esc(pick.id)+'">'+(playing===pick.id?'停止试听':'▶ 试听成品')+'</button><button aria-pressed="'+(contextRow===row.id)+'" data-context>'+(contextRow===row.id?'停止连听':'听前后文')+'</button>'+(editing?retry:'')+'<details class="take-more"><summary aria-label="更多录音操作">更多</summary><div>'+(editing?'':retry)+'<button data-notes="'+esc(pick.id)+'">版本演法</button><button data-file="'+esc(pick.id)+'">文件位置</button></div></details>';
      }
      if(!pick && !row.performance?.enabled && !['queued','running'].includes(latest?.status))html+='<button data-first>试配本句</button>';
      const region=article.querySelector('.script-takes');
      if (region.dataset.markup!==html) {
        // 轮询与试听状态会刷新录音工具，保留用户已经展开的版本菜单。
        const wasOpen=region.querySelector('.take-more')?.open;
        const focused=region.contains(document.activeElement)?document.activeElement:null;
        const control=focused?.getAttributeNames().find(name=>['data-play','data-context','data-listen-act','data-take','data-new'].includes(name));
        region.innerHTML=html;region.dataset.markup=html;
        if(wasOpen&&region.querySelector('.take-more'))region.querySelector('.take-more').open=true;
        if(control)region.querySelector('['+control+']')?.focus({preventScroll:true});
      }
    }
    const fillIds=fillChoices(grouped),ready=fillIds.filter(Boolean).length,next=nextStep(fillIds,grouped);
    const picked=visible().filter(row=>selected.has(row.id)).length;
    const allReady=ready>0&&ready===scene.rows.length;
    const running=jobs.some(j=>['queued','running'].includes(j.status));
    let progress=(next?.action==='adopt'?'可回填 ':'已配 ')+ready+' / '+scene.rows.length+' 句';
    $('script-generate').textContent=picked?'生成所选 '+picked+' 句':'生成所选';
    $('script-generate').disabled=!picked;
    $('script-one').disabled=!picked;
    // 整场回填含筛选范围外的角色。只有所有当前版本就绪才突出回填。
    const needsChoice=next?.action==='adopt'||(next?.action==='voice'&&visible().some(r=>selected.has(r.id)&&r.speaker===next.row.speaker));
    const main=allReady?'script-fill':needsChoice?'script-next':ready?'script-generate':'script-one';
    $('script-fill').hidden=!jobs.some(j=>j.status==='complete');
    $('script-fill').disabled=!allReady;
    $('script-next').hidden=!next;
    for(const id of ['script-fill','script-generate','script-one','script-next']){
      const button=$(id);
      button.classList.toggle('stage-primary',id===main&&!revisingLine&&!running&&!button.disabled&&!button.hidden);
    }
    $('script-fill').title=ready===scene.rows.length?'从当前播放头按剧本顺序排列，每个角色一条轨道':'还需完成 '+(scene.rows.length-ready)+' 句当前版本';
    if(next)$('script-next').textContent=next.label;
    if(running){
      const active=jobs.filter(j=>j.status==='running').length;
      const queued=jobs.filter(j=>j.status==='queued').length;
      progress+=' · '+active+' 句处理中'+(queued?' · '+queued+' 句排队':'');
    }
    if($('script-ready').textContent!==progress)$('script-ready').textContent=progress;
    $('script-stop').hidden=!jobs.some(j=>['queued','running'].includes(j.status));
  }
  function nextStep(ids=fillChoices(),grouped=groupJobs()){
    for(let i=0;i<scene.rows.length;i++){
      if(ids[i])continue;
      const row=scene.rows[i],voice=voiceMap.get(row.speaker);
      if(!voice)return {label:'为「'+row.speaker+'」选音色',row,action:'voice'};
      const rowJobs=grouped.get(row.id)||[];
      const takes=rowJobs.filter(j=>j.status==='complete'&&j.voiceId===voice);
      if(takes.some(j=>j.revision===row.revision||j.text===row.text&&j.speaker===row.speaker))
        return {label:'第 '+(i+1)+' 句 · 试听并采用版本',row,action:'adopt'};
      if(!rowJobs.some(j=>['queued','running'].includes(j.status)))
        return {label:'第 '+(i+1)+' 句 · 去生成配音',row,action:'generate'};
    }
    return null;
  }
  $('script-next').onclick=()=>{
    const step=nextStep();if(!step)return;
    if(step.action==='voice'){
      showCast(true);
      [...$('script-roles').querySelectorAll('[data-voice-for]')].find(el=>el.dataset.voiceFor===step.row.speaker)?.focus();
      return;
    }
    filterRole('');
    const article=[...$('script-lines').children].find(el=>el.dataset.id===step.row.id);
    article.scrollIntoView({block:'center'});
    article.querySelector(step.action==='adopt'?'[data-take]':'[data-generate-act],[data-first],[data-new]')?.focus({preventScroll:true});
    message(step.action==='adopt'?'试听本句各版，再点「采用此版」即可用于回填。':'确认本句音色后，点试配或按表演生成。');
  };
  function loadScene(value) {
    stopSound(); director.reset();scene=value;roleSettings.clear();for(const v of scene?.voices||[])if(v.tuning)roleSettings.set(v.speaker,v.tuning);rememberLines();document.body.classList.toggle('has-script-scene',!!scene); setEdited(false); filter=''; choices.clear(); jobs=[];
    $('script-actions').hidden=!scene;$('script-new').hidden=!scene;$('cast-toggle').hidden=!scene;
    $('script-input').hidden=!!scene; $('script-review').hidden=!scene;
    if (!scene) { message('分析后可逐句核对，再生成声音。'); return; }
    selected=new Set(scene.rows.map(r=>r.id)); voiceMap=new Map(scene.voices.map(v=>[v.speaker,v.voiceId]));
    showCast(names().some(name=>!voiceMap.get(name)) || innerWidth>=760 || !!scene.review?.findings?.length);
    $('script-format').value=scene.outputFormat||'mp3_44100_128';
    $('script-original').textContent=scene.source;
    renderReview();renderRoles(); renderRows(); message('已载入 '+scene.rows.length+' 句，可对照原文审稿。');
  }
  async function refreshJobs() {
    if (!scene || !dlg.open || poll) return;
    const id=scene.id; poll=true;
    try { const result=await request('scriptJobs',{id}); if(scene?.id===id&&dlg.open&&JSON.stringify(result)!==JSON.stringify(jobs)){jobs=result;renderTakes();} }
    catch(error){message(error.message);}finally{poll=false;}
  }
  async function scenes(id='') {
    const entries=await request('scriptList');
    document.querySelector('.scene-navigation').hidden=!entries.length&&!scene;
    $('script-scenes').innerHTML='<option value="">＋ 新场次</option>'+entries.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.title)+'</option>').join('');
    $('script-scenes').value=id;
  }
  async function save() {
    if (!scene || !dirty) return;
    const result=await request('scriptSave',{id:scene.id,revision:scene.revision,outputFormat:scene.outputFormat||'mp3_44100_128',rows:scene.rows.map(r=>({...r,id:r.temporary?'':r.id})),voices:names().map(speaker=>({speaker,voiceId:voiceMap.get(speaker)||'',...(roleSettings.has(speaker)?{tuning:roleSettings.get(speaker)}:{})}))});
    selected=new Set(result.rows.filter((r,i)=>selected.has(scene.rows[i].id)).map(r=>r.id));
    voiceHistory=[...new Map([...voiceHistory,...result.voices.filter(v=>v.voiceId)].map(v=>[v.voiceId,v])).values()];
    scene=result;setEdited(false);rememberLines();renderReview();renderRoles();renderRows();
  }
  async function generate(mode, only) {
    const ids=only?[only]:visible().filter(r=>selected.has(r.id)).map(r=>r.id);
    const indexes=(mode==='one'?ids.slice(0,1):ids).map(id=>scene.rows.findIndex(r=>r.id===id));
    if(!indexes.length)throw Error('请勾选要配音的台词');
    await save();
    const rowIds=indexes.map(i=>scene.rows[i].id);
    await refreshJobs();
    const uncertain=jobs.filter(j=>rowIds.includes(j.rowId)&&j.submissionPending&&['failed','interrupted','cancelled'].includes(j.status));
    if(uncertain.length&&!window.confirm('上次生成可能已计费。核对平台用量后，仍要重新提交吗？'))return;
    const result=await request('scriptGenerate',{id:scene.id,revision:scene.revision,rowIds,force:mode==='new',acknowledgeUncertain:uncertain.map(j=>j.id)});
    if(mode==='new')for(const id of rowIds)choices.delete(id);
    if(mode==='performance'&&result[0]?.id)choices.set(rowIds[0],result[0].id);
    message('已处理 '+result.length+' 句，可在句下查看生成状态和版本。');await refreshJobs();
  }
  function showWorkflow(script){
    document.body.classList.toggle('is-script',script);
    $('workspace-toggle').setAttribute('aria-controls',script?'script-dialog':'workbench');
    $('script-open').setAttribute('aria-pressed',String(script));
    $('script-close').setAttribute('aria-pressed',String(!script));
  }
  const openScript=guard(async()=>{
    if(dlg.open)return;
    if(demo)throw Error('请在已安装的插件中使用剧本配音');
    await flushEdits();
    // 剧本和时间线共用窗口顶部的模式切换，原来选中的时间线批次继续留在后台。
    dlg.show();showWorkflow(true);if(!scene)loadScene(null);
    const recent=await request('scriptVoiceHistory');voiceHistory=Array.isArray(recent)?recent:[];
    await scenes(scene?.id);await refreshJobs();clearInterval(timer);timer=setInterval(refreshJobs,1200);
  });
  $('script-open').onclick=async()=>{await openScript();if(dlg.open&&!scene)$('script-source').focus();};
  const newScript=guard(async()=>{
    await save();$('script-scenes').value='';loadScene(null);
  });
  $('script-new').onclick=async()=>{await newScript();if(!scene)$('script-source').focus();};
  const analyze=manual=>guard(async()=>{
    message(manual?'正在导入台词…':'DeepSeek 正在分析本场剧本…');
    const control=manual?$('script-manual'):$('script-analyze'),label=control.textContent;
    control.textContent=manual?'正在导入…':'正在分析剧本…';$('script-feedback').setAttribute('aria-busy','true');
    try{
    const draft=await request('scriptAnalyze',{manual,title:$('script-name').value,source:$('script-source').value});
    await scenes(draft.id);loadScene(draft);if(!manual)void auditScene(draft.id);
    $('script-source').value='';$('script-name').value='';syncInputDraft();
    }finally{control.textContent=label;$('script-feedback').removeAttribute('aria-busy');}
  });
  $('script-analyze').onclick=analyze(false);$('script-manual').onclick=analyze(true);
  function syncInputDraft(){
    const source=$('script-source').value,title=$('script-name').value;
    const lines=source.split(/\r?\n/).filter(line=>line.trim());
    // 仅对格式明确的逐行对白提升直接导入；自由剧本继续优先分析。
    const structured=lines.length>0&&lines.length<=200&&lines.every(line=>{
      const parts=line.trim().split(/[：:]/u);
      return parts.length===2&&parts[0].trim().length>0&&parts[0].length<=64&&parts[1].trim().length>0&&parts[1].trim().length<=4000;
    });
    const manual=$('script-manual'),analyze=$('script-analyze');
    manual.classList.toggle('primary',structured);manual.classList.toggle('text-button',!structured);
    analyze.classList.toggle('primary',!structured);analyze.classList.toggle('text-button',structured);
    manual.textContent=structured?'直接导入 '+lines.length+' 句':'按「角色：台词」直接导入';
    analyze.textContent=structured?'用 AI 分析演法':'分析剧本';
    const first=structured?manual:analyze,second=structured?analyze:manual;
    if(first.nextElementSibling!==second)second.before(first);
    try{
      if(source||title)localStorage.setItem('ez-script-input',JSON.stringify({source,title}));
      else localStorage.removeItem('ez-script-input');
    }catch{}
  }
  try{
    const draft=JSON.parse(localStorage.getItem('ez-script-input'));
    if(draft){$('script-source').value=draft.source||'';$('script-name').value=draft.title||'';}
  }catch{}
  syncInputDraft();
  $('script-source').addEventListener('input',syncInputDraft);
  $('script-name').addEventListener('input',syncInputDraft);
  window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
  $('script-scenes').onchange=guard(async()=>{const id=$('script-scenes').value;
    try {await save();const draft=id?await request('scriptOpen',{id}):null;loadScene(draft);await refreshJobs();}
    catch(error){$('script-scenes').value=scene?.id||'';throw error;}
  });
  $('script-filter').onchange=()=>{filterRole($('script-filter').value);};
  $('script-all').onchange=()=>{for(const r of visible())$('script-all').checked?selected.add(r.id):selected.delete(r.id);renderRows();};
  $('script-roles').onclick=e=>{
    const cycle=e.target.closest('[data-portrait-role]');
    if(cycle)return guard(async()=>{
      const speaker=cycle.dataset.portraitRole,index=(portraitIndex(speaker)+1)%portraitLabels.length;
      if(![...savedLines.values()].some(saved=>saved.speaker===speaker))await save();
      scene.portraits=await request('scriptSetPortrait',{id:scene.id,speaker,index});
      renderRoles();
      // 只替换对白行里的图片，保留演法面板、试听版本和当前滚动位置。
      for(const row of $('script-lines').children){
        if(row.querySelector('[data-field=speaker]').value===speaker)row.querySelector('.cast-portrait').className='cast-portrait portrait-'+index;
      }
      message('已保存「'+speaker+'」的头像 · '+portraitLabels[index]);
    })().then(()=>[...$('script-roles').querySelectorAll('[data-portrait-role]')].find(b=>b.dataset.portraitRole===cycle.dataset.portraitRole)?.focus({preventScroll:true}));
    const preview=e.target.closest('[data-preview-role]');
    if(preview){
      const role=preview.dataset.previewRole,id=voiceMap.get(role),same=role===previewRole;
      stopSound();if(same||!id)return;
      const token=playbackId;previewRole=role;updatePreviewButtons();message('正在读取「'+role+'」的官方样音…');
      request('scriptVoicePreview',{voiceId:id}).then(async bytes=>{
        if(token!==playbackId)return;previewUrl=URL.createObjectURL(new Blob([bytes],{type:'audio/mpeg'}));sound.src=previewUrl;playing='preview';await sound.play();
        if(token===playbackId)message('正在试听「'+role+'」的音色样音');
      }).catch(error=>{if(token===playbackId){stopSound();message(error.message);}});
      return;
    }
    const filterButton=e.target.closest('[data-filter-role]');
    if(filterButton){const name=filterButton.dataset.filterRole;filterRole(filter===name?'':name);return;}
    const role=e.target.dataset.enterVoice;
    if(role){const field=e.target.closest('.field'),input=field.querySelector('[data-speaker]');field.querySelector('select').value='custom';input.hidden=false;input.value=voiceMap.get(role)||'';input.focus();input.select();return;}
    const name=e.target.dataset.resetRole;if(!name)return;roleSettings.delete(name);setEdited(true);renderRoles();renderTakes();message('本角色将使用平台默认参数');};
  $('script-roles').onchange=e=>{
    if(e.target.dataset.tuning){
      const el=e.target,role=el.dataset.role,tuning={stability:0.5,similarity_boost:0.75,...roleSettings.get(role)};
      tuning[el.dataset.tuning]=Number(el.value)/100;roleSettings.set(role,tuning);setEdited(true);renderTakes();return;
    }
    const name=e.target.dataset.voiceFor;if(!name)return;
    const input=e.target.closest('.field').querySelector('input');
    const custom=e.target.value==='custom';input.hidden=!custom;input.value=custom?'':e.target.value;
    voiceMap.set(name,input.value);setEdited(true);if(custom)input.focus();else renderRoles();stopSound();renderTakes();
  };
  $('script-roles').oninput=e=>{if(e.target.dataset.tuning){e.target.closest('label').querySelector('output').textContent=e.target.value+'%';return;}if(!e.target.dataset.speaker)return;voiceMap.set(e.target.dataset.speaker,e.target.value.trim());stopSound();setEdited(true);renderTakes();};
  $('script-roles').addEventListener('focusin',e=>{
    const select=e.target;if(!select.dataset.voiceFor)return;
    const added=new Set([...select.options].map(option=>option.value));
    for(const [name,id] of voiceMap){
      if(!id||name===select.dataset.voiceFor||added.has(id))continue;
      select.add(new Option('复用 '+name+' · '+id,id));added.add(id);
    }
  });
  $('script-lines').oninput=e=>{const article=e.target.closest('article');if(!article)return;
    const row=scene.rows.find(r=>r.id===article.dataset.id);
    if(e.target.dataset.field){if(e.target.dataset.field==='text')director.editText(row,e.target.value);row[e.target.dataset.field]=e.target.value;setEdited(true);renderTakes();if(e.target.dataset.field==='speaker')renderReview();if(['text','direction','cue'].includes(e.target.dataset.field))director.update(article);}
    if(e.target.hasAttribute('data-pick')){e.target.checked?selected.add(row.id):selected.delete(row.id);$('script-all').checked=visible().every(r=>selected.has(r.id));renderTakes();}
  };
  $('script-lines').onchange=e=>{if(e.target.dataset.field==='speaker')renderRoles();
    if(e.target.hasAttribute('data-take')){stopSound();choices.set(e.target.closest('article').dataset.id,e.target.value);renderTakes();}};
  let proposal=null;
  const proposalDialog=$('script-proposal');
  $('adopt-proposal').onclick=()=>{
    const row=scene?.rows.find(r=>r.id===proposal?.rowId);
    if(!row||row.scoreLocked||scene.id!==proposal.sceneId||scene.revision!==proposal.revision){proposalDialog.close();message('本句已变更，请重新获取建议');return;}
    row.score=proposal.score;row.cue='';row.scoreWarnings=proposal.warnings;row.scoreWarningsReviewed=!proposal.warnings.length;setEdited(true);renderRows();proposalDialog.close();message('已采用建议。试听新演法请点本句的试配按钮');
  };
  // 每个对白只展开自己的录音菜单，点击另一个操作时及时收起。
  dlg.addEventListener('click',e=>{
    for(const menu of dlg.querySelectorAll('.take-more[open]'))if(!menu.contains(e.target)||e.target.closest('button'))menu.open=false;
  },true);
  $('script-lines').onclick=e=>{const button=e.target.closest('button');if(!button)return;
    // 试听只读。等待音频时也可以停止、换句，或继续编辑和打开菜单。
    if(button.matches('[data-play],[data-context],[data-listen-act]')){
      const row=scene.rows.find(r=>r.id===button.closest('article').dataset.id);
      if(button.hasAttribute('data-context')){
        try{return playContext(row);}catch(error){message(error.message);renderTakes();return;}
      }
      const id=button.dataset.play||row.performance.id,same=playing===id;
      stopSound();
      if(same){renderTakes();return;}
      sequence=[{id,source:button.dataset.play?{jobId:id}:{scriptId:scene.id,rowId:row.id,performance:true}}];
      return playNext(playbackId);
    }
    if(!button.hasAttribute('data-suggest')&&director.click(button,button.closest('article')))return;return guard(async()=>{
    const target=button;
    if(target.hasAttribute('data-discard')){
      const id=target.closest('article').dataset.id;
      scene.rows=scene.rows.filter(row=>row.id!==id||!row.temporary);
      selected.delete(id);renderReview();renderRoles();renderRows();return;
    }
    if(target.hasAttribute('data-suggest')){
      // 新补录的句子保存后才取得正式 ID。
      const index=scene.rows.findIndex(r=>r.id===target.closest('article').dataset.id);await save();
      const rowId=scene.rows[index].id;message('正在通读前后文，准备本句建议…');
      const {score,scoreWarnings=[]}=await request('scriptSuggest',{id:scene.id,rowId,revision:scene.revision});
      proposal={rowId,score,warnings:scoreWarnings,sceneId:scene.id,revision:scene.revision};
      const row=scene.rows.find(r=>r.id===rowId);proposalDialog.querySelector('pre').textContent=[score.before+' → '+score.state,score.trigger,PerformanceScore.delivery(row.text,score),...scoreWarnings].join('\n\n');
      proposalDialog.showModal();message('本句建议已就绪');
    }
    if(['data-act','data-mode','data-generate-act','data-rhythm'].some(a=>target.hasAttribute(a))){
      const index=scene.rows.findIndex(r=>r.id===target.closest('article').dataset.id);await save();const row=scene.rows[index];
      if(target.hasAttribute('data-act'))return capture(row,'performance');
      if(target.hasAttribute('data-mode')){scene=await request('scriptPerformanceMode',{id:scene.id,revision:scene.revision,rowId:row.id,enabled:!row.performance.enabled});rememberLines();renderRows();return;}
      if(target.hasAttribute('data-generate-act'))return generate('performance',row.id);
      if(target.hasAttribute('data-rhythm'))return openRhythm(row);
    }
    if(target.dataset.adopt){
      const rowId=target.closest('article').dataset.id,jobId=target.dataset.adopt;await save();
      scene=await request('scriptAdopt',{id:scene.id,revision:scene.revision,rowId,jobId});rememberLines();renderTakes();message('已记住采用的录音，重开本场仍会使用这版');return;
    }
    if(target.dataset.retake){
      const jobId=target.dataset.retake,rowId=target.closest('article').dataset.id;await save();
      const query={id:scene.id,revision:scene.revision,rowId,jobId};
      const state=await request('scriptRetake',{...query,action:'inspect'});
      retakeView={query:{...query,projectId:state.projectId,timelineId:state.timelineId},state};stopSound();
      $('retake-line').textContent=scene.rows.find(r=>r.id===rowId).text;
      showRetake();$('script-retake').showModal();return;
    }
    if(target.dataset.notes){
      const data=await request('scriptTakeNotes',{id:scene.id,jobId:target.dataset.notes});
      const out=$('script-take-preview');out.querySelector('pre').textContent=data.taggedText+'\n\n请求源音：'+PerformanceScore.formats[data.outputFormat||'mp3_44100_128']+(data.sourceAudio?'\n实测源音：'+data.sourceAudio.codec+' · '+data.sourceAudio.sampleRate+' Hz':'')+(data.score?'\n\n同角色状态：'+data.score.before+' → '+data.score.state+'\n转折依据：'+data.score.trigger+'\n关键词与落点：'+(data.score.marks.map(m=>m.word+' · '+(PerformanceScore.tags[m.tag]||'关键词')).join('，')||'无'):'')+(data.tuning?'\n稳定度 '+data.tuning.stability+' · 音色相似度 '+data.tuning.similarity_boost:'');out.showModal();
    }
    if(target.dataset.file)await request('revealOutput',{jobId:target.dataset.file});
    if(target.hasAttribute('data-first'))await generate('one',target.closest('article').dataset.id);
    if(target.hasAttribute('data-new'))await generate('new',target.closest('article').dataset.id);
  })();};
  async function capture(row,kind){
    const breath=kind==='breath',voice=voiceMap.get(row.speaker);
    if(!breath&&!voice)throw Error('请先为'+row.speaker+'选择角色音色');
    stopSound();playRequest++;for(const audio of document.querySelectorAll('audio'))audio.pause();const query={id:scene.id,rowId:row.id,revision:scene.revision,kind};
    await performanceRecorder.open({...row,text:breath?'只录一口呼吸，落点从录音开头计算。':row.text,voiceLabel:breath?'独立呼吸原声':row.speaker+' · '+(voices.find(v=>v.id===voice)?.name||voice)},
      {saveMethod:'scriptCapture',target:query,hint:breath?'录音保存在本机，之后可按画面逐帧放置。':'照着台词演一遍。保存后点「按表演配一版」。',onSaved:updated=>{
        if(!scene||scene.id!==updated.id)return;scene=updated;rememberLines();renderRows();
        const note=updated.rows.find(r=>r.id===row.id)[kind].warning||(breath?'呼吸已保存，选好画面帧后点放置':'表演已保存，点「按表演配一版」生成');
        message(note);if(!breath){const button=[...$('script-lines').children].find(el=>el.dataset.id===row.id)?.querySelector('[data-generate-act]');button?.focus();}
        if(breath&&rhythmView){rhythmView.query.revision=scene.revision;rhythmShow(note);}
      }});
  }
  const rhythmDialog=$('rhythm-dialog');let rhythmView=null,rhythmBusy=false;
  function rhythmShow(note=''){
    const {state,rowId}=rhythmView,stored=scene.rows.find(r=>r.id===rowId)?.breath,offset=state.frame-state.lineStart;
    $('rhythm-offset').value=offset;$('rhythm-tc').textContent=state.timecode;
    $('rhythm-picture').hidden=!state.picture;if(state.picture)$('rhythm-picture').src=state.picture;
    $('rhythm-empty').textContent=state.picture?'':state.pictureMessage;
    $('rhythm-record').disabled=state.breathStart!==null;$('rhythm-place').disabled=!stored&&state.breathStart===null;
    const canMove=state.capabilities?.move!==false;
    $('rhythm-move').disabled=!canMove;
    if(!canMove&&state.breathStart!==null)$('rhythm-place').disabled=true;
    $('rhythm-remove').disabled=state.breathStart===null&&!state.pendingBreath;$('rhythm-home').disabled=!canMove||state.home===state.lineStart;
    $('rhythm-status').textContent=[note,canMove?'':'当前达芬奇不支持脚本移动剪点，可用监看器定位',offset<0?'提前 '+(-offset)+' 帧':offset>0?'延后 '+offset+' 帧':'当前句首',state.breathStart===null?'':('呼吸距句首 '+(state.breathStart-state.lineStart)+' 帧')].filter(Boolean).join(' · ');
  }
  async function openRhythm(row){
    const query={id:scene.id,rowId:row.id,revision:scene.revision},state=await request('scriptRetake',{...query,action:'rhythmOpen'});
    rhythmView={rowId:row.id,query:{...query,projectId:state.projectId,timelineId:state.timelineId},state};
    $('rhythm-line').textContent=row.speaker+' · '+row.text;$('rhythm-breath').open=false;$('rhythm-pause').open=false;rhythmShow();rhythmDialog.showModal();
  }
  async function rhythmAction(which){
    if(!rhythmView||rhythmBusy)return;
    const {state,query,rowId}=rhythmView;
    if(which==='record'){await capture(scene.rows.find(r=>r.id===rowId),'breath');return;}
    const offset=$('rhythm-offset').valueAsNumber;if(!Number.isInteger(offset)){rhythmShow('请输入整帧');return;}
    const frame=which==='home'?state.home:state.lineStart+offset+(which==='prev'?-1:which==='next'?1:0);
    const action=({head:'rhythmHead',edit:'editPause',seek:'rhythmSeek',move:'moveDialogue',home:'moveDialogue',place:'placeBreath',remove:'removeBreath'})[which]||'rhythmFrame';
    rhythmBusy=true;rhythmDialog.querySelector('.rhythm-body').inert=true;rhythmDialog.querySelector('.modal-heading button').disabled=true;
    $('rhythm-status').textContent='正在核对画面和剪点…';
    try{const next=await request('scriptRetake',{...query,action,frame,activeId:state.activeId,delta:$('pause-frames').valueAsNumber,expected:which==='place'||which==='remove'?state.breathStart:state.lineStart});
      if(next.pauseTake){choices.set(rowId,next.pauseTake);await refreshJobs();}
      rhythmView.state=next;rhythmShow(({edit:'已存为备选，可在原位返修中对比',seek:'监看器已定位',move:'已移动本句',home:'已还原句首',place:'已放置呼吸',remove:'已移出呼吸'})[which]);
    }catch(error){rhythmShow(error.message);}
    finally{rhythmBusy=false;rhythmDialog.querySelector('.rhythm-body').inert=false;rhythmDialog.querySelector('.modal-heading button').disabled=false;}
  }
  for(const id of ['prev','next','head','peek','seek','edit','move','home','record','place','remove'])$('rhythm-'+id).onclick=()=>rhythmAction(id).catch(error=>rhythmShow(error.message));
  rhythmDialog.oncancel=e=>{if(rhythmBusy)e.preventDefault();};
  rhythmDialog.onclose=()=>{rhythmView=null;$('rhythm-picture').removeAttribute('src');};
  let retakeView=null,retakeBusy=false;
  const retakeModal=$('script-retake');
  function showRetake(note){
    if(note!==undefined)retakeView.note=note;
    const {query,state}=retakeView;
    const name=id=>{const list=jobs.filter(j=>j.rowId===query.rowId&&j.status==='complete'),i=list.findIndex(j=>j.id===id);return i<0?'待核对':'V'+(list[i].takeNumber||list.length-i);};
    const targetSeconds=state.frames/state.fps,ratio=state.sourceSeconds/targetSeconds;
    const fit=ratio>1.35?'所选录音过长，请缩短台词或重新配音':ratio>1.005?'原位使用时加速 '+Math.round((ratio-1)*100)+'%':ratio<0.995?'原位使用时尾部补静音':'';
    $('retake-status').textContent=[retakeView.note,state.timecode+' · '+state.frames+' 帧','时间线 '+name(state.activeId)+' ／ 所选 '+name(query.jobId),fit].filter(Boolean).join('　');
    $('retake-use').disabled=!state.pending&&state.activeId===query.jobId;$('retake-restore').disabled=!state.pending&&state.activeId===state.baseId;
    $('retake-listen-base').textContent=playing===state.baseId?'停止原版':'试听原版';
    $('retake-listen-new').textContent=playing===query.jobId?'停止所选':'试听所选';
  }
  for(const [id,action] of [['retake-use','use'],['retake-restore','original'],['retake-locate','locate'],['retake-listen-base','base'],['retake-listen-new','new']]){
    $(id).onclick=async()=>{
      if(retakeBusy||!retakeView)return;
      const {query,state}=retakeView;
      if(action==='base'||action==='new'){
          const jobId=action==='base'?state.baseId:query.jobId,same=playing===jobId;stopSound();
          if(!same){sequence=[{id:jobId}];await playNext(playbackId);}if(retakeView)showRetake();return;
      }
      retakeBusy=true;stopSound();
      try{
        retakeModal.setAttribute('aria-busy','true');retakeModal.querySelectorAll('button').forEach(b=>b.disabled=true);
        $('retake-status').textContent='正在核对原剪点…';
        const result=await request('scriptRetake',{...query,action});
        retakeView.state=result;const label=action==='locate'?'已定位镜头':action==='original'?'已恢复原版':'已启用所选版';
        showRetake(label);activity.add({message:label,detail:result.timecode,context:scene.title});
      }catch(error){showRetake(error.message);activity.add({message:error.message,context:scene.title,error:true});}
      finally{retakeBusy=false;retakeModal.removeAttribute('aria-busy');retakeModal.querySelectorAll('button:not(#retake-use):not(#retake-restore)').forEach(b=>b.disabled=false);}
    };
  }
  retakeModal.oncancel=e=>{if(retakeBusy)e.preventDefault();};
  retakeModal.onclose=()=>{stopSound();retakeView=null;renderTakes();};
  $('script-add').onclick=()=>{const row={id:crypto.randomUUID(),temporary:true,speaker:filter||'待定',text:'',direction:''};scene.rows.push(row);setEdited(true);selected.add(row.id);renderReview();renderRoles();renderRows();$('script-lines').lastElementChild.querySelector('textarea').focus();};
  $('script-eleven-library').onclick=guard(async()=>{await request('openElevenVoices');message('已打开音色库。官网点「⋯ → Copy voice ID」，回来粘贴到角色。');});
  $('script-voices').onclick=guard(async()=>{
    message('正在读取 ElevenLabs 音色…');
    const loaded=await request('voices',{provider:'eleven'});
    voices=[...new Map([...voices,...loaded].map(v=>[v.id,v])).values()];
    for(const voice of loaded)voiceNames.set(voice.id,voice.name);
    try{localStorage.setItem('ez-voice-names',JSON.stringify([...voiceNames].slice(-1000)));}catch{}
    renderRoles();message('已读取 '+loaded.length+' 个音色');
  });
  $('script-save').onclick=guard(async()=>{await save();message('本场修改已保存');});
  $('script-one').onclick=guard(()=>generate('one'));$('script-generate').onclick=guard(()=>generate('batch'));
  $('script-fill').onclick=guard(async()=>{
    await save();await refreshJobs();
    const ids=fillChoices();if(ids.some(id=>!id))throw Error('请先完成全场当前版本的配音');
    message('正在按角色回填…');
    const r=await request('scriptFill',{id:scene.id,revision:scene.revision,jobIds:ids});
    if(r.placements){scene.placements=r.placements;renderTakes();}
    const summary=r.timeline+' · '+r.roles+' 条角色轨 · 新增 '+r.added+' 句'+(r.existing?'，已有 '+r.existing+' 句':'');
    message(summary);activity.add({message:'剧本回填完成',detail:summary,context:scene.title});
  });
  $('script-stop').onclick=guard(async()=>{await request('scriptStop',{id:scene.id});await refreshJobs();message('已停止本场生成');});
  const close=guard(async()=>{
    try { await save(); }
    catch(error) {
      if(!window.confirm(error.message+'。要放弃本次未保存的编辑并关闭吗？'))throw error;
      loadScene(await request('scriptOpen',{id:scene.id}));
    }
    stopSound();clearInterval(timer);dlg.close();showWorkflow(false);$('script-close').focus();
  });
  $('script-close').onclick=()=>{if(dlg.open)return close();$('add-playhead').focus();};
  dlg.oncancel=e=>{e.preventDefault();close();};
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&dlg.open&&!e.defaultPrevented&&!document.querySelector('dialog:modal')){
      e.preventDefault();close();
    }
  });
})();
