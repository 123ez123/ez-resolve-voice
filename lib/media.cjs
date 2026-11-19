const fs=require('node:fs');
const path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
class Media {
  constructor(ffmpeg,ffprobe){this.ffmpeg=ffmpeg;this.ffprobe=ffprobe;}
  silence(output,duration=1,sampleRate=16000){
    // 标准 PCM WAV：44 字节文件头 + 单声道 16bit 静音，连接测试无需额外解码器。
    const samples=Math.round(duration*sampleRate);if(!Number.isFinite(samples)||samples<1||samples>480000)throw Error('测试声音时长无效');
    const data=Buffer.alloc(44+samples*2);data.write('RIFF',0);data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(sampleRate,24);data.writeUInt32LE(sampleRate*2,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(samples*2,40);fs.writeFileSync(output,data);return output;
  }
  async exec(args){return run(this.ffmpeg,['-nostdin','-hide_banner','-loglevel','error','-y',...args],{windowsHide:true,timeout:300000,maxBuffer:1024*1024});}
  async probe(file){
    const {stdout}=await run(this.ffprobe,['-v','error','-show_format','-show_streams','-of','json',file],{windowsHide:true,timeout:30000,maxBuffer:1024*1024});
    const p=JSON.parse(stdout),audio=p.streams.find(x=>x.codec_type==='audio');
    const duration=Number(p.format.duration ?? audio?.duration);
    if(!audio||!Number.isFinite(duration)||duration<=0)throw Error('文件没有可用的声音');
    return {codec:audio.codec_name,bits:Number(audio.bits_per_sample)||null,duration,sampleRate:Number(audio.sample_rate),channels:audio.channels};
  }
  async normalize(input,output){await this.exec(['-i',input,'-vn','-ar','48000','-ac','1','-c:a','pcm_s16le',output]);return this.probe(output);}
  async slice(input,output,start,duration,asr=false){
    if(!Number.isFinite(start)||start<0||!Number.isFinite(duration)||duration<=0)throw Error('无效取音范围');
    await this.exec(['-i',input,'-ss',String(start),'-t',String(duration),'-vn','-ar',asr?'16000':'48000','-ac','1','-c:a','pcm_s16le',output]);return output;
  }
  async asr(input,output){await this.exec(['-i',input,'-vn','-ar','16000','-ac','1','-c:a','pcm_s16le',output]);return fs.readFileSync(output);}
  async fit(input,output,target){
    if(!Number.isFinite(target)||target<=0)throw Error('目标时长无效');
    const {duration}=await this.probe(input),ratio=duration/target;
    if(ratio>1.35)throw Error('需要加速超过 35%，容易损伤表演。可改用“完整声音”回填（可能超出原句），或缩短台词重新生成。');
    // 只压缩语速或补静音，不裁掉台词；留出精确采样长度，避免回填短一帧。
    const filters=ratio>1?`atempo=${ratio},apad`:'apad';
    await this.exec(['-i',input,'-af',filters,'-t',String(target),'-ar','48000','-ac','1','-c:a','pcm_s16le',output]);
    return this.probe(output);
  }
  async import(file,dir){
    const canonical=fs.realpathSync(file),stat=fs.statSync(canonical);
    if(!stat.isFile()||stat.size>200*1024*1024)throw Error('请选择 200 MB 以内的声音文件');
    if(!['.wav','.mp3','.m4a','.aiff','.aif','.flac','.ogg'].includes(path.extname(file).toLowerCase()))throw Error('支持 WAV、MP3、M4A、AIFF、FLAC、OGG');
    fs.mkdirSync(dir,{recursive:true});const out=path.join(dir,'reference.wav');
    const info=await this.normalize(canonical,out);
    if(info.duration>300)throw Error('样音请控制在 5 分钟以内');
    return {file:out,name:path.basename(file),...info};
  }
}
module.exports={Media};
