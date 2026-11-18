const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Engine}=require('../lib/engine.cjs');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-library-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const args={dir,vault:{status:()=>({}),redact:String},media:{},providers:{key:()=> 'test'}};const e=new Engine(args);
 const file=path.join(dir,'keep.wav');fs.writeFileSync(file,'protected-audio');
 const binding={id:'source',projectId:'project',timelineId:'timeline',trackType:'audio',trackIndex:1,start:90000,end:90100,fps:{n:25,d:1}};
 e.store.data.roles=[{id:'v',name:'角色甲',reference:{file,duration:2},options:{provider:'runninghub'}}];
 e.store.data.sessions=['s','s2'].map(id=>({id,name:id,context:{timeline:'测试'},clips:[{id:id+'c',binding,voice:{referenceRoleId:'v'}}],rows:[{id:id+'r',binding,clipId:id+'c',text:'台词',originalText:'台词',sourceFile:file,revision:0,offset:0,frames:50,overrides:{referenceRoleId:'v'}}]}));
 e.store.data.jobs=[{id:'j',sessionId:'s',rowId:'sr',status:'complete',file,binding,fill:{nodeId:'on-timeline',trackIndex:3},params:{referenceRoleId:'v'},revision:0}];e.store.save();
 return {e,args,file};
}
test('批次批量删除持久保存，恢复完整内容；文件、任务和回填绑定不变',t=>{
 const {e,args,file}=fixture(t),before=structuredClone(e.store.data);const result=e.manageLibrary({kind:'sessions',action:'trash',ids:['s','s2','s']});assert.equal(result.count,2);
 assert.throws(()=>e.session('s'),/回收站/);assert.equal(e.audioFiles.get(e.audio({jobId:'j'})),file);
 const reopened=new Engine(args);assert.ok(reopened.store.data.sessions.every(s=>s.deletedAt));assert.equal(reopened.manageLibrary({kind:'sessions',action:'restore',ids:['s','s2']}).count,2);
 assert.deepEqual(reopened.store.data,before);assert.equal(fs.readFileSync(file,'utf8'),'protected-audio');
});
test('删除被引用的音色保留绑定、样音和已有输出，现有句子仍能准备配音',t=>{
 const {e,file}=fixture(t),rows=structuredClone(e.store.data.sessions),jobs=structuredClone(e.store.data.jobs);e.manageLibrary({kind:'roles',action:'trash',ids:['v']});assert.deepEqual(e.store.data.sessions,rows);assert.deepEqual(e.store.data.jobs,jobs);assert.equal(e.audioFiles.get(e.audio({roleId:'v'})),file);
 e.running=true;const [j]=e.generate({sessionId:'s2',rowIds:['s2r'],options:{provider:'runninghub',model:'indextts2',voiceMode:'reference',speed:1}});assert.equal(j.params.referenceFile,file);assert.equal(j.params.referenceRoleId,'v');
});
test('重命名只更新显示名称，不改路径、ID、已生成版本和回填记录',t=>{
 const {e,file}=fixture(t),before=structuredClone(e.store.data);e.manageLibrary({kind:'sessions',action:'rename',ids:['s'],name:' 新批次 '});e.manageLibrary({kind:'roles',action:'rename',ids:['v'],name:'新角色'});assert.equal(e.store.data.sessions[0].name,'新批次');assert.equal(e.store.data.roles[0].name,'新角色');assert.deepEqual(e.store.data.jobs,before.jobs);assert.equal(e.store.data.roles[0].reference.file,file);
 e.manageLibrary({kind:'sessions',action:'rename',ids:['s'],name:'s'});e.manageLibrary({kind:'roles',action:'rename',ids:['v'],name:'角色甲'});assert.deepEqual(e.store.data,before);
});
test('整批预检拒绝运行中、静音待恢复和缺失项，不发生部分删除',t=>{
 const {e}=fixture(t);e.store.data.jobs[0].status='running';assert.throws(()=>e.manageLibrary({kind:'sessions',action:'trash',ids:['s2','s']}),/正在处理/);assert.ok(e.store.data.sessions.every(s=>!s.deletedAt));
 e.store.data.jobs[0].status='complete';e.store.data.sessions[1].clips[0].muteSnapshot={enabled:true};assert.throws(()=>e.manageLibrary({kind:'sessions',action:'trash',ids:['s','s2']}),/静音/);assert.ok(e.store.data.sessions.every(s=>!s.deletedAt));
 assert.throws(()=>e.manageLibrary({kind:'roles',action:'trash',ids:['v','missing']}),/改变/);assert.ok(!e.store.data.roles[0].deletedAt);
});
test('取音、回填、录音保存和音色复刻期间保护相关条目',t=>{
 const {e}=fixture(t);e.operation={kind:'analyze',sessionId:'s'};assert.throws(()=>e.manageLibrary({kind:'sessions',action:'trash',ids:['s']}),/正在处理/);assert.equal(e.manageLibrary({kind:'sessions',action:'trash',ids:['s2']}).count,1);
 e.operation={kind:'fill'};assert.throws(()=>e.manageLibrary({kind:'sessions',action:'trash',ids:['s']}),/正在处理/);e.operation=null;e.recordingWrites.add('record');assert.throws(()=>e.manageLibrary({kind:'roles',action:'trash',ids:['v']}),/保存录音/);e.recordingWrites.clear();e.store.data.roles[0].cloning=true;assert.throws(()=>e.manageLibrary({kind:'roles',action:'trash',ids:['v']}),/正在创建/);
});
test('写盘失败回滚内存；重试保存不会意外删除，原磁盘数据不变',t=>{
 const {e}=fixture(t),before=structuredClone(e.store.data),disk=fs.readFileSync(e.store.file,'utf8'),save=e.store.save.bind(e.store);e.store.save=()=>{throw Error('disk full');};assert.throws(()=>e.manageLibrary({kind:'sessions',action:'trash',ids:['s','s2']}),/保存失败/);assert.deepEqual(e.store.data,before);assert.equal(fs.readFileSync(e.store.file,'utf8'),disk);e.store.save=save;e.retryStorage();assert.deepEqual(JSON.parse(fs.readFileSync(e.store.file)),before);
});
test('无效参数和名称全部拒绝，重复删除恢复幂等，无永久删除入口',t=>{
 const {e}=fixture(t);for(const name of ['', ' ', 'a'.repeat(61),'a\nb'])assert.throws(()=>e.manageLibrary({kind:'roles',action:'rename',ids:['v'],name}),/名称/);
 for(const p of [{kind:'jobs',action:'trash',ids:['j']},{kind:'roles',action:'purge',ids:['v']},{kind:'roles',action:'trash',ids:[]},{kind:'roles',action:'trash',ids:['v',null]}])assert.throws(()=>e.manageLibrary(p));
 assert.equal(e.manageLibrary({kind:'roles',action:'trash',ids:['v']}).count,1);assert.equal(e.manageLibrary({kind:'roles',action:'trash',ids:['v']}).count,0);assert.throws(()=>e.manageLibrary({kind:'roles',action:'rename',ids:['v'],name:'改名'}),/恢复/);assert.equal(e.manageLibrary({kind:'roles',action:'restore',ids:['v']}).count,1);assert.equal(e.manageLibrary({kind:'roles',action:'restore',ids:['v']}).count,0);
});
test('再次拾取已删除样音建立新条目，不偷偷恢复回收站中的旧角色',async t=>{
 const {e,file}=fixture(t);e.store.data.roles[0].reference.captureKey='same';e.manageLibrary({kind:'roles',action:'trash',ids:['v']});
 e.referenceChoices.set('choice',{context:{},choice:{}});e.references={capture:async()=>({key:'same',name:'重新拾取',path:file,duration:2})};const role=await e.captureReference({choiceId:'choice'});assert.notEqual(role.id,'v');assert.ok(!role.deletedAt);assert.ok(e.store.data.roles[0].deletedAt);assert.equal(role.reference.file,file);
});
