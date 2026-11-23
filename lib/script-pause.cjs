// 使用已回填的 48 kHz 单声道 PCM。只在低电平间隙伸缩，绝不删掉字或最后一个音节。
const fs=require('node:fs');
function adjustPause(source,destination,at,change){
  const wav=fs.readFileSync(source);
  if(wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')throw Error('请用插件回填的 WAV 调停顿');
  let format,data;
  for(let i=12;i+8<=wav.length;){
    const length=wav.readUInt32LE(i+4),end=i+8+length;if(end>wav.length)throw Error('声音文件不完整');
    const type=wav.toString('ascii',i,i+4);
    if(type==='fmt ')format=wav.subarray(i+8,end);
    if(type==='data'){data=wav.subarray(i+8,end);break;}i=end+length%2;
  }
  if(!data||!format||format.length<16||format.readUInt16LE()!==1||format.readUInt16LE(2)!==1||format.readUInt32LE(4)!==48000||format.readUInt16LE(14)!==16)throw Error('请用插件回填的 48 kHz 单声道 PCM 调停顿');
  const n=data.length/2,pos=Math.round(at*48000),delta=Math.round(change*48000),size=Math.abs(delta);
  if(!Number.isSafeInteger(pos)||!Number.isSafeInteger(size)||!size||pos<240||pos+size+240>=n)throw Error('落点须在句内，请减小调整帧数或另选一帧');
  function quiet(start,end){for(let i=start;i<end;i++)if(Math.abs(data.readInt16LE(i*2))>160)return false;return true;}
  if(!quiet(pos-240,pos+240))throw Error('此帧正在发声，请在字间的安静处调停顿');
  if(delta<0&&!quiet(pos,pos+size+240))throw Error('缩短会碰到发声，请减少帧数或另选安静处');
  if(delta>0&&!quiet(n-size-240,n))throw Error('句尾没有足够静音留给这次停顿，请减少帧数或重演本句');
  // 只在静音区拼接，给接缝 3 毫秒斜坡；文件总采样数和原剪点完全相同。
  if(delta>0){data.copy(data,(pos+size)*2,pos*2,(n-size)*2);data.fill(0,pos*2,(pos+size)*2);}
  else{data.copy(data,pos*2,(pos+size)*2);data.fill(0,(n-size)*2);}
  for(let i=0;i<144;i++){
    const a=pos-144+i,b=pos+(delta>0?size:0)+i;
    data.writeInt16LE(Math.round(data.readInt16LE(a*2)*(1-i/143)),a*2);
    data.writeInt16LE(Math.round(data.readInt16LE(b*2)*i/143),b*2);
  }
  fs.writeFileSync(destination,wav);return {duration:n/48000,sampleRate:48000,channels:1,bits:16,codec:'pcm_s16le'};
}
module.exports={adjustPause};
