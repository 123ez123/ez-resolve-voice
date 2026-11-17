const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const run=promisify(execFile);
const audioExtensions=new Set(['.wav','.mp3','.m4a','.aac','.flac','.ogg','.opus','.aif','.aiff','.wma']);
const list=value=>Array.isArray(value)?value:value&&typeof value==='object'?Object.values(value):[];
// 拾取声线独立于待配音句子的绑定；只截取源文件，不切换或渲染时间线。
class VoiceReference {
 constructor(bridge,dir,ffmpeg,ffprobe){Object.assign(this,{bridge,dir,ffmpeg,ffprobe});this.pending=new Map();this.poolItems=new Map();fs.mkdirSync(dir,{recursive:true});}
 async context(expected){const ctx=await this.bridge.context();if(!expected||await ctx.project.GetUniqueId()!==expected.projectId||await ctx.timeline.GetUniqueId()!==expected.timelineId)throw Error('项目或时间线已切换，请重新选择音色');return ctx;}
 async choices(expected,mode='timeline'){
  const ctx=await this.context(expected);
  if(mode==='pool'){
   const pool=await ctx.project.GetMediaPool(),selected=list(await pool.GetSelectedClips()),folder=await pool.GetCurrentFolder?.(),items=list(folder&&await folder.GetClipList()),rows=[],seen=new Set(),folderName=folder?await folder.GetName():'';
   for(const [source,origin]of [[selected,'selected'],[items,'folder']])for(const item of source){const props=await item.GetClipProperty();if(!audioExtensions.has(path.extname(props['File Path']||'').toLowerCase()))continue;const id=await item.GetUniqueId();if(!id||seen.has(id))continue;seen.add(id);const key=JSON.stringify([expected.projectId,expected.timelineId,id]);this.poolItems.set(key,item);rows.push({mode:'pool',id,name:await item.GetName(),origin,folderName,projectId:expected.projectId,timelineId:expected.timelineId});}
   return rows;
  }
  if(mode!=='timeline')throw Error('无效参考声音来源');
  const {timecodeFrame,fpsRatio}=require('./resolve.cjs'),fps=fpsRatio(await ctx.timeline.GetSetting('timelineFrameRate')),head=timecodeFrame(await ctx.timeline.GetCurrentTimecode(),fps,String(await ctx.timeline.GetSetting('timelineDropFrameTimecode'))==='1'),rows=[];
  for(let i=1;i<=await ctx.timeline.GetTrackCount('audio');i++)for(const item of await ctx.timeline.GetItemListInTrack('audio',i)||[]){const start=await item.GetStart(),end=await item.GetEnd();if(start<=head&&end>head&&await item.GetClipEnabled())rows.push({mode:'timeline',name:await item.GetName(),binding:await this.bridge.snapshot(item,ctx),trackName:await ctx.timeline.GetTrackName('audio',i)});}
  return rows;
 }
 async capture(expected,choice){
  const ctx=await this.context(expected);let media,start=0,duration;
  if(choice?.mode==='timeline'){
   const b=choice.binding;if(!b||b.trackType!=='audio'||b.projectId!==expected.projectId||b.timelineId!==expected.timelineId)throw Error('无效声音片段');
   const target=await this.bridge.target(b),item=target.item;media=await item.GetMediaPoolItem();if(!media)throw Error('该声音没有独立源文件，请拖入本地参考声音');
   const props=await media.GetClipProperty(),fps=require('./resolve.cjs').fpsRatio(props.FPS||b.fps.n/b.fps.d),tc=props['Start TC'];
   if(!tc)throw Error('参考声音源时间码不可读，请拖入本地参考声音');
   const base=require('./resolve.cjs').timecodeFrame(tc,fps,String(props['Drop frame'])==='1')*fps.d/fps.n;
   start=await item.GetSourceStartTime()-base;duration=await item.GetSourceEndTime()-await item.GetSourceStartTime();
   if(!Number.isFinite(start)||start<-.001||!Number.isFinite(duration)||duration<=0)throw Error('参考声音入出点不可读，请拖入本地参考声音');
   start=Math.max(0,start);
  }else if(choice?.mode==='pool'){
   if(choice.projectId!==expected.projectId||choice.timelineId!==expected.timelineId)throw Error('参考声音所属项目已改变');
   media=this.poolItems.get(JSON.stringify([expected.projectId,expected.timelineId,choice.id]));
   if(!media||await media.GetUniqueId()!==choice.id)throw Error('媒体池声音已改变，请重新获取');
   const props=await media.GetClipProperty();if(!audioExtensions.has(path.extname(props['File Path']||'').toLowerCase()))throw Error('媒体池仅支持声音文件，请重新获取');
  }else throw Error('请选择参考声音');
  const props=await media.GetClipProperty(),file=props['File Path'];if(!file)throw Error('参考声音没有本地文件');
  const real=await fs.promises.realpath(file),stat=await fs.promises.stat(real);if(!stat.isFile())throw Error('参考声音离线，请重新链接');
  const key=crypto.createHash('sha256').update(JSON.stringify([real,stat.size,stat.mtimeMs,start,duration??null])).digest('hex'),dest=path.join(this.dir,key+'.wav');
  if(this.pending.has(key))return this.pending.get(key);
  const promise=(async()=>{const cached=fs.existsSync(dest);if(!cached){const temp=dest+'.partial.wav';try{await run(this.ffmpeg,['-hide_banner','-loglevel','error','-y','-ss',String(start),'-i',real,...(duration?['-t',String(duration)]:[]),'-vn','-ar','48000','-c:a','pcm_s16le',temp],{windowsHide:true,timeout:180000});fs.renameSync(temp,dest);}catch{try{fs.unlinkSync(temp);}catch{}throw Error('参考声音截取失败，请检查素材是否包含音频');}}
   const {stdout}=await run(this.ffprobe,['-v','error','-show_streams','-show_format','-of','json',dest],{windowsHide:true,timeout:30000}),info=JSON.parse(stdout);if(!info.streams.some(s=>s.codec_type==='audio')||Number(info.format.duration)<=0)throw Error('参考素材没有可用声音');
   await this.context(expected);if(choice.mode==='timeline')await this.bridge.target(choice.binding);
   if(Number(info.format.duration)>300)throw Error('样音超过 5 分钟，请在时间线上剪出需要的片段再拾取');
   return {path:dest,key,name:choice.name||await media.GetName(),cached,duration:Number(info.format.duration)};
  })();this.pending.set(key,promise);try{return await promise;}finally{this.pending.delete(key);}
 }
}
module.exports={VoiceReference};
