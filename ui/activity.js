'use strict';
// 操作记录独立于配音工程；写记录失败不能阻止回填，也不能把成功的回填说成失败。
function createActivityLog({onChange=()=>{}}={}){
  const key='ez-voice-activity-v1',limit=100;let entries=[],persistent=true,previous=null;
  const clean=v=>String(v??'').replace(/(?:Bearer|api[-_ ]?key|access[-_ ]?key)\s*[:=]?\s*[^\s,}]+/gi,'[密钥已隐藏]').slice(0,2000);
  try{const saved=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(saved))entries=saved.filter(e=>e&&typeof e.message==='string'&&Number.isFinite(Date.parse(e.time))).slice(0,limit).map(e=>({message:clean(e.message),detail:clean(e.detail),context:clean(e.context),error:!!e.error,time:e.time}));}catch{persistent=false;}
  function save(){try{localStorage.setItem(key,JSON.stringify(entries));persistent=true;}catch{persistent=false;}onChange();}
  return {
    get entries(){return entries;},get persistent(){return persistent;},
    add({message,error=false,detail='',context=''}){entries.unshift({message:clean(message),detail:clean(detail),context:clean(context),error,time:new Date().toISOString()});entries=entries.slice(0,limit);save();},
    clear(){const removed=entries;entries=[];save();return removed;},
    restore(removed){entries=[...entries,...removed].slice(0,limit);save();},
    observe(state,notify=()=>{}){
      // 必须保存值快照：状态对象可能被原地更新，引用比较会漏掉完成事件。
      const next={operation:state.operation?{...state.operation}:null,jobs:new Map(state.jobs.map(j=>[j.id,j.status]))},old=previous;previous=next;
      if(!old)return;
      const finished=state.jobs.filter(j=>['complete','failed','cancelled','interrupted'].includes(j.status)&&['queued','running'].includes(old.jobs.get(j.id)));
      if(finished.length){
        const done=finished.filter(j=>j.status==='complete').length,failed=finished.filter(j=>j.status==='failed').length,stopped=finished.length-done-failed;
        const parts=[];if(done)parts.push(`已生成 ${done} 句，可试听新声`);if(failed)parts.push(`${failed} 句生成失败`);if(stopped)parts.push(`${stopped} 句已停止`);
        notify(parts.join('；'),failed>0,finished.filter(j=>j.error).map(j=>clean(j.error)).join('\n'),[...new Set(finished.map(j=>state.sessions.find(s=>s.id===j.sessionId)?.context?.timeline).filter(Boolean))].join(' / '));
      }
      const op=old.operation;
      if(op&&!next.operation&&['analyze','performance'].includes(op.kind)){
        const s=state.sessions.find(s=>s.id===op.sessionId),errors=(s?.clips||[]).filter(c=>c.error||c.performanceError);
        notify(`${op.kind==='analyze'?'分析':'整段读取'}已结束 · 已处理 ${op.done} / ${op.total} 个片段${errors.length?'，有片段未完成':''}`,errors.length>0,errors.map(c=>clean(c.error||c.performanceError)).join('\n'),s?.context?.timeline||'');
      }
    }
  };
}
