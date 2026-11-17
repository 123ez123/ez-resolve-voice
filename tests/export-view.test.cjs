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
