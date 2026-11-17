const fs=require('node:fs');
const path=require('node:path');
const {download}=require('./audio-download.cjs');
const {assertConversion}=require('./performance-task.cjs');

// 工作流编号及节点沿用用户提供的 0.1.0 声音模块；不接入任何视频工作流。
function audioMapping(p,reference,source){
  assertConversion(p);
  const node=(nodeId,fieldName,fieldValue)=>({nodeId,fieldName,fieldValue:String(fieldValue)});
  if(!reference)throw Error('请先选择参考音色');
  const model=p.model||'indextts2',tone=!!p.preserveEmotion;
  if(model==='convert'){
    if(!source)throw Error('音色转换需要表演音频');
    if(p.text!==(p.performanceText??p.originalText))throw Error('音色转换保留表演中的台词；修改台词请选“音色克隆 V1”');
    return {id:'2013613374315171841',nodes:[node('5','audio',reference),node('10','audio',source)]};
  }
  if(!p.text?.trim())throw Error('请输入新台词');
  if(model==='indextts2')return {id:p.site==='international'?'2086849441009971202':'2067594933602705409',nodes:[node('56','audio',reference),...(tone?[node('63','audio',source)]:[]),node('60','value',p.text),node('66','index',tone?'1':'0')]};
  if(model==='advanced'){
    let prompt=p.text.trim().replace(/(^|\s+)@?音频1\s*[:：]?\s*/g,'$1[speaker_1]: ').replace(/(^|\s+)@?音频2\s*[:：]?\s*/g,'$1[speaker_2]: ');
    // LongCat 节点要求说话人标签；普通单句自动补角色 1，避免云端空文本失败。
    if(!/\[speaker_\d+\]\s*:/i.test(prompt))prompt='[speaker_1]: '+prompt;
    return {id:'2050165249344585729',nodes:[node('1','audio',reference),...(tone?[node('25','audio',source)]:[]),node('33','prompt',prompt),node('37','index',tone?'2':'1')]};
  }
  throw Error('不支持的声音工作流');
}
class RunningHubAudio{
  constructor(providers,{downloadImpl=download}={}){this.providers=providers;this.download=downloadImpl;}
  base(site){return site==='international'?'https://www.runninghub.ai':'https://www.runninghub.cn';}
  async post(endpoint,body,site,signal){
    const j=await this.providers.json(this.base(site)+endpoint,body,{'Authorization':'Bearer '+this.providers.key('runninghub'),'Content-Type':'application/json'},signal);
    if(endpoint.endsWith('/query')&&['FAILED','FAILURE','ERROR','CANCELLED'].includes(String(j.data?.status||j.status||'').toUpperCase())){
      const d=j.data||j,e=Error('声音工作流失败：'+String(d.failedReason?.exception_message||d.errorMessage||d.message||d.status).slice(0,400));e.remoteTerminal=true;throw e;
    }
    if(j.code!==undefined&&Number(j.code)!==0&&!(endpoint.endsWith('/query')&&[804,813].includes(Number(j.code))))throw Error(`RunningHub ${j.code}：${String(j.msg||j.message||'请求失败').slice(0,400)}`);
    const error=j.errorCode??j.data?.errorCode;
    if(error!==undefined&&error!==null&&String(error).trim()!==''&&String(error)!=='0')throw Error('RunningHub：'+String(j.errorMessage||j.data?.errorMessage||error).slice(0,400));
    return j;
  }
  async test(){await this.post('/uc/openapi/accountStatus',{apikey:this.providers.key('runninghub')},this.providers.settings().runninghubSite);return {message:'RunningHub 账户连接成功；声音工作流需生成一句验证'};}
  async upload(file,site,signal){
    const form=new FormData();form.set('file',await fs.openAsBlob(file,{type:'audio/wav'}),path.basename(file));
    const r=await this.providers.request(this.base(site)+'/openapi/v2/media/upload/binary',{method:'POST',headers:{Authorization:'Bearer '+this.providers.key('runninghub')},body:form,signal});
    const j=await r.json();if(j.code!==undefined&&Number(j.code)!==0)throw Error('RunningHub 上传失败：'+String(j.msg||j.message||j.code));
    const d=j.data||j,url=d.download_url||d.downloadUrl||d.fileUrl||d.file_url||d.url;
    if(typeof url!=='string'||!url.startsWith('https://'))throw Error('样音上传未返回有效地址');return url;
  }
  async synthesize(p,{signal,requestId,onSubmitted=()=>{},onSubmitting=()=>{},onProgress=()=>{},outputDir}={}){
    const site=p.site||this.providers.settings().runninghubSite||'cn';
    let taskId=requestId;
    if(!taskId){
      onProgress('正在上传样音');const reference=await this.upload(p.referenceFile,site,signal);
      const needsSource=p.preserveEmotion||p.model==='convert';
      const performance=p.performanceFile||p.sourceFile;
      const source=needsSource?(performance===p.referenceFile?reference:await this.upload(performance,site,signal)):'';
      const map=audioMapping({...p,site},reference,source);
      await onSubmitting();
      const j=await this.post('/openapi/v2/run/ai-app/'+map.id,{nodeInfoList:map.nodes},site,signal);
      taskId=j.data?.taskId||j.taskId;
      if(!taskId)throw Error('提交结果不明确，未自动重提，请检查 RunningHub 任务列表');
      // 先持久化任务号，再轮询；关闭软件或网络中断后继续查询，不再次付费提交。
      await onSubmitted(String(taskId));
    }
    onProgress('云端生成中');
    for(let i=0;i<600;i++){
      signal?.throwIfAborted();
      const j=await this.post('/openapi/v2/query',{taskId:String(taskId)},site,signal),d=j.data||j;
      const status=String(d.status||d.taskStatus||'').toUpperCase();
      if(['FAILED','FAILURE','ERROR','CANCELLED'].includes(status)){
        const e=Error('声音工作流失败：'+String(d.errorMessage||d.failedReason||d.message||status).slice(0,400));e.remoteTerminal=true;throw e;
      }
      const rows=Array.isArray(d)?d:d.results??d.outputs??[];
      if(!Array.isArray(rows))throw Error('声音结果格式异常，任务号已保留，可继续查询');
      const item=rows.find(x=>x&&(x.audioUrl||/audio|^(wav|mp3|m4a|flac|ogg|aac)$/i.test(String(x.fileType||x.type||''))||/\.(wav|mp3|m4a|flac|ogg|aac)(?:[?#]|$)/i.test(String(x.url||x.fileUrl||''))));
      const url=item&&(item.audioUrl||item.url||item.fileUrl);
      if(url){
        onProgress('正在取回声音');if(!outputDir)throw Error('缺少声音下载目录');
        const file=path.join(outputDir,'cloud-audio');await this.download(url,file,signal,{maxBytes:100*1024*1024});
        return fs.readFileSync(file);
      }
      if(['SUCCESS','COMPLETED','FINISHED'].includes(status))throw Error('工作流已完成，但没有声音结果；任务号已保留');
      await this.providers.wait(2000,signal);
    }
    throw Error('声音工作流仍在处理，任务号已保留，可继续查询');
  }
}
module.exports={RunningHubAudio,audioMapping};
