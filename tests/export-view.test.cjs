const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {ResolveBridge}=require('../lib/resolve.cjs');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ez-export-view-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 let time='01:02:44:03',failHead=false;const calls=[];
 const original={GetUniqueId:async()=> 'original',GetCurrentTimecode:async()=>time,SetCurrentTimecode:async value=>{calls.push('head:'+value);if(failHead)return false;time=value;return true;}};
 const work={GetUniqueId:async()=> 'work'},other={GetUniqueId:async()=> 'other'};let current=work,list=[original,work,other];
 const project={GetUniqueId:async()=> 'project',GetCurrentTimeline:async()=>current,SetCurrentTimeline:async value=>{current=value;calls.push('timeline');return true;},GetTimelineCount:async()=>list.length,GetTimelineByIndex:async n=>list[n-1],IsRenderingInProgress:async()=>false,GetMediaPool:async()=>({DeleteTimelines:async rows=>{list=list.filter(t=>!rows.includes(t));calls.push('delete');return true;}}),LoadRenderPreset:async()=>{calls.push('preset');return true;},GetRenderPresetList:async()=>[]};
 const resolve={GetProjectManager:async()=>({GetCurrentProject:async()=>project}),OpenPage:async p=>{calls.push('page:'+p);time='01:02:44:03';return true;}};
 const bridge=new ResolveBridge(resolve,dir);bridge.exportCleanup={projectId:'project',originalId:'original',workId:'work',backup:'backup',originalPage:'fairlight',originalTimecode:'01:01:59:22'};
 fs.writeFileSync(bridge.cleanupFile,JSON.stringify(bridge.exportCleanup));return {bridge,original,other,calls,project,setCurrent:x=>current=x,failHead:x=>failHead=x};
}
test('取音清理先恢复原页面再恢复播放头，最后才清除恢复记录',async t=>{
 const f=fixture(t);await f.bridge.cleanupExport();assert.equal(await f.original.GetCurrentTimecode(),'01:01:59:22');assert.ok(f.calls.indexOf('page:fairlight')<f.calls.indexOf('head:01:01:59:22'));assert.equal(fs.existsSync(f.bridge.cleanupFile),false);
});
test('用户中途切到其他时间线不抢回页面或播放头',async t=>{
 const f=fixture(t);f.setCurrent(f.other);await f.bridge.cleanupExport();assert.equal(await f.project.GetCurrentTimeline(),f.other);assert.ok(!f.calls.some(c=>/page:|head:|timeline/.test(c)));assert.ok(f.calls.includes('delete'));
});
test('恢复播放头失败保留清理记录，重启桥接后可继续恢复',async t=>{
 const f=fixture(t);f.failHead(true);await assert.rejects(f.bridge.cleanupExport(),/播放头/);assert.ok(fs.existsSync(f.bridge.cleanupFile));f.failHead(false);const restarted=new ResolveBridge(f.bridge.resolve,f.bridge.stateDir);await restarted.cleanupExport();assert.equal(await f.original.GetCurrentTimecode(),'01:01:59:22');assert.equal(fs.existsSync(f.bridge.cleanupFile),false);assert.equal(f.calls.filter(c=>c==='delete').length,1);
});
test('跨时间线批处理回到起始播放头，主动切线则保留用户选择',async t=>{
 const f=fixture(t);f.setCurrent(f.original);f.bridge.context=async()=>({project:f.project,timeline:await f.project.GetCurrentTimeline()});
 await f.bridge.inTimeline({projectId:'project',timelineId:'work'},async()=>f.original.SetCurrentTimecode('02:00:00:00'));assert.equal(await f.project.GetCurrentTimeline(),f.original);assert.equal(await f.original.GetCurrentTimecode(),'01:02:44:03');
 await f.bridge.inTimeline({projectId:'project',timelineId:'work'},async()=>f.setCurrent(f.other));assert.equal(await f.project.GetCurrentTimeline(),f.other);
});
test('播放头延迟更新时等待确认，不把已成功的设置误报失败',async t=>{
 const f=fixture(t);let time='old';f.original.GetCurrentTimecode=async()=>time;f.original.SetCurrentTimecode=async v=>{setTimeout(()=>time=v,80);return true;};await f.bridge.cleanupExport();assert.equal(time,'01:01:59:22');
});
test('跨进程复用已导出文件，批次隔离，篡改文件和移动裁剪不误用',async t=>{
 const f=fixture(t),binding={id:'clip',projectId:'p',timelineId:'t',trackType:'audio',start:10,end:100};const dir=path.join(f.bridge.stateDir,'exports','one');fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'source.wav');fs.writeFileSync(file,'audio');
 const result={path:file,binding};f.bridge.cacheExport(binding,result,'clipId');const b=new ResolveBridge({},f.bridge.stateDir);
 assert.deepEqual(b.cachedExport(binding,'clipId'),result);assert.equal(b.cachedExport(binding,'differentBatch'),null);assert.equal(b.cachedExport({...binding,start:20},'clipId'),null);fs.writeFileSync(file,'corrupt');assert.equal(b.cachedExport(binding,'clipId'),null);
});
test('导出缓存命中先清理并校验原片段，无新渲染',async t=>{
 const f=fixture(t),b=f.bridge,binding={id:'clip',trackType:'audio'};let targets=0;
 b.target=async()=>{targets++;return {project:{}}};b.cachedExport=()=>({path:'/saved.wav',binding});const out=await b.export(binding);assert.equal(out.reused,true);assert.equal(targets,1);assert.equal(fs.existsSync(b.cleanupFile),false);
});
test('同一片段整体移动可追踪，裁剪替换删除必须阻止',async t=>{
 const f=fixture(t),b=f.bridge,original={id:'clip',projectId:'p',timelineId:'t',mediaId:'m',sourceStart:0,sourceEnd:90,start:100,end:200,trackType:'audio',trackIndex:1,fps:{n:25,d:1}};let now={...original,start:500,end:600,trackIndex:2},removed=false;
 b.context=async()=>({project:{GetUniqueId:async()=> 'p'},timeline:{GetUniqueId:async()=> 't',GetTrackCount:async()=>2,GetItemListInTrack:async(_,i)=>i===2&&!removed?[{GetUniqueId:async()=> 'clip'}]:[]}});b.snapshot=async()=>now;
 assert.equal((await b.relocatedBinding(original)).start,500);now={...now,sourceStart:1};await assert.rejects(b.relocatedBinding(original),/裁剪/);now={...original,mediaId:'new'};await assert.rejects(b.relocatedBinding(original),/裁剪/);removed=true;await assert.rejects(b.relocatedBinding(original),/删除/);
});
test('真实导出流程在清理失败后保留缓存，重试不再创建渲染任务',async t=>{
 const cp=require('node:child_process'),old=cp.execFile;cp.execFile=(_exe,args,_options,cb)=>{fs.copyFileSync(args[args.indexOf('-i')+1],args.at(-1));cb(null,'','');};t.after(()=>cp.execFile=old);
 const f=fixture(t),b=f.bridge,binding={id:'clip',projectId:'project',timelineId:'original',start:100,end:125,trackType:'audio'};let renders=0,settings,cleanupCalls=0;
 const p={SaveAsNewRenderPreset:async()=>true,IsRenderingInProgress:async()=>false,GetUniqueId:async()=> 'project',SetCurrentTimeline:async()=>true,SetCurrentRenderMode:async()=>true,SetRenderSettings:async s=>{settings=s;return true;},AddRenderJob:async()=>{renders++;fs.writeFileSync(path.join(settings.TargetDir,'source.wav'),'exported audio');return 'render';},StartRendering:async()=>true,GetRenderJobStatus:async()=>({JobStatus:'Complete',CompletionPercentage:100})};
 b.context=async()=>({project:p,timeline:f.original});b.target=async()=>({project:p,timeline:{...f.original,DuplicateTimeline:async()=>({GetUniqueId:async()=> 'copy'})}});b.resolve.GetCurrentPage=async()=> 'edit';b.audioSelection=async()=>({mode:'clip',items:[]});b.isolateAudio=async()=>{};
 b.exportCleanup=undefined;fs.unlinkSync(b.cleanupFile);b.cleanupExport=async()=>{cleanupCalls++;if(cleanupCalls===2)throw Error('播放头收尾失败');};
 await assert.rejects(b.export(binding,{cacheId:'sameClip'}),/收尾失败/);assert.equal(renders,1);const out=await b.export(binding,{cacheId:'sameClip'});assert.equal(out.reused,true);assert.equal(renders,1);assert.equal(fs.readFileSync(out.path,'utf8'),'exported audio');
});
