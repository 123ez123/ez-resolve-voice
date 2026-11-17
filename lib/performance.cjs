const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const MAX_BYTES=16*1024*1024,MAX_SECONDS=120;
function pcmStats(file){
  const b=fs.readFileSync(file);let data;
  if(b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WAVE')throw Error('录音转换格式异常');
  for(let offset=12;offset+8<=b.length;){const size=b.readUInt32LE(offset+4),end=offset+8+size;if(end>b.length)throw Error('录音文件不完整');if(b.toString('ascii',offset,offset+4)==='data'){data=b.subarray(offset+8,end);break;}offset=end+(size%2);}
  if(!data?.length)throw Error('没有录到声音');
  let peak=0,sum=0,clipped=0;for(let i=0;i+1<data.length;i+=2){const v=Math.abs(data.readInt16LE(i))/32768;peak=Math.max(peak,v);sum+=v*v;if(v>=.999)clipped++;}
  const count=Math.floor(data.length/2);return {peak,rms:Math.sqrt(sum/count),clippedRatio:clipped/count};
}
class Performances{
  constructor(dir,media){this.dir=path.join(dir,'performances');this.media=media;}
  async save({bytes,mime,text}){
    if(!(bytes instanceof ArrayBuffer)&&!ArrayBuffer.isView(bytes))throw Error('录音数据格式错误');
    const data=bytes instanceof ArrayBuffer?Buffer.from(bytes):Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(!data.length||data.length>MAX_BYTES)throw Error('录音过大或为空，请分句录制（每句最多 2 分钟）');
    if(!/^audio\/(webm|ogg)(;.*)?$/.test(mime||''))throw Error('录音格式不支持，请重新录制');
    const id=crypto.randomUUID(),draft=path.join(this.dir,'.draft-'+id),folder=path.join(this.dir,id);
    fs.mkdirSync(draft,{recursive:true,mode:0o700});
    try{
      const input=path.join(draft,mime.startsWith('audio/ogg')?'capture.ogg':'capture.webm'),output=path.join(draft,'performance.wav');
      fs.writeFileSync(input,data,{mode:0o600});
      // 浏览器录音常没有可靠的 duration；解码设置硬上限，避免错误文件撑满磁盘。
      await this.media.exec(['-i',input,'-t',String(MAX_SECONDS+1),'-vn','-ar','48000','-ac','1','-c:a','pcm_s16le',output]);
      const info=await this.media.probe(output);
      if(info.duration<.3||info.duration>MAX_SECONDS+.1)throw Error('请录制 0.3 秒至 2 分钟的表演');
      const levels=pcmStats(output);if(levels.peak<.001)throw Error('没有检测到有效声音，请检查麦克风后重录');
      const warning=levels.clippedRatio>.01?'录音有明显爆音，建议降低输入音量后重录':levels.rms<.005?'录音音量偏低，建议靠近麦克风后重录':'';
      fs.unlinkSync(input);fs.renameSync(draft,folder);
      return {id,file:path.join(folder,'performance.wav'),duration:info.duration,text,enabled:true,warning,createdAt:new Date().toISOString()};
    }catch(e){fs.rmSync(draft,{recursive:true,force:true});throw e;}
  }
  discardNew(record){
    // 仅撤回本次未绑定成功的草稿，绝不清理已有句子或历史任务引用的表演。
    if(record?.file===path.join(this.dir,record.id,'performance.wav')&&/^[a-f0-9-]{36}$/.test(record.id))fs.rmSync(path.dirname(record.file),{recursive:true,force:true});
  }
}
module.exports={Performances,pcmStats,MAX_BYTES,MAX_SECONDS};
