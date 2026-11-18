const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function safeName(value,fallback){let name=String(value||fallback).normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'').slice(0,65).replace(/[. ]+$/,'')||fallback;if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))name='_'+name;return name;}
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
  target(job,session){
    const root=this.check(job.outputDirectory||this.directory()),project=safeName(session?.context?.project,'未命名工程'),timeline=safeName(job.binding?.timelineName||session?.context?.timeline,'时间线');
    // 每次生成独立文件夹，保留所有版本；换目录只影响新生成的声音。
    const folder=job.params.kind==='script'?path.join(root,'剧本配音',safeName(job.sceneTitle,'剧本'),safeName(job.params.speaker,'角色'),job.id):path.join(root,project,timeline,job.id);fs.mkdirSync(folder,{recursive:true});
    return path.join(folder,safeName(job.params.kind==='performance'?require('./performance-task.cjs').EVENTS[job.params.eventType]:job.params.text,'配音')+'.wav');
  }
}
module.exports={OutputStorage,safeName};
