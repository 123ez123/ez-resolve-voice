'use strict';
(() => {
  const dlg = $('script-dialog');
  let scene, voices = [], jobs = [], busy = false, dirty = false, timer, poll = false;
  let selected = new Set(), filter = '', choices = new Map(), voiceMap = new Map();
  let playing = null;
  const sound = new Audio();
  const message = value => { $('script-status').textContent = value; };
  function stopSound() { sound.pause(); playing = null; }
  sound.onended = () => { playing = null; renderTakes(); };
  function guard(fn) {
    return async () => {
      if (busy) return;
      busy = true; $('script-scenes').disabled = true;
      dlg.querySelector('.script-body').inert = true;
      try { await fn(); } catch (error) { if(dlg.open)message(error.message);else toast(error.message,true); }
      finally { busy = false; dlg.querySelector('.script-body').inert = false; $('script-scenes').disabled = false; }
    };
  }
  const names = () => [...new Set(scene.rows.map(row => row.speaker))];
  const visible = () => scene.rows.filter(row => !filter || row.speaker === filter);
  function renderRoles() {
    if (!names().includes(filter)) filter = '';
    $('script-filter').innerHTML = '<option value="">全部角色</option>'+names().map(n=>'<option>'+esc(n)+'</option>').join('');
    $('script-filter').value = filter;
    $('script-roles').innerHTML = names().map(n=>'<label class="field"><span>'+esc(n)+'</span><input data-speaker="'+esc(n)+'" list="script-voice-list" placeholder="选择或输入音色 ID" value="'+esc(voiceMap.get(n)||'')+'"></label>').join('');
  }
  function renderRows() {
    $('script-lines').innerHTML = visible().map(row => {
      const id = esc(row.id);
      return '<article class="script-line" data-id="'+id+'"><label><input type="checkbox" data-pick '+(selected.has(row.id)?'checked':'')+'> 选中</label>'+
        '<label class="field"><span>角色</span><input data-field="speaker" maxlength="64" value="'+esc(row.speaker)+'"></label>'+
        '<label class="field"><span>台词</span><textarea data-field="text" maxlength="4000" rows="2">'+esc(row.text)+'</textarea></label>'+
        '<label class="field"><span>表演指导</span><input data-field="direction" maxlength="240" value="'+esc(row.direction)+'"></label>'+
        (row.temporary?'<button data-discard>移除补句</button>':'')+'<div class="script-takes"></div></article>';
    }).join('');
    $('script-all').checked = visible().length>0 && visible().every(r=>selected.has(r.id));
    renderTakes();
  }
  function renderTakes() {
    const rowsById = new Map(scene.rows.map(r=>[r.id,r]));
    for (const article of $('script-lines').children) {
      const rowJobs = jobs.filter(j=>j.rowId===article.dataset.id);
      const takes = rowJobs.filter(j=>j.status==='complete');
      const latest = rowJobs[0];
      const row=rowsById.get(article.dataset.id);
      const oldTake=j=>j.revision!==row?.revision||j.voiceId!==voiceMap.get(row?.speaker);
      const key = choices.get(article.dataset.id);
      const pick = takes.find(j=>j.id===key) || takes[0];
      let html = latest ? '<small>'+esc(({queued:'排队中',running:'生成中',failed:'失败',cancelled:'已停止',interrupted:'中断',complete:'生成完成'})[latest.status] || '')+' '+esc(latest.error||'')+'</small>' : '';
      if (pick) {
        html += '<select aria-label="试听版本" data-take>'+takes.map((j,i)=>'<option value="'+esc(j.id)+'" '+(j===pick?'selected':'')+'>版本 '+(takes.length-i)+(oldTake(j)?' · 旧设置':'')+'</option>').join('')+'</select>'+
          '<button data-play="'+esc(pick.id)+'">'+(playing===pick.id?'停止试听':'试听')+'</button><button data-file="'+esc(pick.id)+'">文件位置</button><button data-new>再配一版</button>';
      }
      const region=article.querySelector('.script-takes');
      if (region.dataset.markup!==html) { region.innerHTML=html; region.dataset.markup=html; }
    }
    $('script-stop').hidden=!jobs.some(j=>['queued','running'].includes(j.status));
  }
  function loadScene(value) {
    stopSound(); scene=value; dirty=false; filter=''; choices.clear(); jobs=[];
    $('script-input').hidden=!!scene; $('script-review').hidden=!scene;
    if (!scene) { message('分析后可逐句核对，再生成声音。'); return; }
    selected=new Set(scene.rows.map(r=>r.id)); voiceMap=new Map(scene.voices.map(v=>[v.speaker,v.voiceId]));
    $('script-original').textContent=scene.source;
    renderRoles(); renderRows(); message('已载入 '+scene.rows.length+' 句，可对照原文审稿。');
  }
  async function refreshJobs() {
    if (!scene || !dlg.open || poll) return;
    const id=scene.id; poll=true;
    try { const result=await request('scriptJobs',{id}); if(scene?.id===id&&dlg.open){jobs=result;renderTakes();} }
    catch(error){message(error.message);}finally{poll=false;}
  }
  async function scenes(id='') {
    const entries=await request('scriptList');
    $('script-scenes').innerHTML='<option value="">＋ 新场次</option>'+entries.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.title)+'</option>').join('');
    $('script-scenes').value=id;
  }
  async function save() {
    if (!scene || !dirty) return;
    const result=await request('scriptSave',{id:scene.id,revision:scene.revision,rows:scene.rows.map(r=>({...r,id:r.temporary?'':r.id})),voices:names().map(speaker=>({speaker,voiceId:voiceMap.get(speaker)||''}))});
    selected=new Set(result.rows.filter((r,i)=>selected.has(scene.rows[i].id)).map(r=>r.id));
    scene=result;dirty=false;renderRoles();renderRows();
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
    message('已处理 '+result.length+' 句，可在句下查看生成状态和版本。');await refreshJobs();
  }
  $('script-open').onclick=guard(async()=>{
    await flushEdits();
    if(demo)throw Error('请在已安装的插件中使用剧本配音');
    dlg.showModal();await scenes(scene?.id);if(!scene)loadScene(null);
    await refreshJobs();clearInterval(timer);timer=setInterval(refreshJobs,1200);
  });
  const analyze=manual=>guard(async()=>{
    message(manual?'正在导入台词…':'DeepSeek 正在分析本场剧本…');
    const draft=await request('scriptAnalyze',{manual,title:$('script-name').value,source:$('script-source').value});
    await scenes(draft.id);loadScene(draft);$('script-source').value='';$('script-name').value='';
  });
  $('script-analyze').onclick=analyze(false);$('script-manual').onclick=analyze(true);
  $('script-scenes').onchange=guard(async()=>{const id=$('script-scenes').value;
    try {await save();const draft=id?await request('scriptOpen',{id}):null;loadScene(draft);await refreshJobs();}
    catch(error){$('script-scenes').value=scene?.id||'';throw error;}
  });
  $('script-filter').onchange=()=>{filter=$('script-filter').value;renderRows();};
  $('script-all').onchange=()=>{for(const r of visible())$('script-all').checked?selected.add(r.id):selected.delete(r.id);renderRows();};
  $('script-roles').oninput=e=>{voiceMap.set(e.target.dataset.speaker,e.target.value.trim());dirty=true;};
  $('script-lines').oninput=e=>{const article=e.target.closest('article');if(!article)return;
    const row=scene.rows.find(r=>r.id===article.dataset.id);
    if(e.target.dataset.field){row[e.target.dataset.field]=e.target.value;dirty=true;}
    if(e.target.hasAttribute('data-pick')){e.target.checked?selected.add(row.id):selected.delete(row.id);$('script-all').checked=visible().every(r=>selected.has(r.id));}
  };
  $('script-lines').onchange=e=>{if(e.target.dataset.field==='speaker')renderRoles();
    if(e.target.hasAttribute('data-take')){stopSound();choices.set(e.target.closest('article').dataset.id,e.target.value);renderTakes();}};
  $('script-lines').onclick=e=>{if(!e.target.closest('button'))return;return guard(async()=>{
    const target=e.target;
    if(target.hasAttribute('data-discard')){
      const id=target.closest('article').dataset.id;
      scene.rows=scene.rows.filter(row=>row.id!==id||!row.temporary);
      selected.delete(id);renderRoles();renderRows();return;
    }
    if(target.dataset.play){const id=target.dataset.play,same=playing===id;stopSound();if(!same){sound.src=await request('audio',{jobId:id});await sound.play();playing=id;}renderTakes();}
    if(target.dataset.file)await request('revealOutput',{jobId:target.dataset.file});
    if(target.hasAttribute('data-new'))await generate('new',target.closest('article').dataset.id);
  })();};
  $('script-add').onclick=()=>{const row={id:crypto.randomUUID(),temporary:true,speaker:filter||'待定',text:'',direction:''};scene.rows.push(row);dirty=true;selected.add(row.id);renderRoles();renderRows();$('script-lines').lastElementChild.querySelector('textarea').focus();};
  $('script-voices').onclick=guard(async()=>{voices=await request('voices',{provider:'eleven'});$('script-voice-list').innerHTML=voices.map(v=>'<option value="'+esc(v.id)+'">'+esc(v.name)+'</option>').join('');message('已读取 '+voices.length+' 个音色');});
  $('script-save').onclick=guard(async()=>{await save();message('本场修改已保存');});
  $('script-one').onclick=guard(()=>generate('one'));$('script-generate').onclick=guard(()=>generate('batch'));
  $('script-stop').onclick=guard(async()=>{await request('scriptStop',{id:scene.id});await refreshJobs();message('已停止本场生成');});
  const close=guard(async()=>{
    try { await save(); }
    catch(error) {
      if(!window.confirm(error.message+'。要放弃本次未保存的编辑并关闭吗？'))throw error;
      loadScene(await request('scriptOpen',{id:scene.id}));
    }
    stopSound();clearInterval(timer);dlg.close();
  });
  $('script-close').onclick=close;dlg.oncancel=e=>{e.preventDefault();close();};
})();
