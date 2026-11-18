const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true, mode:0o700});
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, JSON.stringify(value, null, 2)); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (error) {
    // 半写入的临时文件不是恢复副本；原文件始终不动。
    try { fs.unlinkSync(tmp); } catch {}
    throw error;
  }
}
function read(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { throw new Error('本地记录损坏，已停止写入以保护原数据：' + path.basename(file)); }
}
class Store {
  constructor(dir) {
    this.dir=dir; this.file=path.join(dir,'workspace.json');
    this.data=read(this.file,{version:1,roles:[],sessions:[],jobs:[]});
    validateWorkspace(this.data);
    // 启动时保留一份经过结构验证的原记录；不自动用备份覆盖损坏文件。
    this.backupFile=path.join(dir,'workspace.backup.json');
    if(fs.existsSync(this.file))atomic(this.backupFile,this.data);
    for(const role of this.data.roles){delete role.cloning;for(const c of Object.values(role.clones||{}))if(c.status==='running')c.status='uncertain';}
    for(const session of this.data.sessions)for(const clip of session.clips)if(clip.status==='reading'){clip.status='interrupted';clip.error='上次取音中断，可继续识别；已提交的识别会继续查询。';}
    // 中断的付费请求不能盲目重发。保留参数和任务号，由用户决定是否重试。
    for (const job of this.data.jobs) if (['queued','running'].includes(job.status)) {
      job.status='interrupted';job.error='上次运行中断。请先检查平台用量，再重试这一句。';
    }
    this.save();
  }
  save(){ atomic(this.file,this.data); }
}
function validateWorkspace(data){
  const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
  const valid=object(data)&&data.version===1&&['roles','sessions','jobs'].every(k=>Array.isArray(data[k]))&&
    data.roles.every(object)&&data.jobs.every(object)&&data.sessions.every(s=>object(s)&&typeof s.id==='string'&&Array.isArray(s.clips)&&Array.isArray(s.rows)&&s.clips.every(object)&&s.rows.every(object));
  if(!valid)throw Error('工作台记录格式或版本不兼容，已保留原文件。请备份 workspace.json，并核对同目录 workspace.backup.json；不要覆盖后继续生成。');
}
class Vault {
  constructor(dir, safeStorage) {
    this.file=path.join(dir,'credentials.enc.json');this.safeStorage=safeStorage;
    this.records=read(this.file,{});
    this.bootstrap=path.join(dir,'credentials.bootstrap.json');
  }
  available(){return !!this.safeStorage?.isEncryptionAvailable() && this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text';}
  importBootstrap(){
    if (!fs.existsSync(this.bootstrap)) return;
    if (!this.available()) throw Error('系统密钥存储尚未就绪，请解锁系统钥匙串后重试。');
    const data=read(this.bootstrap,{});this.set(data);fs.unlinkSync(this.bootstrap);
  }
  get(id){
    if (!this.records[id]) return '';
    if (!this.available()) throw Error('系统密钥存储不可用，请解锁系统钥匙串。');
    try{return this.safeStorage.decryptString(Buffer.from(this.records[id],'base64'));}
    catch{throw Error('无法解锁这项已保存的密钥，请在设置中重新填入。');}
  }
  set(values){
    if (!this.available()) throw Error('系统密钥存储不可用，未保存明文密钥。');
    const next={...this.records};
    for (const [key,value] of Object.entries(values)) {
      if (!['asr','translation','volc','minimax','fish','eleven','runninghub','deepseek'].includes(key)) continue;
      if (typeof value !== 'string' || value.length>1000) throw Error('密钥格式错误');
      if (value==='__DELETE__') delete next[key];
      else if(value.trim()) next[key]=this.safeStorage.encryptString(value.trim()).toString('base64');
    }
    // 校验和落盘都成功后才切换内存，避免界面显示未实际保存的新密钥。
    atomic(this.file,next);this.records=next;
  }
  status(){return Object.fromEntries(['asr','translation','volc','minimax','fish','eleven','runninghub','deepseek'].map(k=>[k,!!this.records[k]]));}
  redact(value){
    let s=String(value);
    for(const k of Object.keys(this.records)){try{const key=this.get(k);if(key)s=s.split(key).join('[已隐藏]');}catch{}}
    return s.replace(/(?:Bearer|xi-api-key|X-Api-Key)\s*[:=]?\s*[^\s,}]+/gi,'[密钥已隐藏]');
  }
}
module.exports={atomic,read,Store,Vault,validateWorkspace};
