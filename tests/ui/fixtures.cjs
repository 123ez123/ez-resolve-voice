const {expect}=require('@playwright/test');const fs=require('node:fs'),path=require('node:path');
const audio=fs.readFileSync(path.join(__dirname,'../fixtures/tone.mp3'));
async function setup(page,{whole=false,openSession=true}={}){
 await page.route('**/test-audio/**',r=>r.fulfill({contentType:'audio/mpeg',body:audio}));
 await page.addInitScript(({whole})=>{
 const binding={id:'c',name:'角色测试.wav',projectId:'p',timelineId:'t',timelineName:'测试',start:90000,end:90075,fps:{n:25,d:1},trackIndex:1,trackType:'audio'};
 const row={id:'r',clipId:'c',binding,offset:0,frames:75,text:'原台词',originalText:'原台词',revision:0,selected:true,overrides:{}};
 const other={...row,id:'r2',text:'第二句',originalText:'第二句',offset:25,selected:true,overrides:{}};
 const state={sessions:[{id:'s',name:'测试',context:{project:'工程',projectId:'p',timeline:'测试'},filter:{timelineIds:['t']},clips:[{id:'c',binding,status:'ready',selected:true}],rows:[row,other]}],roles:[],jobs:[{id:'j2',sessionId:'s',rowId:'r',status:'complete',revision:0,duration:2,frames:50,params:{text:'第二版本台词',provider:'volc'},file:'/output/new.wav'},{id:'j1',sessionId:'s',rowId:'r',status:'complete',revision:0,duration:3,frames:75,params:{text:'第一版本台词',provider:'volc'},file:'/output/old.wav'}],credentials:{volc:true,runninghub:true},settings:{},outputDirectory:'/用户/配音输出',catalog:{}};
 if(whole)state.sessions[0].rows=[{...row,kind:'performance',eventType:'whole',text:'',originalText:''}];
 window.calls=[];window.testState=state;let listener=()=>{};window.emitState=()=>listener(state);
 window.ez={filePath:f=>'/test/'+f.name,onState:f=>listener=f,request:async(method,p={})=>{calls.push({method,p});const target=state.sessions.find(s=>s.id===p.sessionId)||state.sessions[0];
 if(method==='state')return state;
 if(method==='manageLibrary'){
  if(window.deferManagement)await new Promise(resolve=>window.finishManagement=resolve);
  if(window.failManagement)throw Error('保存失败，请重试');
  const items=p.ids.map(id=>state[p.kind].find(x=>x.id===id));
  if(p.action==='rename'&&!p.name.trim())throw Error('名称不能为空');
  for(const x of items){if(p.action==='rename')x.name=p.name.trim();else if(p.action==='trash')x.deletedAt=new Date().toISOString();else delete x.deletedAt;}
  listener(state);return {count:items.length};
 }

 if(method==='setWorkspaceExpanded')return {expanded:p.expanded};
 if(method==='scan'){
  if(window.deferScan)await new Promise(resolve=>window.finishScan=resolve);
  if(window.failScan)throw Error('该颜色没有可读取的片段');
  const clip={id:'clip-'+(state.sessions.length+1),binding:{...binding,id:'source-'+(state.sessions.length+1),name:(p.color||'播放头')+'角色.wav'},status:'pending',selected:true};
  if(p.appendSessionId){const existing=state.sessions.find(s=>s.id===p.appendSessionId);existing.clips.push(clip);listener(state);return existing;}
  const s={id:'s'+(state.sessions.length+1),name:'新颜色批次',createdAt:new Date().toISOString(),context:{project:'工程',projectId:'p',timeline:'测试'},filter:{color:p.color,timelineIds:p.timelineIds},clips:[clip],rows:[]};
  state.sessions.unshift(s);listener(state);return s;
 }
 if(method==='cancel'){state.jobs=state.jobs.map(j=>['running','queued'].includes(j.status)?{...j,status:'cancelled'}:j);listener(state);return {};}

 if(method==='preparePerformance'){const s=target;for(const r of s.rows)r.selected=false;for(const cid of p.clipIds){let r=s.rows.find(x=>x.kind==='performance'&&x.clipId===cid);if(!r){const c=s.clips.find(x=>x.id===cid);r={...row,id:'performance-'+cid,clipId:cid,kind:'performance',eventType:p.eventType,binding:c.binding,text:'',originalText:'',overrides:{}};s.rows.push(r);}r.selected=true;}listener(state);return {started:true};}
 if(method==='scriptVoiceHistory')return [];
 if(method==='prepareRecording'){if(window.denyRecording)throw Error('麦克风权限未开启');return {ready:true};}
 if(method==='endRecording'||method==='openProviderKey')return {};
 if(method==='savePerformance'){window.recordedBytes=Array.from(new Uint8Array(p.bytes));if(window.failRecordingSave)throw Error('磁盘写入失败，可重试保存');const r=target.rows.find(r=>r.id===p.rowId);if(r.revision!==p.revision)throw Error('录音期间台词已改变');r.performance={id:'recorded',duration:1.5,text:r.text,file:'/recording.wav',enabled:true};r.revision++;listener(state);return r.performance;}
 if(method==='setPerformance'){const r=target.rows.find(r=>r.id===p.rowId);r.performance.enabled=p.enabled;r.revision++;listener(state);return r;}

 if(method==='context')return {project:'工程',projectId:'p',timeline:'测试',timelineId:'t',timecode:'01:00:00:00',tracks:[{index:1,name:'角色A',count:1}]};
 if(method==='updateRow'){const r=target.rows.find(r=>r.id===p.rowId);if(p.text!==undefined&&r.text!==p.text){r.text=p.text;r.revision++;}if(p.eventType!==undefined)r.eventType=p.eventType;if(p.overrides!==undefined){r.overrides=p.overrides;r.revision++;}if(p.selected!==undefined)r.selected=p.selected;listener(state);return r;}
 if(method==='selectRows'){if(p.replace)for(const r of target.rows)r.selected=false;for(const r of target.rows)if(p.rowIds.includes(r.id))r.selected=p.selected;listener(state);return {count:p.rowIds.length};}
 if(method==='applyEmotion'){for(const r of target.rows)if(p.rowIds.includes(r.id)){if((r.overrides.preserveEmotion??p.options.preserveEmotion)!==p.preserveEmotion)r.revision++;r.overrides.preserveEmotion=p.preserveEmotion;}listener(state);return {count:p.rowIds.length};}
 if(method==='applyVoice'){for(const r of target.rows)if(p.rowIds.includes(r.id)){r.overrides={...p.options};r.revision++;}listener(state);return {};}
 if(method==='setClipVoice'){const clip=target.clips.find(c=>c.id===p.clipId);clip.voice={voiceMode:p.voiceMode,referenceRoleId:p.referenceRoleId};const rows=target.rows.filter(r=>r.clipId===p.clipId);for(const r of rows){r.overrides={...r.overrides,provider:'runninghub',voiceMode:p.voiceMode,referenceRoleId:p.referenceRoleId,model:r.kind==='performance'?'convert':'indextts2',voiceId:'',speed:1};r.revision++;}listener(state);return {count:rows.length};}
 if(method==='listReferences')return [{choiceId:'choice',name:'时间线角色样音.wav',trackName:'A1 · 角色',mode:p.mode}];
 if(method==='captureReference'||method==='importReference'){if(method==='importReference'&&window.deferReferenceImport)await new Promise(resolve=>window.finishReferenceImport=resolve);if(method==='importReference'&&window.cancelReferenceImport)return null;const r={id:'role',name:method==='importReference'?'本地角色样音':'时间线角色样音',options:{provider:'runninghub',model:'indextts2',voiceMode:'reference',speed:1},reference:{name:'样音.wav',duration:5}};state.roles=[r];listener(state);return r;}
 if(method==='audio')return '/test-audio/'+(p.jobId||p.rowId||p.roleId)+'.mp3';
 if(method==='selectTake'){target.rows.find(r=>r.id===p.rowId).preferredJobId=p.jobId;listener(state);return {};}
 if(method==='configure'){Object.assign(state.settings,p);listener(state);return state;}
 if(method==='generate'&&window.fakeCompleteGeneration){const r=target.rows.find(r=>r.id===p.rowIds[0]);state.jobs.unshift({id:'latest',sessionId:'s',rowId:r.id,status:'complete',revision:r.revision,duration:2,frames:50,params:{provider:'volc',text:r.text}});r.preferredJobId='latest';listener(state);return [];}
 if(method==='generate'||method==='revealOutput'||method==='revealPerformance'||method==='openOutputFolder'||method==='resumeJob')return [];
 if(method==='fill')return p.jobIds.map(id=>({id,ok:true}));
 throw Error('未模拟 '+method);
 }};
 },{whole});await page.goto('/');await expect(page.locator('.editor')).toBeHidden();
 if(openSession){await page.locator('.history summary').click();await page.locator('[data-session="s"]').click();await page.locator('.history summary').click();await expect(page.locator('.sentence')).toHaveCount(whole?1:2);}

}

module.exports={setup};
