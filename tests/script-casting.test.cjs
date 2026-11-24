const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs'),{Providers}=require('../lib/providers.cjs');

test('两个角色可复用手输 ID，覆盖场次音色后重开仍记住以前使用的 ID',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-casting-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const options={dir,vault:{status:()=>({}),redact:String},media:{}};
  const e=new Engine(options),s=await e.scripts.analyze({manual:true,source:'小林：回来。\n林医生：等等。'});
  const cast=id=>s.rows.map(r=>({speaker:r.speaker,voiceId:id}));
  e.scripts.save({...s,voices:cast('custom-one')});
  assert.deepEqual(e.scripts.prepare(s,s.rows).map(x=>x.p.voiceId),['custom-one','custom-one']);
  e.scripts.save({...s,voices:cast('custom-two')});
  assert.deepEqual(new Engine(options).scripts.recentVoices().map(v=>v.voiceId),['custom-two','custom-one']);
});

test('音色样音只读取平台资料，无样音时不发起合成',async()=>{
  const url='https://storage.googleapis.com/eleven-public-prod/test/preview.mp3',calls=[];
  let preview=url;
  const provider=new Providers({get:()=>'test',redact:String},{fetchImpl:async(u,opts)=>{
    calls.push([u,opts.method||'GET']);if(u===url){assert.equal(opts.headers,undefined);return new Response('audio');}return Response.json({preview_url:preview});
  }});
  assert.equal((await provider.voicePreview('custom')).toString(),'audio');
  preview='';await assert.rejects(provider.voicePreview('custom'),/没有公开样音/);
  const info=['https://api.elevenlabs.io/v1/voices/custom','GET'];
  assert.deepEqual(calls,[info,[url,'GET'],info]);
});
