const {test}=require('node:test');const assert=require('node:assert/strict');
const {Providers,volcChunks}=require('../lib/providers.cjs');
const vault={get:()=> 'test-secret',redact:s=>String(s).replaceAll('test-secret','[hidden]')};
const response=(body,headers={},status=200)=>new Response(typeof body==='object'?JSON.stringify(body):body,{status,headers});
test('火山分块音频：多个分块完整拼接，错误码不能误当成功',()=>{
  assert.equal(volcChunks('{"code":0,"data":"YWJj"}\n{"code":20000000}').toString(),'abc');
  assert.equal(volcChunks('data: {"code":0,"data":"YQ=="}\n\ndata: {"code":0,"data":"Yg=="}').toString(),'ab');
  assert.throws(()=>volcChunks('{"code":401,"message":"denied"}'),/401/);
  assert.throws(()=>volcChunks('{"code":0}'),/未返回/);
});
test('MiniMax 用真实协议解码 hex 并检查业务失败码',async()=>{
  let sent;const p=new Providers(vault,{fetchImpl:async(u,o)=>{sent={u,o};return response({base_resp:{status_code:0},data:{audio:'494433'}});}});
  assert.equal((await p.synthesize({provider:'minimax',voiceId:'actor',text:'你好'})).toString(),'ID3');
  assert.equal(JSON.parse(sent.o.body).voice_setting.voice_id,'actor');assert.equal(sent.o.headers.Authorization,'Bearer test-secret');
  p.fetch=async()=>response({base_resp:{status_code:1004,status_msg:'权限不足'}});
  await assert.rejects(p.synthesize({provider:'minimax',voiceId:'actor',text:'你好'}),/权限不足/);
});
test('Fish 与 ElevenLabs 请求独立密钥头、音色与二进制输出',async()=>{
  const sent=[];const p=new Providers(vault,{fetchImpl:async(u,o)=>{sent.push({u,o});return response('ID3');}});
  for(const provider of ['fish','eleven'])assert.equal((await p.synthesize({provider,voiceId:'voice-one',text:'你好'})).toString(),'ID3');
  assert.equal(sent[0].o.headers.model,'s2.1-pro');assert.equal(JSON.parse(sent[0].o.body).reference_id,'voice-one');
  assert.equal(sent[1].o.headers['xi-api-key'],'test-secret');assert.match(sent[1].u,/text-to-speech\/voice-one/);
});
test('识别只提交一次，查询等待后返回句子时间；恢复任务不重复提交',async()=>{
  let calls=0;const p=new Providers(vault,{waitImpl:async()=>{},fetchImpl:async(u)=>{calls++;if(u.endsWith('submit'))return response('',{'X-Api-Status-Code':'20000000'});if(calls===2)return response('',{'X-Api-Status-Code':'20000001'});return response({result:{utterances:[{text:'你好',start_time:500,end_time:1500}]}},{'X-Api-Status-Code':'20000000'});}});
  let requestId;const rows=await p.recognize(Buffer.from('audio'),{onSubmitted:id=>requestId=id});assert.equal(calls,3);assert.deepEqual(rows,[{text:'你好',start:.5,end:1.5}]);
  let url;p.fetch=async u=>{url=u;return response('',{'X-Api-Status-Code':'20000003'});};assert.deepEqual(await p.recognize(null,{requestId}),[]);assert.match(url,/query$/);
});
test('网络失败不自动重发付费请求；错误消息隐藏密钥',async()=>{
  let calls=0;const p=new Providers(vault,{fetchImpl:async()=>{calls++;throw Error('network');}});
  await assert.rejects(p.synthesize({provider:'fish',voiceId:'x',text:'你好'}),/未自动重发/);assert.equal(calls,1);
  p.fetch=async()=>response({message:'bad test-secret'},{},401);await assert.rejects(p.synthesize({provider:'fish',voiceId:'x',text:'你好'}),e=>!e.message.includes('test-secret'));
});
test('翻译句数不一致时拒绝结果，不覆盖台词',async()=>{
  const p=new Providers(vault,{fetchImpl:async()=>response({choices:[{message:{content:'["hello"]'}}]})});
  await assert.rejects(p.translate(['你好','再见'],'英语'),/句数不一致/);
});
test('不支持的原声情绪请求明确拒绝，不静默忽略',async()=>{
  let calls=0;const p=new Providers(vault,{fetchImpl:async()=>{calls++;}});
  await assert.rejects(p.synthesize({provider:'volc',voiceId:'x',text:'你好',preserveEmotion:true}),/没有接入/);assert.equal(calls,0);
});
test('付费请求先持久化提交意图；保存失败不发请求，HTTP 拒绝可明确区分',async()=>{
 let calls=0;const p=new Providers(vault,{fetchImpl:async()=>{calls++;return response('denied',{},401);}});
 for(const provider of ['volc','minimax','fish','eleven'])await assert.rejects(p.synthesize({provider,voiceId:'actor',text:'测试'},{onSubmitting:()=>{throw Error('保存失败');}}),/保存失败/);
 assert.equal(calls,0);await assert.rejects(p.synthesize({provider:'fish',voiceId:'actor',text:'测试'},{onSubmitting:()=>{}}),e=>e.definitelyRejected===true);assert.equal(calls,1);
});
test('角色复刻请求前必须保存意图，失败零上传',async()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-clone-'));try{const file=path.join(dir,'ref.wav');fs.writeFileSync(file,'sample');let calls=0;const p=new Providers(vault,{fetchImpl:async()=>{calls++;return response({});}});for(const provider of ['volc','minimax','fish','eleven'])await assert.rejects(p.clone({provider,voiceId:'S_test',file,name:'测试'},{onSubmitting:()=>{throw Error('先保存失败');}}),/保存失败/);assert.equal(calls,0);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
