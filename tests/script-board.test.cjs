const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs');
const {Providers}=require('../lib/providers.cjs');
const {Media}=require('../lib/media.cjs');
const {extractDialogue}=require('../lib/script-board.cjs');
const {Vault}=require('../lib/store.cjs');
const {providerLink}=require('../lib/provider-links.cjs');
const reply=(lines)=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({lines})}}]});
const source='外景。\n林：别走。\n周：别走。',lines=['林','周'].map(speaker=>({speaker,text:'别走。',direction:'克制'}));
test('剧本提取逐字且保序，重复台词、编造、空结果、格式错误和截断',async()=>{
  const mock=value=>({key:()=>'',json:async()=>value});
  const result=await extractDialogue(mock(reply(lines)),source);
  assert.ok(result[1].start>result[0].start);
  for(const invalid of [reply([{...lines[0],text:'快走。'}]),reply([]),{choices:[{finish_reason:'length'}]},{choices:[{finish_reason:'stop',message:{content:' '}}]}]){
    await assert.rejects(extractDialogue(mock(invalid),source));
  }
});
test('两人剧本分析、按角色生成、WAV、重启复用、版本和原位回填保护',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-script-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const vault={get:()=> 'unit-test',redact:String,status:()=>({})},calls=[];
 const providers=new Providers(vault,{fetchImpl:async(url,opts)=>{
   const body=JSON.parse(opts.body);calls.push({url,body});
   if(url.includes('deepseek'))return Response.json(reply(lines));
   return new Response(fs.readFileSync(path.join(__dirname,'fixtures/tone.mp3')));
 }});
 const media=new Media(path.resolve('runtime/ffmpeg'),path.resolve('runtime/ffprobe'));
 const make=()=>new Engine({dir,vault,providers,media,bridge:{}});
 const engine=make();
 const scene=await engine.scripts.analyze({source,title:'走廊'});
 assert.equal(calls[0].body.model,'deepseek-flash');
 const ids=scene.rows.map(r=>r.id);
 const payload=()=>({id:scene.id,revision:scene.revision,rowIds:ids});
 const save=voices=>engine.scripts.save({...scene,voices});
 save([{speaker:'林',voiceId:'A'}]);
 assert.throws(()=>engine.generateScript(payload()),/周/);
 assert.equal(calls.length,1);
 save([{speaker:'林',voiceId:'A'},{speaker:'周',voiceId:'B'}]);
 const jobs=engine.generateScript(payload());
 assert.deepEqual(engine.generateScript(payload()).map(j=>j.id),jobs.map(j=>j.id));
 while(engine.running)await new Promise(done=>setTimeout(done,10));
 assert.equal(calls.length,3);
 assert.equal(calls[1].body.model_id,'eleven_v4');assert.equal(calls[1].body.text,'[克制] 别走。');
 assert.ok(calls[2].url.includes('/B?'));
 for(const j of jobs){assert.equal(j.status,'complete',j.error);assert.equal((await media.probe(j.file)).sampleRate,48000);assert.equal(j.binding,undefined);}
 assert.equal(engine.state().sessions.length,0);assert.equal(engine.state().jobs.length,0);
 await assert.rejects(engine.fill({jobIds:[jobs[0].id]}),/没有原片段/);
 const reopened=make();assert.equal(reopened.scripts.get(scene.id).source,source);
 reopened.generateScript(payload());assert.equal(calls.length,3);
 const take=reopened.generateScript({...payload(),rowIds:[ids[0]],force:true});
 while(reopened.running)await new Promise(done=>setTimeout(done,10));
 assert.notEqual(take[0].file,jobs[0].file);assert.equal(calls.length,4);
});
test('DeepSeek 加密凭据独立保存，只公开状态，读取模型时不合成',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-vault-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const vault=new Vault(dir,{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:b=>b.toString()});
 vault.set({deepseek:'mock-private',eleven:'mock-eleven'});assert.equal(vault.status().deepseek,true);
 assert.ok(!fs.readFileSync(vault.file,'utf8').includes('mock-private'));assert.ok(!vault.redact('mock-private').includes('mock-private'));
 assert.match(providerLink({provider:'deepseek'}),/deepseek.com/);
 let url;const providers=new Providers(vault,{fetchImpl:async u=>{url=u;return Response.json({data:[{id:'deepseek-flash'}]});}});
 const engine=new Engine({dir,vault,providers});
 await engine.testConnection({provider:'deepseek'});assert.equal(url,'https://api.deepseek.com/models');
 vault.set({deepseek:'__DELETE__'});assert.equal(vault.get('eleven'),'mock-eleven');
});
test('本地规范台词免密钥导入，错误行整批拒绝，补句分配新 ID',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-script-manual-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const engine=new Engine({dir,vault:{status:()=>({}),redact:String},providers:{}});
 await assert.rejects(engine.scripts.analyze({manual:true,source:'甲：好。\n没有角色'}),/第 2 行/);
 assert.equal(engine.scripts.drafts.length,0);
 const s=await engine.scripts.analyze({manual:true,source:'甲：甲\n\n乙: 到了。'});
 assert.equal(s.rows[0].start,2);assert.equal(s.rows[1].text,'到了。');
 const rows=[...s.rows,{speaker:'甲',direction:'压低声音',text:'好。'}];
 const saved=engine.scripts.save({...s,rows});assert.ok(saved.rows[2].id);
 assert.throws(()=>engine.scripts.save({...saved,revision:0}),/更新/);
});
