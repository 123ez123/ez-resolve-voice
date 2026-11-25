'use strict';
function createLibraryManager({getState,request,open:openItem,notify,esc,summary,providerNames}){
  const el=id=>document.getElementById(id),dialog=el('library-dialog');
  let kind='sessions',trash=false,busy=false,editing=null,chosen=new Set(),usageCounts=new Map(),notice='',noticeError=false;
  const all=()=>getState()[kind]||[];
  const visible=()=>all().filter(item=>!!item.deletedAt===trash&&String(item.name||'').toLocaleLowerCase().includes(el('library-search').value.trim().toLocaleLowerCase()));
  function usage(item){
    if(kind==='sessions')return summary(item);
    const {rows=0,clips=0}=usageCounts.get(item.id)||{};
    return [providerNames[item.options?.provider]||'角色声音',rows||clips?`已绑定 ${rows} 句 / ${clips} 段，删除后绑定保留`:''].filter(Boolean).join(' · ');
  }
  function controls(){
    const list=visible();chosen=new Set([...chosen].filter(id=>list.some(item=>item.id===id)));
    el('library-title').textContent=kind==='sessions'?'历史批次':'角色声音库';
    el('library-active').setAttribute('aria-pressed',String(!trash));el('library-trash').setAttribute('aria-pressed',String(trash));
    el('library-trash').textContent=`回收站 ${all().filter(item=>item.deletedAt).length}`;
    el('library-all').checked=!!list.length&&list.every(item=>chosen.has(item.id));el('library-all').indeterminate=chosen.size>0&&chosen.size<list.length;
    el('library-bulk').textContent=(trash?'恢复所选':'删除所选')+(chosen.size?` ${chosen.size} 项`:'');
    el('library-bulk').disabled=busy||!chosen.size||!!editing;
    el('library-hint').classList.toggle('warning',noticeError);el('library-hint').textContent=busy?'正在保存…':notice|| (trash?'恢复后返回原列表，声音与绑定保持原样。':'删除可恢复，声音文件与时间线保留。');
    dialog.querySelectorAll('.library-tools input,.library-tools button').forEach(x=>x.disabled=busy||!!editing);
  }
  function render(){
    if(!dialog.open)return;controls();
    // 一次扫描建立引用计数，避免每个音色重复遍历全部影片台词。
    usageCounts=new Map();
    if(kind==='roles')for(const s of getState().sessions||[]){
      for(const [items,field] of [[s.rows,'rows'],[s.clips,'clips']])for(const item of items){const id=(item.overrides||item.voice)?.referenceRoleId;if(id){const count=usageCounts.get(id)||{rows:0,clips:0};count[field]++;usageCounts.set(id,count);}}
    }
    setListMarkup(el('library-items'),visible().map(item=>`<div class="library-item" data-managed-id="${esc(item.id)}"><input type="checkbox" data-manage-select="${esc(item.id)}" aria-label="选择 ${esc(item.name)}" ${chosen.has(item.id)?'checked':''} ${busy||editing?'disabled':''}><div class="library-item-main">${editing===item.id?`<div class="library-rename"><input id="library-name" aria-label="新的名称" maxlength="60" value="${esc(item.name)}" ${busy?'disabled':''}><button data-manage-save="${esc(item.id)}" class="save-action" ${busy?'disabled':''}>保存</button><button data-manage-cancel ${busy?'disabled':''}>取消</button></div>`:`<button class="library-name" data-manage-open="${esc(item.id)}" ${busy||trash||editing?'disabled':''}>${esc(item.name)}</button><small>${esc(usage(item))}</small>`}</div>${trash?`<button data-manage-restore="${esc(item.id)}" ${busy||editing?'disabled':''}>恢复</button>`:`<details class="library-item-menu"><summary aria-label="管理 ${esc(item.name)}">⋯</summary><div><button data-manage-rename="${esc(item.id)}" ${busy||editing?'disabled':''}>重命名</button><button data-manage-trash="${esc(item.id)}" class="save-action" ${busy||editing?'disabled':''}>移入回收站</button></div></details>`}</div>`).join('')||`<p class="empty-note">${el('library-search').value?'没有匹配的条目':trash?'回收站为空':kind==='sessions'?'还没有历史批次':'还没有角色声音'}</p>`);
  }
  async function mutate(action,ids,name){
    if(busy)return;busy=true;notice='';noticeError=false;controls();dialog.querySelectorAll('#library-items button,#library-items input').forEach(x=>x.disabled=true);
    try{
      const result=await request({kind,action,ids,...(name!==undefined?{name}:{})});editing=null;chosen.clear();
      notice=action==='rename'?'名称已保存':action==='restore'?`已恢复 ${result.count} 项`:`已移入回收站 ${result.count} 项，可随时恢复`;notify(notice);
    }catch(e){notice=e.message;noticeError=true;notify(e.message,true);}finally{busy=false;if(editing){controls();dialog.querySelectorAll('.library-rename input,.library-rename button').forEach(x=>x.disabled=false);}else render();}
  }
  el('library-items').addEventListener('change',e=>{const id=e.target.dataset.manageSelect;if(!id)return;e.target.checked?chosen.add(id):chosen.delete(id);controls();});
  el('library-items').addEventListener('click',async e=>{
    const b=e.target.closest('button');if(!b||busy)return;
    if(b.dataset.manageOpen){dialog.close();try{await openItem(kind,b.dataset.manageOpen);}catch(error){notify(error.message,true);}return;}
    if(b.dataset.manageRename){editing=b.dataset.manageRename;render();el('library-name').focus();el('library-name').select();return;}
    if(b.hasAttribute('data-manage-cancel')){editing=null;render();return;}
    if(b.dataset.manageSave)return mutate('rename',[b.dataset.manageSave],el('library-name').value);
    if(b.dataset.manageTrash)return mutate('trash',[b.dataset.manageTrash]);
    if(b.dataset.manageRestore)return mutate('restore',[b.dataset.manageRestore]);
  });
  el('library-items').addEventListener('keydown',e=>{if(e.target.id==='library-name'&&e.key==='Enter'){e.preventDefault();void mutate('rename',[editing],e.target.value);}});
  for(const [id,value] of [['library-active',false],['library-trash',true]])el(id).onclick=()=>{if(busy)return;trash=value;notice='';noticeError=false;editing=null;chosen.clear();render();};
  el('library-search').oninput=()=>{chosen.clear();render();};
  el('library-all').onchange=e=>{chosen=new Set(e.target.checked?visible().map(item=>item.id):[]);render();};
  el('library-bulk').onclick=()=>mutate(trash?'restore':'trash',[...chosen]);
  // 保存请求未结束时保持窗口，防止迟到的响应改变用户下一次打开的管理范围。
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  dialog.querySelector('.close-button').onclick=e=>{if(busy)e.preventDefault();};
  dialog.addEventListener('close',()=>{chosen.clear();editing=null;el('library-search').value='';});
  return {open(type){if(busy)return;kind=type;trash=false;notice='';noticeError=false;editing=null;chosen.clear();el('library-search').value='';dialog.showModal();render();el('library-search').focus();},refresh(){if(dialog.open&&!busy&&!editing)render();}};
}
