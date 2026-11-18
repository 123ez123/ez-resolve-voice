const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {OutputStorage,takeName}=require('../lib/output-storage.cjs');
const job={lineNumber:8,takeNumber:3,sceneTitle:'最后一盏灯',params:{kind:'script',text:'[calmly] 送饭的就是我。我身上有机油味。',speaker:'阿岚'}};
test('片名为句号、角色、短台词和版本，特殊字符、无台词和超长角色可处理',()=>{
  assert.equal(takeName(job),'08 阿岚 送饭的就是我 V3');
  const bad={...job,params:{...job.params,speaker:'../../坏角色?',text:'CON: 拷贝'}};
  assert.ok(!/[<>:"/\\|?*]/.test(takeName(bad)));assert.ok(takeName(bad).includes('_CON'));
  assert.match(takeName({...job,params:{kind:'performance',eventType:'breath'}}),/^08 .+ V3$/);
});
test('100 个同名并发输出均可追溯且不覆盖，写盘中断不留下试听文件',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-names-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const storage=new OutputStorage(dir,()=>({}));
  const results=await Promise.all(Array.from({length:100},(_,i)=>storage.write(job,{},async tmp=>{
    await new Promise(done=>setImmediate(done));fs.writeFileSync(tmp,''+i);
  })));
  assert.equal(new Set(results.map(r=>r.file)).size,100);
  results.forEach((r,i)=>assert.equal(fs.readFileSync(r.file,'utf8'),''+i));
  await assert.rejects(storage.write(job,{},async tmp=>{fs.writeFileSync(tmp,'partial');throw Error('disk');}),/disk/);
  assert.equal(fs.readdirSync(path.dirname(results[0].file)).length,100);
});
