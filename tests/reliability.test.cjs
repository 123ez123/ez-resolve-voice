const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs'),{Store,atomic}=require('../lib/store.cjs'),{ResolveBridge}=require('../lib/resolve.cjs');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-reliability-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'source.wav');fs.writeFileSync(file,'fixture');
 const e=new Engine({dir,vault:{status:()=>({}),redact:String},providers:{key:()=> 'fixture',synthesize:async()=>Buffer.from('audio')},media:{normalize:async()=>({duration:1}),fit:async(_i,o)=>fs.writeFileSync(o,'output')}});
 const b={id:'clip',projectId:'p',timelineId:'t',start:0,end:100,fps:{n:25,d:1},trackIndex:1,trackType:'audio'};
 const rows=[0,1].map(i=>({id:'r'+i,clipId:'c'+i,binding:{...b,id:'clip'+i},offset:0,frames:100,sourceFile:file,text:'测试',originalText:'测试',revision:0,selected:true,overrides:{}}));
 e.store.data.sessions=[{id:'s',context:{project:'测试'},clips:rows.map(r=>({id:r.clipId,binding:r.binding,sourceFile:file,selected:r.id==='r0',status:'pending'})),rows}];e.changed();
 return {e,dir,rows,payload:{sessionId:'s',rowIds:rows.map(r=>r.id),options:{provider:'volc',voiceId:'fixture'}}};
}
async function drained(e){while(e.running)await new Promise(r=>setTimeout(r,1));}
test('合法 JSON 结构损坏与未来版本均不覆盖原文件；原有备份保持',t=>{
 const {dir,e}=fixture(t);new Store(dir);const backup=fs.readFileSync(e.store.backupFile||path.join(dir,'workspace.backup.json'));
 for(const data of [{},null,{version:9,roles:[],sessions:[],jobs:[]},{version:1,roles:[],jobs:[],sessions:[{id:'s',clips:null,rows:[]}]}]){const raw=JSON.stringify(data);fs.writeFileSync(e.store.file,raw);assert.throws(()=>new Store(dir),/格式|版本/);assert.equal(fs.readFileSync(e.store.file,'utf8'),raw);assert.deepEqual(fs.readFileSync(path.join(dir,'workspace.backup.json')),backup);}
});
test('原子保存重命名失败不损坏原文件，也不遗留半写临时文件',t=>{
 const {dir}=fixture(t),file=path.join(dir,'atomic.json');atomic(file,{saved:true});const rename=fs.renameSync;fs.renameSync=(a,b)=>{if(b===file)throw Object.assign(Error('模拟磁盘错误'),{code:'ENOSPC'});return rename(a,b);};
 try{assert.throws(()=>atomic(file,{saved:false}),/磁盘/);}finally{fs.renameSync=rename;}
 assert.deepEqual(JSON.parse(fs.readFileSync(file)),{saved:true});assert.equal(fs.readdirSync(dir).filter(f=>f.endsWith('.tmp')).length,0);
});
test('提交成功但保存失败：收住后台异常、停止下一项、保留任务号，恢复后只查询一次',async t=>{
 const {e,payload}=fixture(t);payload.options={provider:'runninghub',model:'indextts2',voiceMode:'original'};let submitted=0,queries=0,fail=true;const save=e.store.save.bind(e.store);
 e.store.save=()=>{if(fail&&e.store.data.jobs.some(j=>j.remoteTaskId))throw Error('模拟磁盘已满');save();};
 e.providers.synthesize=async(_p,o)=>{if(o.requestId)queries++;else{submitted++;await o.onSubmitted('existing-remote');}return Buffer.from('audio');};
 const jobs=e.generate(payload);await drained(e);assert.equal(submitted,1);assert.ok(e.state().storageError);assert.equal(e.running,false);assert.equal(jobs[0].remoteTaskId,'existing-remote');assert.equal(jobs[1].status,'interrupted');assert.equal(e.pending.length,0);
 assert.throws(()=>e.generate(payload),/保存失败/);assert.throws(()=>e.updateRow({sessionId:'s',rowId:'r0',text:'不应该覆盖'}),/保存失败/);
 fail=false;e.retryStorage();assert.equal(e.state().storageError,null);assert.equal(new Store(e.dir).data.jobs.find(j=>j.id===jobs[0].id).remoteTaskId,'existing-remote');
 e.resumeJob({jobId:jobs[0].id});await drained(e);assert.equal(jobs[0].status,'complete');assert.equal(submitted,1);assert.equal(queries,1);
});
test('入队前保存失败不调用模型；初始分析状态保存失败可恢复，不永久卡忙碌',async t=>{
 const {e,payload}=fixture(t);let calls=0;e.providers.synthesize=async()=>{calls++;return Buffer.from('audio');};const save=e.store.save.bind(e.store);e.store.save=()=>{throw Error('磁盘故障');};assert.throws(()=>e.generate(payload),/保存失败/);assert.equal(calls,0);
 e.store.save=save;e.retryStorage();e.store.save=()=>{throw Error('磁盘故障');};await assert.rejects(e.analyze({sessionId:'s'}),/保存失败/);assert.equal(e.operation,null);e.store.save=save;e.retryStorage();
});
test('分析提交号保存失败也会结束后台状态，并提供恢复而不是未处理拒绝',async t=>{
 const {e}=fixture(t);e.media.asr=async()=>Buffer.from('audio');e.providers.recognize=async(_b,o)=>{await o.onSubmitted('asr-remote');return [];};const save=e.store.save.bind(e.store);e.store.save=()=>{if(e.session('s').clips.some(c=>c.asrId))throw Error('写盘失败');save();};
 await e.analyze({sessionId:'s'});await e.background;assert.equal(e.operation,null);assert.ok(e.storageError);assert.equal(e.session('s').clips[0].asrId,'asr-remote');
});
test('无任务号的模糊提交结果不能普通重试，明确核对后才允许新请求',async t=>{
 const {e,payload}=fixture(t);let calls=0;e.providers.synthesize=async(_p,o)=>{await o.onSubmitting();calls++;throw Error('响应丢失');};
 const [j]=e.generate({...payload,rowIds:['r0']});await drained(e);assert.ok(j.submissionPending);assert.throws(()=>e.generate({...payload,rowIds:['r0'],force:true}),/核对/);assert.equal(calls,1);
 e.providers.synthesize=async()=>{calls++;return Buffer.from('audio');};e.generate({...payload,rowIds:['r0'],acknowledgeUncertain:[j.id],force:true});await drained(e);assert.equal(calls,2);assert.ok(j.uncertaintyAcknowledged);
});
test('明确拒绝的生成请求不标作可能已受理；并发重复点击沿用当前任务',async t=>{
 const {e,payload}=fixture(t);let release;e.providers.synthesize=async(_p,o)=>{await o.onSubmitting();await new Promise(r=>release=r);throw Object.assign(Error('权限拒绝'),{definitelyRejected:true});};
 const [j]=e.generate({...payload,rowIds:['r0']});await new Promise(r=>setImmediate(r));assert.equal(e.generate({...payload,rowIds:['r0']})[0].id,j.id);release();await drained(e);assert.equal(j.submissionPending,false);
});
test('仅选当前批量替换选择：先验证所有 ID，避免只取消了旧选择',t=>{
 const {e,rows}=fixture(t);assert.throws(()=>e.selectRows({sessionId:'s',rowIds:['missing'],selected:true,replace:true}));assert.ok(rows.every(r=>r.selected));e.selectRows({sessionId:'s',rowIds:['r0'],selected:true,replace:true});assert.deepEqual(rows.map(r=>r.selected),[true,false]);
});
test('静音只处理左侧所选；缺少恢复记录不擅自打开未更改声音',async t=>{
 const {e}=fixture(t),calls=[];e.bridge={inTimeline:async(_b,f)=>f(),muteSource:async(b,m,{onSnapshot})=>{calls.push(b.id);if(m)await onSnapshot([{id:b.id,start:0,end:100,enabled:true}]);return {muted:m,count:1};}};
 await e.mute({sessionId:'s',muted:true});assert.deepEqual(calls,['clip0']);assert.ok(e.session('s').clips[0].muteSnapshot);await e.mute({sessionId:'s',muted:false,clipIds:['c0','c1']});assert.deepEqual(calls,['clip0','clip0']);assert.equal(e.session('s').clips[0].muteSnapshot,undefined);
});
test('达芬奇静音先持久化：保存失败零写入；原先关闭的片段恢复后仍关闭',async t=>{
 const {dir}=fixture(t),bridge=new ResolveBridge({},dir);let enabled=false,writes=0,snapshot;
 const item={GetTrackTypeAndIndex:async()=>['audio',1],GetStart:async()=>0,GetEnd:async()=>100,GetUniqueId:async()=>'item',GetClipEnabled:async()=>enabled,SetClipEnabled:async v=>{writes++;enabled=v;return true;}};
 bridge.target=async()=>({item});bridge.resolve={GetProjectManager:async()=>({SaveProject:async()=>true})};const binding={trackType:'audio',start:0,end:100};
 await assert.rejects(bridge.muteSource(binding,true,{onSnapshot:()=>{throw Error('保存失败');}}),/保存失败/);assert.equal(writes,0);
 await bridge.muteSource(binding,true,{onSnapshot:s=>snapshot=s});assert.equal(snapshot[0].enabled,false);await bridge.muteSource(binding,false,{previous:snapshot});assert.equal(enabled,false);await assert.rejects(bridge.muteSource(binding,false),/没有本工具/);
});
test('同一原声的跨批次静音不覆盖第一份恢复记录',async t=>{
 const {e}=fixture(t);let writes=0;e.bridge={inTimeline:async(_b,f)=>f(),muteSource:async(b,m,{onSnapshot})=>{writes++;await onSnapshot([{id:b.id,start:0,end:100,enabled:true}]);return {muted:m,count:1};}};
 const other=structuredClone(e.session('s'));other.id='other';other.name='旧批次';e.store.data.sessions.push(other);await e.mute({sessionId:'other',muted:true});await assert.rejects(e.mute({sessionId:'s',muted:true}),/旧批次/);assert.equal(writes,1);assert.equal(other.clips[0].muteSnapshot[0].enabled,true);
});
test('设置先完整校验；密钥校验或写盘失败不切换内存状态',async t=>{
 const {e,dir}=fixture(t),before={...e.settings};await assert.rejects(e.configure({translationModel:'new-model',runninghubSite:'invalid'}),/无效/);assert.deepEqual(e.settings,before);
 const {Vault}=require('../lib/store.cjs'),v=new Vault(dir,{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()});v.set({asr:'test-before'});
 assert.throws(()=>v.set({asr:'test-after',volc:123}),/格式/);assert.equal(v.get('asr'),'test-before');
 const rename=fs.renameSync;fs.renameSync=(a,b)=>{if(b===v.file)throw Error('模拟磁盘失败');return rename(a,b);};try{assert.throws(()=>v.set({asr:'test-after'}),/磁盘/);}finally{fs.renameSync=rename;}assert.equal(v.get('asr'),'test-before');
});
test('桥接心跳写盘失败不会逃出定时器，会关闭连接并通知暂停',async t=>{
 const {dir,e}=fixture(t),{LuaClient}=require('../lib/lua-client.cjs');let reported=0;const c=new LuaClient(dir,{onFailure:error=>{reported++;e.storageFailed(error);}});t.after(()=>c.close());const rename=fs.renameSync;
 fs.renameSync=(a,b)=>{if(b===path.join(c.dir,'alive.json'))throw Error('磁盘满');return rename(a,b);};try{assert.doesNotThrow(()=>c.heartbeat());}finally{fs.renameSync=rename;}
 assert.equal(c.closed,true);assert.equal(reported,1);assert.ok(e.storageError);await assert.rejects(c.root.GetProjectManager(),/连接已关闭/);c.heartbeat();assert.equal(reported,1);
});
test('短暂的心跳文件共享冲突可恢复，持续冲突在宿主超时前关闭',t=>{
 const {dir}=fixture(t),{LuaClient}=require('../lib/lua-client.cjs');
 const c=new LuaClient(dir);t.after(()=>c.close());
 const rename=fs.renameSync,now=Date.now();let locked=true;
 t.mock.method(fs,'renameSync',(a,b)=>{
   if(locked&&b===path.join(c.dir,'alive.json'))throw Object.assign(Error('共享冲突'),{code:'EPERM'});
   return rename(a,b);
 });
 c.heartbeat();assert.equal(c.closed,false);
 locked=false;c.heartbeat();assert.equal(c.closed,false);
 locked=true;t.mock.method(Date,'now',()=>now+15000);c.heartbeat();assert.equal(c.closed,true);
});
test('音色创建前保存失败不会卡住上传；成功后的保存失败仍保留音色 ID',async t=>{
 const {e,rows}=fixture(t),role={id:'role',name:'角色',reference:{file:rows[0].sourceFile}};e.store.data.roles=[role];const payload={roleId:'role',options:{provider:'fish'}};let calls=0,fail=false;const save=e.store.save.bind(e.store);
 e.providers.clone=async(_p,o)=>{await o.onSubmitting();calls++;return {voiceId:'created'};};e.store.save=()=>{throw Error('故障');};await assert.rejects(e.cloneRole(payload),/保存失败/);assert.equal(calls,0);assert.equal(role.cloning,undefined);
 e.store.save=save;e.retryStorage();e.store.save=()=>{if(fail||Object.values(role.clones).some(c=>c.status==='ready')){fail=true;throw Error('故障');}save();};await assert.rejects(e.cloneRole(payload),/保存失败/);assert.equal(calls,1);assert.equal(role.options.voiceId,'created');assert.equal(Object.values(role.clones)[0].status,'ready');
 e.store.save=save;e.retryStorage();await e.cloneRole(payload);assert.equal(calls,1);
});
test('只应用情绪保留各句身份、台词与录音，无需重复修改的版本不失效',t=>{
 const {e,rows}=fixture(t);rows[0].overrides={provider:'runninghub',voiceMode:'reference',referenceRoleId:'actor',preserveEmotion:true};rows[1].overrides={provider:'runninghub',voiceMode:'original',preserveEmotion:false};
 e.applyEmotion({sessionId:'s',rowIds:['r0','r1'],preserveEmotion:true,options:{provider:'runninghub',voiceMode:'original',preserveEmotion:false}});
 assert.equal(rows[0].overrides.referenceRoleId,'actor');assert.equal(rows[1].overrides.voiceMode,'original');assert.deepEqual(rows.map(r=>r.revision),[0,1]);assert.ok(rows.every(r=>r.text==='测试'&&r.overrides.preserveEmotion));
});
test('批量情绪先整组检查：无效 ID、固定录音和不支持引擎不产生半组修改',t=>{
 const {e,rows}=fixture(t),payload={sessionId:'s',rowIds:['r0','r1'],preserveEmotion:false,options:{provider:'runninghub',preserveEmotion:true}};
 rows[1].performance={enabled:true};assert.throws(()=>e.applyEmotion(payload),/固定/);assert.ok(rows.every(r=>r.revision===0));delete rows[1].performance;rows[1].overrides={provider:'volc'};assert.throws(()=>e.applyEmotion(payload),/未接入/);assert.equal(rows[0].overrides.preserveEmotion,undefined);assert.throws(()=>e.applyEmotion({...payload,rowIds:['r0','missing']}));assert.equal(rows[0].revision,0);
});
test('情绪批量保存失败保留原设置并进入可恢复暂停',t=>{
 const {e,rows}=fixture(t);e.store.save=()=>{throw Error('磁盘故障');};assert.throws(()=>e.applyEmotion({sessionId:'s',rowIds:['r0','r1'],preserveEmotion:true,options:{provider:'runninghub'}}),/保存失败/);assert.ok(rows.every(r=>r.revision===0&&r.overrides.preserveEmotion===undefined));assert.ok(e.storageError);
});
