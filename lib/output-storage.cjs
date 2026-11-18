const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function safeName(value,fallback){let name=String(value||fallback).normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,65).replace(/[. ]+$/,'')||fallback;if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))name='_'+name;return name;}
function takeName(job){
  const p=job.params;
  const raw=p.kind==='performance'?require('./performance-task.cjs').EVENTS[p.eventType]:p.text;
  const words=String(raw||'配音').replace(/\[[^\]]*\]/gu,'').trim();
  const first=words.split(/[。，！？、：；,!?;:\r\n]/u).find(v=>v.trim());
  const excerpt=Array.from(first?.trim()||words).slice(0,12).join('');
  const number=String(job.lineNumber||1).padStart(2,'0');
  const speaker=p.kind==='script'?safeName(Array.from(p.speaker||'角色').slice(0,14).join(''),'角色')+' ':'';
  return number+' '+speaker+safeName(excerpt,'配音')+' V'+(job.takeNumber||1);
}
class OutputStorage{
  constructor(defaultDirectory,settings){this.defaultDirectory=defaultDirectory;this.settings=settings;}
  directory(){return this.settings().outputDirectory||this.defaultDirectory;}
  check(directory){
    if(typeof directory!=='string'||!path.isAbsolute(directory))throw Error('请选择完整的输出目录');
    fs.mkdirSync(directory,{recursive:true});
    const file=path.join(directory,'.ez-write-'+crypto.randomUUID());
    try{fs.writeFileSync(file,'',{flag:'wx',mode:0o600});}catch{throw Error('该目录不可写，请选择其他目录');}finally{if(fs.existsSync(file))fs.unlinkSync(file);}
    return fs.realpathSync(directory);
  }
  async write(job,session,encode){
    const root=this.check(job.outputDirectory||this.directory());
    const folder=job.params.kind==='script'
      ?path.join(root,'剧本配音',safeName(job.sceneTitle,'剧本'),safeName(job.params.speaker,'角色'))
      :path.join(root,safeName(session?.context?.project,'未命名工程'),safeName(job.binding?.timelineName||session?.context?.timeline,'时间线'));
    fs.mkdirSync(folder,{recursive:true});
    const name=takeName(job),temp=path.join(folder,'.ez-'+crypto.randomUUID()+'.wav');
    try{
      const info=await encode(temp);
      // 编码完成才发布。独占预留避免同名场次、重复台词及其它进程之间互相覆盖。
      for(let copy=1;;copy++){
        const file=path.join(folder,name+(copy===1?'':' ('+copy+')')+'.wav');
        try{fs.closeSync(fs.openSync(file,'wx',0o600));}
        catch(error){if(error.code==='EEXIST')continue;throw error;}
        try{fs.renameSync(temp,file);}
        catch(error){fs.unlinkSync(file);throw error;}
        return {file,info};
      }
    }finally{fs.rmSync(temp,{force:true});}
  }
}
module.exports={OutputStorage,safeName,takeName};
