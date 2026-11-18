'use strict';
// 仅修改条目的名称和回收站标记，保留 ID、文件路径、任务及时间线绑定。
function manageLibrary(engine,{kind,action,ids,name}={}){
  engine.assertWritable();
  if(!['sessions','roles'].includes(kind)||!['rename','trash','restore'].includes(action))throw Error('无效管理操作');
  if(!Array.isArray(ids)||!ids.length||ids.length>500||ids.some(id=>typeof id!=='string'||!id))throw Error('请选择 1–500 项');
  const unique=[...new Set(ids)],items=unique.map(id=>engine.store.data[kind].find(item=>item.id===id));
  if(items.some(item=>!item))throw Error('条目已改变，请重新打开管理列表');
  if(action==='rename'){
    if(items.length!==1||typeof name!=='string'||!name.trim()||name.trim().length>60||/[\u0000-\u001f\u007f]/.test(name))throw Error('名称须为 1–60 字，不能包含换行');
    if(items[0].deletedAt)throw Error('请先恢复条目，再重命名');
  }
  if(action==='trash'){
    // 整批先检查再修改，避免部分删除后才遇到正在使用的条目。
    if(engine.recordingWrites.size)throw Error('正在保存录音，请稍后整理');
    for(const item of items){
      if(kind==='sessions'){
        const busy=engine.operation&&(!engine.operation.sessionId||engine.operation.sessionId===item.id);
        if(busy||engine.store.data.jobs.some(j=>j.sessionId===item.id&&['queued','running'].includes(j.status)))throw Error('所选批次正在处理，请完成或停止后再删除');
        if(item.clips.some(c=>c.muteSnapshot))throw Error('所选批次有已静音的原声，请先恢复原声再删除');
      }else if(item.cloning||Object.values(item.clones||{}).some(c=>c.status==='running'))throw Error('所选音色正在创建，请稍后删除');
    }
  }
  const changed=items.filter(item=>action==='rename'?item.name!==name.trim():action==='trash'?!item.deletedAt:!!item.deletedAt);
  const field=action==='rename'?'name':'deletedAt',before=changed.map(item=>({item,exists:Object.hasOwn(item,field),value:item[field]}));
  const now=new Date().toISOString();
  for(const item of changed){if(action==='restore')delete item.deletedAt;else item[field]=action==='rename'?name.trim():now;}
  // 保存失败时先还原内存，再发布错误状态；后续“重试保存”不能意外执行失败的删除。
  try{if(changed.length)engine.store.save();}catch(error){for(const b of before){if(b.exists)b.item[field]=b.value;else delete b.item[field];}throw engine.storageFailed(error);}
  engine.notify();return {kind,action,count:changed.length,ids:unique};
}
module.exports={manageLibrary};
