'use strict';
// 中文词块保留原文偏移，点击、拖动和键盘移动都写回同一种标记。
function createDirector({rows,getRow,dirty,notify,navigate}){
  const S=PerformanceScore, selections=new Map(),tagChoices=new Map();
  let opened='';
  const panels=new Map();
  const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
  function record(row){return row.score||S.empty();}
  function locate(text,at,word){
    let n=1;while(n<=text.length){const p=S.position(text,word,n);if(p===at)return {word,n};if(p<0||p>at)break;n++;}
    return null;
  }
  function shell(row, handDirection){
    const s=record(row);
    return '<details class="line-director" '+(opened===row.id?'open':'')+'><summary>调情绪 <small>'+esc(row.score?S.names[s.family]+' · '+S.levels[s.level]:'选词加标记')+(row.scoreWarnings?.length?' · 待核对':'')+'</small></summary><div class="director-controls"></div>'+handDirection+'</details>';
  }
  function update(article){
    const row=getRow(article.dataset.id),details=article.querySelector('.line-director');
    if(!row||!details?.open)return;
    const s=record(row),sel=selections.get(row.id),selected=sel&&S.position(row.text,sel.word,sel.n)>=0?sel:null;
    const own=rows().filter(r=>r.speaker===row.speaker);
    const words=[...segmenter.segment(row.text)].filter(t=>t.isWordLike).map(t=>{
      const chosen=selected&&selected.word===t.segment&&S.position(row.text,selected.word,selected.n)===t.index;
      return '<button type="button" data-word="'+t.index+'" aria-pressed="'+!!chosen+'">'+esc(t.segment)+'</button>';
    }).join('');
    const marks=s.marks.map((m,i)=>'<div class="score-mark" draggable="'+!row.scoreLocked+'" data-mark="'+i+'"><span>'+esc(S.tags[m.tag]||'关键词')+' · '+esc(m.word)+(m.n>1?' ('+m.n+')':'')+(S.position(row.text,m.word,m.n)<0?' · 需定位':'')+'</span><button data-move="'+i+'" '+(!selected?'disabled':'')+' title="移到所选词">移动</button><button data-remove="'+i+'" aria-label="移除标记 '+(i+1)+'">×</button></div>').join('');
    details.querySelector('summary small').textContent=S.names[s.family]+' · '+S.levels[s.level]+(row.scoreWarnings?.length?' · 待核对':'');
    const note=(text,label)=>text?'<span><b>'+label+'</b> '+esc(text)+'</span>':'';
    const arc=own.map(r=>'<button data-jump="'+esc(r.id)+'" aria-current="'+(r.id===row.id?'step':'false')+'" title="'+esc(r.score?.state||r.text)+'">'+(rows().indexOf(r)+1)+' · '+esc(S.levels[r.score?.level??0])+'</button>').join('');
    const previewOpen=article.querySelector('.wire-preview')?.open;
    let sent;try{sent=S.delivery(row.text,s,row.cue,row.direction);}catch(error){sent=error.message;}
    const region=details.querySelector('.director-controls');
    const active=region.contains(document.activeElement)?document.activeElement:null;
    const focusKey=active?.getAttributeNames().find(name=>name.startsWith('data-'));
    const focusValue=focusKey?active.getAttribute(focusKey):null;
    const expanded=panels.get(row.id)||new Set();
    for(const panel of region.querySelectorAll('[data-panel]')){
      if(panel.open)expanded.add(panel.dataset.panel);else expanded.delete(panel.dataset.panel);
    }
    panels.set(row.id,expanded);
    const openPanel=name=>expanded.has(name)?' open':'';
    const locked=row.scoreLocked?' disabled':'';
    const warning=row.scoreWarnings?.length?'<div class="score-warning">'+row.scoreWarnings.map(esc).join('；')+' <button data-reviewed>已核对</button></div>':'';
    // 直接检查待发文本，提示实际叠在第一个字前的指令。保留演员原有的词级设计，由用户决定取舍。
    const prefix=sent.match(/^(?:\[[^\]]+\]\s*){2,}/)?.[0]||'';
    const labels=Array.from(prefix.matchAll(/\[([^\]]+)\]/g),m=>S.tags[m[1]]||m[1]);
    const stacked=labels.length?'<div class="opening-note">句首同时标了「'+esc(labels.join('」「'))+'」'+
      (s.marks.some(m=>m.tag&&S.position(row.text,m.word,m.n)===0)?' <button data-show-marks type="button">查看词标记</button>':'')+'</div>':'';
    const mood='<div class="score-mood"><label>情绪<select aria-label="情绪方向" data-family>'+Object.entries(S.names).map(([k,v])=>'<option value="'+k+'" '+(s.family===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label><label>表露程度 <output>'+S.levels[s.level]+'</output><input type="range" aria-label="表露程度" data-level '+(s.family==='neutral'?'disabled':'')+' min="0"  max="4" step="1" value="'+s.level+'"></label></div>';
    const wordEditor='<div class="score-words" aria-label="选择落词">'+words+'</div><div class="score-pick"><b>'+esc(selected?'在「'+selected.word+'」前':'选择词后添加')+'</b><select data-tag aria-label="词前演法"><option value="">关键词</option>'+Object.entries(S.tags).map(([key,label])=>'<option value="'+key+'" '+(tagChoices.get(row.id)===key?'selected':'')+'>'+label+'</option>').join('')+'</select><button data-insert '+(!selected?'disabled':'')+'>添加</button></div>'+
      '<div class="score-marks">'+marks+'</div>';
    region.innerHTML=warning+'<fieldset'+locked+'>'+mood+'</fieldset>'+stacked+
      '<div class="director-actions"><button data-suggest type="button"'+locked+' title="用 DeepSeek 根据前后文另拟，采用前可预览">另拟本句演法</button>'+
      '<label class="score-lock"><input type="checkbox" data-lock '+(row.scoreLocked?'checked':'')+'>锁定演法</label></div>'+
      '<details class="score-panel" data-panel="words"'+openPanel('words')+'><summary>逐词表演 <small>'+s.marks.length+' 个标记</small></summary><fieldset'+locked+'>'+wordEditor+'</fieldset></details>'+
      '<details class="score-panel" data-panel="arc"'+openPanel('arc')+'><summary>角色前后状态</summary><div class="role-path" aria-label="同角色发言">'+arc+'</div><div class="score-notes">'+note(s.before,'此前')+note(s.trigger,'转折')+note(s.state,'此刻')+'</div></details>'+
      '<details class="wire-preview" '+(previewOpen?'open':'')+'><summary>查看英文标注</summary><p>'+esc(sent)+'</p></details>';
    // 调节强度会重绘本句。把焦点交还原控件，方向键才能连续调节，展开的词面板也不跳回去。
    if(focusKey){
      const next=region.querySelector('['+focusKey+'="'+CSS.escape(focusValue)+'"]');
      (next||region.querySelector('.score-panel>summary'))?.focus({preventScroll:true});
    }
    article.querySelectorAll('[data-field="direction"],[data-field="cue"]').forEach(el=>el.disabled=!!row.scoreLocked);
  }
  function changed(article){dirty();update(article);}
  function open(article){
    opened=article.dataset.id;
    for(const other of document.querySelectorAll('.line-director[open]'))if(other.closest('article')!==article)other.open=false;
    update(article);
  }
  function mount(container){
    for(const details of container.querySelectorAll('.line-director')){
      const article=details.closest('article');
      details.ontoggle=()=>{if(!article.isConnected)return;if(details.open)open(article);else if(opened===article.dataset.id)opened='';};
      if(details.open)update(article);
    }
  }
  function change(event){
    const el=event.target,article=el.closest('article');if(!article)return;
    const row=getRow(article.dataset.id);
    if(el.hasAttribute('data-tag')){tagChoices.set(row.id,el.value);return;}
    if(el.hasAttribute('data-lock')){row.scoreLocked=el.checked;changed(article);return;}
    if(row.scoreLocked)return;
    if(el.hasAttribute('data-level')||el.hasAttribute('data-family')){
      row.score??=S.empty();
      if(el.hasAttribute('data-level')){
        row.score.level=Number(el.value);
      }else{
        // 从自然表演主动改情绪时，零档不会发出任何标签。给出可见的轻度起点，仍可手动拉回零档。
        const fromNeutral=row.score.family==='neutral';
        row.score.family=el.value;
        if(el.value==='neutral')row.score.level=0;
        else if(fromNeutral&&row.score.level===0)row.score.level=2;
      }
      row.score.opening=S.families[row.score.family][row.score.level];
      row.cue='';article.querySelector('[data-field=cue]').value='';
      dirty();update(article);
    }
  }
  function click(el,article){
    if(!el.closest('.director-controls'))return false;
    const row=getRow(article.dataset.id),sel=selections.get(row.id);
    if(el.dataset.jump){navigate(el.dataset.jump);return true;}
    if(el.hasAttribute('data-show-marks')){
      const panel=article.querySelector('[data-panel="words"]');panel.open=true;
      panel.querySelector('summary').focus();return true;
    }
    if(el.hasAttribute('data-reviewed')){row.scoreWarnings=[];row.scoreWarningsReviewed=true;changed(article);return true;}
    if(row.scoreLocked)return true;
    if(el.hasAttribute('data-word')){
      const word=locate(row.text,Number(el.dataset.word),el.textContent);if(word)selections.set(row.id,word);
      update(article);return true;
    }
    if(!el.matches('[data-insert],[data-remove],[data-move]'))return true;
    const s=row.score??=S.empty();
    if(el.hasAttribute('data-remove'))s.marks.splice(Number(el.dataset.remove),1);
    else if(sel){
      if(el.hasAttribute('data-move'))Object.assign(s.marks[Number(el.dataset.move)],sel);
      else{
        const tag=article.querySelector('[data-tag]').value;
        if(s.marks.some(m=>m.tag===tag&&m.word===sel.word&&m.n===sel.n))return true;
        if(s.marks.length>=12){notify('本句最多 12 个标记');return true;}
        s.marks.push({...sel,tag});
      }
    }
    changed(article);return true;
  }
  function bind(container){
    container.addEventListener('toggle',event=>{
      const panel=event.target;if(!panel.matches('[data-panel]')||!panel.isConnected)return;
      const id=panel.closest('article').dataset.id,expanded=panels.get(id)||new Set();
      if(panel.open)expanded.add(panel.dataset.panel);else expanded.delete(panel.dataset.panel);
      panels.set(id,expanded);
    },true);
    container.addEventListener('select',e=>{
      const el=e.target;if(el.dataset.field!=='text')return;
      const article=el.closest('article'),word=el.value.slice(el.selectionStart,el.selectionEnd);
      if(!word.trim()||word.length>64)return;const sel=locate(el.value,el.selectionStart,word);
      if(sel){selections.set(article.dataset.id,sel);update(article);}
    });
    container.addEventListener('input',e=>{if(e.target.hasAttribute('data-level'))e.target.closest('label').querySelector('output').textContent=S.levels[e.target.value];});
    container.addEventListener('change',change);
    container.addEventListener('dragstart',e=>{const m=e.target.closest('[data-mark]');if(m)e.dataTransfer.setData('application/x-ez-score',JSON.stringify([m.closest('article').dataset.id,Number(m.dataset.mark)]));});
    container.addEventListener('dragover',e=>{if(e.target.matches('[data-word]')&&e.dataTransfer.types.includes('application/x-ez-score'))e.preventDefault();});
    container.addEventListener('drop',e=>{
      const el=e.target,raw=e.dataTransfer.getData('application/x-ez-score');if(!raw||!el.matches('[data-word]'))return;e.preventDefault();
      let data;try{data=JSON.parse(raw);}catch{return;}
      const article=el.closest('article'),row=getRow(article.dataset.id);if(row.scoreLocked||data[0]!==row.id||!row.score?.marks[data[1]])return;
      const sel=locate(row.text,Number(el.dataset.word),el.textContent);if(sel){Object.assign(row.score.marks[data[1]],sel);changed(article);}
    });
  }
  function editText(row,next){
    // 只重定位同一段仍然存在的原词。被剪掉的锚点保留为“需定位”，避免在另一处念错演法。
    const prev=row.text;if(prev===next)return;
    let left=0,right=0;
    while(left<prev.length&&left<next.length&&prev[left]===next[left])left++;
    while(right<prev.length-left&&right<next.length-left&&prev[prev.length-1-right]===next[next.length-1-right])right++;
    for(const m of row.score?.marks||[]){
      const pos=S.position(prev,m.word,m.n);
      if(pos<0)continue;
      const newAt=pos+m.word.length<=left?pos:pos>=prev.length-right?pos+next.length-prev.length:-1;
      m.n=newAt<0?0:(locate(next,newAt,m.word)?.n||0);
    }
    selections.delete(row.id);
  }
  return {shell,bind,mount,click,editText,update,reset(){opened='';selections.clear();tagChoices.clear();panels.clear();}};
}
