const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-three-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const calls=[];
  const providers={key:()=>'',synthesize(params,{signal,onSubmitting}){
    onSubmitting();
    return new Promise((resolve,reject)=>{
      calls.push({text:params.text,finish:()=>resolve(Buffer.from(params.text)),fail:()=>reject(Error('测试单句失败')),signal});
      signal.addEventListener('abort',()=>reject(Error('已停止')),{once:true});
    });
  }};
  const media={async normalize(source,file){fs.copyFileSync(source,file);return {duration:1};}};
  const engine=new Engine({dir,providers,media,vault:{status:()=>({}),redact:String}});
  async function scene(lines){
    const draft=await engine.scripts.analyze({manual:true,source:lines.map(line=>'甲：'+line).join('\n')});
    return engine.scripts.save({...draft,voices:[{speaker:'甲',voiceId:'test'}]});
  }
  function generate(draft,rows=draft.rows){
    return engine.generateScript({id:draft.id,revision:draft.revision,rowIds:rows.map(row=>row.id)});
  }
  return {engine,calls,scene,generate};
}

test('五句最多三路，乱序完成与单句失败均释放名额，重复点击复用任务',async t=>{
  const {engine,calls,scene,generate}=setup(t);
  const lines=['一','二','三','四','五'],draft=await scene(lines);
  const jobs=generate(draft);
  assert.deepEqual(jobs.map(j=>j.status),['running','running','running','queued','queued']);
  assert.deepEqual(generate(draft).map(j=>j.id),jobs.map(j=>j.id));
  calls[1].finish();await tick();
  assert.deepEqual(calls.map(c=>c.text),lines.slice(0,4));
  calls[0].fail();await tick();
  assert.deepEqual(calls.map(c=>c.text),lines);
  for(const call of calls.slice(2).reverse())call.finish();
  await tick();
  assert.equal(engine.running,false);assert.equal(jobs[0].status,'failed');
  for(const job of jobs.slice(1)){
    assert.equal(job.status,'complete');assert.equal(job.takeNumber,1);
    assert.equal(fs.readFileSync(job.file,'utf8'),lines[job.lineNumber-1]);
  }
});

test('新增场次使用空闲名额，停止本场撤销其所有在途和排队请求',async t=>{
  const {engine,calls,scene,generate}=setup(t);
  const a=await scene(['一','二','三']),b=await scene(['保留']);
  const [other]=generate(b),jobs=generate(a);await tick();
  assert.deepEqual(calls.map(c=>c.text),['保留','一','二']);
  engine.cancel();assert.ok(calls.every(c=>!c.signal.aborted));
  engine.stopScript(a.id);await tick();
  assert.deepEqual(calls.map(c=>c.signal.aborted),[false,true,true]);
  assert.ok(jobs.every(job=>job.status==='cancelled'));
  calls[0].finish();await tick();assert.equal(other.status,'complete');
  assert.equal(calls.length,3);assert.equal(engine.running,false);
});

test('同句新版本等待上一版写入，独立台词先使用空闲名额',async t=>{
  const {engine,calls,scene,generate}=setup(t);
  let draft=await scene(['原词','下一句']);
  const [original]=generate(draft,[draft.rows[0]]);
  draft=engine.scripts.save({...draft,rows:[{...draft.rows[0],text:'修改'},draft.rows[1]]});
  const [revision,next]=generate(draft);await tick();
  assert.deepEqual(calls.map(c=>c.text),['原词','下一句']);
  calls[0].finish();await tick();assert.equal(original.takeNumber,1);
  assert.equal(calls[2].text,'修改');calls[2].finish();calls[1].finish();await tick();
  assert.equal(revision.takeNumber,2);assert.equal(next.takeNumber,1);
  assert.equal(fs.readFileSync(original.file,'utf8'),'原词');
  assert.equal(fs.readFileSync(revision.file,'utf8'),'修改');
});
