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

test('ElevenLabs 只读模型并验证返回结构，无须等待音色目录',async()=>{
  for(const id of ['eleven_v4','eleven_multilingual_v2']){
    const p=new Providers(vault,{fetchImpl:async(url,options)=>{
      assert.equal(url,'https://api.elevenlabs.io/v1/models');
      assert.equal(options.headers['xi-api-key'],vault.get('eleven'));assert.equal(options.method,undefined);
      assert.equal(options.redirect,'error');assert.ok(options.signal);return response([{model_id:id}]);
    }});
    assert.match((await p.testElevenConnection()).message,id==='eleven_v4'?/已读取 Eleven v4/:/暂未列出/);
  }
});
test('ElevenLabs 区分密钥 ID、权限不足、错误的密钥和非模型响应',async()=>{
  for(const [status,body,expected] of [
    [400,{detail:{message:'API key ID used as API key'}},/填入的是密钥 ID/],
    [401,{detail:{message:'Missing permission models_read'}},/模型读取权限/],
    [401,{detail:{message:'Invalid API key'}},/拒绝了此密钥/],
    [200,{},/无法识别/],[200,'bad json',/无法识别/],
    [429,{detail:{message:'too many requests'}},/HTTP 429/]
  ]){
    const p=new Providers(vault,{fetchImpl:async()=>response(body,{},status)});
    await assert.rejects(p.testElevenConnection(),expected);
  }
});
test('ElevenLabs 接收正文时超时也会终止，且只请求一次',async()=>{
  const controller=new AbortController();let calls=0;
  const p=new Providers(vault,{fetchImpl:async(url,{signal})=>{
    calls++;
    return {ok:true,json:()=>new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});controller.abort();
    })};
  }});
  await assert.rejects(p.testElevenConnection(controller.signal),/15 秒/);assert.equal(calls,1);
});

test('音频传输中断给出可操作的中文反馈且不重复提交',async()=>{
  let calls=0;
  const steps=[];
  const provider=new Providers(vault,{fetchImpl:async()=>{
    calls++;
    return {ok:true,arrayBuffer:async()=>{throw new TypeError('terminated');}};
  }});
  await assert.rejects(provider.synthesize({provider:'eleven',voiceId:'actor',text:'请等等。'},
    {onProgress:stage=>steps.push(stage)}),/声音传输中断.*核对平台用量/);
  assert.equal(calls,1);
  assert.deepEqual(steps,['正在接收声音']);
});
