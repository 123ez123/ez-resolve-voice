const {test}=require('node:test'),assert=require('node:assert/strict');
const {remoteAddress}=require('../lib/audio-download.cjs'),{audioMapping,RunningHubAudio}=require('../lib/runninghub.cjs');
test('代理的 IPv4 与 IPv6 虚拟地址只在已知结果域名使用独立公网解析',async()=>{
 const fake=async()=>[{address:'198.18.0.200',family:4},{address:'::ffff:0:c612:c8',family:6}];let calls=0;
 const real=async()=>{calls++;return [{address:'116.136.45.172',family:4}];};
 const result=await remoteAddress('https://rh-comfyui01.tos-cn-beijing.volces.com/audio.mp3',fake,real);assert.equal(result.addresses[0].address,'116.136.45.172');assert.equal(calls,1);
 await assert.rejects(remoteAddress('https://other.invalid/audio',fake,real),/内部网络/);assert.equal(calls,1);
 await assert.rejects(remoteAddress('https://rh-comfyui01.tos-cn-beijing.volces.com/audio',fake,async()=>[{address:'127.0.0.1',family:4}]),/内部网络/);
 for(const url of ['http://public.example/a','https://127.0.0.1/a','https://[::1]/a','https://x:y@public.example/a'])await assert.rejects(remoteAddress(url,fake,real));
});
test('进阶单句补说话人标签，已带标签不重复；云端终止失败不能继续查询冒充重试',async()=>{
 const plain=audioMapping({model:'advanced',text:'你好',preserveEmotion:true},'voice','emotion');assert.equal(plain.nodes.find(n=>n.nodeId==='33').fieldValue,'[speaker_1]: 你好');
 const tagged=audioMapping({model:'advanced',text:'[speaker_1]: 你好'},'voice','emotion');assert.equal(tagged.nodes.find(n=>n.nodeId==='33').fieldValue,'[speaker_1]: 你好');
 const rh=new RunningHubAudio({key:()=> 'test',json:async()=>({status:'FAILED',errorCode:'805',failedReason:{exception_message:'Invalid input'}})});
 await assert.rejects(rh.post('/openapi/v2/query',{taskId:'paid'},'cn'),e=>e.remoteTerminal===true&&/Invalid input/.test(e.message));
});
