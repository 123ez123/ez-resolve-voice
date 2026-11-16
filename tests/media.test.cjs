const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Media}=require('../lib/media.cjs');
test('随包音频组件真实处理 MP3、补静音、轻微加速与超长阻止',{skip:!fs.existsSync(path.resolve('runtime/ffmpeg'))?'需要先构建本机音频组件':false},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-media-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const m=new Media(path.resolve('runtime/ffmpeg'),path.resolve('runtime/ffprobe'));
  const source=path.join(dir,'source.wav');m.silence(source,1.004,48000);
  for(const duration of [1,2,88/25,88*1001/30000]){const out=path.join(dir,'out-'+duration+'.wav');await m.fit(source,out,duration);const info=await m.probe(out);assert.ok(Math.abs(info.duration-duration)<1/48000+1e-6);assert.equal(info.sampleRate,48000);}
  await assert.rejects(m.fit(source,path.join(dir,'too-short.wav'),0.5),/35%/);await assert.rejects(m.fit(source,path.join(dir,'invalid.wav'),0),/目标时长/);
  const sample=path.resolve('tests/fixtures/tone.mp3');assert.ok(fs.existsSync(sample));const info=await m.normalize(sample,path.join(dir,'mp3.wav'));assert.ok(info.duration>0);
});
