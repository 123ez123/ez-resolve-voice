const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {atomic}=require('./store.cjs');
class LuaClient {
  constructor(dir,{onFailure=()=>{}}={}){
    this.dir=fs.realpathSync(dir);this.chain=Promise.resolve();this.closed=false;
    // 心跳也写同一块磁盘，不能让磁盘满从定时器逃出、直接结束整个配音进程。
    atomic(path.join(this.dir,'alive.json'),{time:Date.now()/1000});
    let lastHeartbeat=Date.now();
    this.heartbeat=()=>{
      if(this.closed)return;
      try{
        atomic(path.join(this.dir,'alive.json'),{time:Date.now()/1000});lastHeartbeat=Date.now();
      }catch(error){
        // Windows 的 Lua 读句柄可能短暂阻止替换；在宿主 30 秒超时前重试心跳，不重发任何剪辑操作。
        if(['EPERM','EBUSY','EACCES'].includes(error.code)&&Date.now()-lastHeartbeat<12000)return;
        this.close();try{onFailure(error);}catch{}
      }
    };
    this.timer=setInterval(this.heartbeat,2000);this.timer.unref();
    this.root=this.proxy(1);
  }
  proxy(handle){return new Proxy({_object:handle},{get:(target,method)=>{
    if(method==='then')return undefined; // 防止 await 把远程对象误判为 Promise。
    if(method==='_object')return handle;if(method==='toJSON')return ()=>({_object:handle});
    if(typeof method!=='string')return undefined;
    return (...args)=>this.call(handle,method,args);
  }});}
  decode(value){if(value&&typeof value==='object'){if(value._object)return this.proxy(value._object);if(Array.isArray(value))return value.map(v=>this.decode(v));return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,this.decode(v)]));}return value;}
  call(handle,method,args){
    const run=()=>new Promise((resolve,reject)=>{
      if(this.closed)return reject(Error('达芬奇脚本连接已关闭'));
      const id=crypto.randomUUID(),response=path.join(this.dir,'response-'+id+'.json'),deadline=Date.now()+60000;
      atomic(path.join(this.dir,'request.json'),{id,handle,method,args});
      const poll=()=>{
        if(this.closed)return reject(Error('达芬奇脚本连接已关闭'));
        if(fs.existsSync(response)){
          let result;try{result=JSON.parse(fs.readFileSync(response,'utf8'));fs.unlinkSync(response);}catch(e){this.close();return reject(Error('达芬奇响应无法读取，请重新打开插件后核对结果'));}
          if(!result.ok)return reject(Error(result.error||'达芬奇操作失败'));
          let value=this.decode(result.value);
          if(['GetVersion','GetItemListInTrack','GetLinkedItems','ImportMedia','AppendToTimeline','GetRenderJobList'].includes(method)&&value&&!Array.isArray(value))value=Object.values(value);
          return resolve(value);
        }
        // 超时后无法确认远端是否已执行写入，立即停止后续操作，防止排队重放。
        if(Date.now()>deadline){this.close();return reject(Error('达芬奇脚本响应超时，请关闭插件后从脚本菜单重新打开并核对结果'));}
        setTimeout(poll,15);
      };poll();
    });
    const result=this.chain.then(run,run);this.chain=result.catch(()=>{});return result;
  }
  close(){this.closed=true;clearInterval(this.timer);try{fs.writeFileSync(path.join(this.dir,'stop'),'');}catch{}}
}
module.exports={LuaClient};
