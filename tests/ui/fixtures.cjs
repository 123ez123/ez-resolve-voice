const {expect}=require('@playwright/test');const fs=require('node:fs'),path=require('node:path');
const audio=fs.readFileSync(path.join(__dirname,'../fixtures/tone.mp3'));
async function setup(page,{whole=false}={}){
 await page.route('**/test-audio/**',r=>r.fulfill({contentType:'audio/mpeg',body:audio}));
 await page.addInitScript(({whole})=>{
 const binding={id:'c',name:'角色测试.wav',projectId:'p',timelineId:'t',timelineName:'测试',start:90000,end:90075,fps:{n:25,d:1},trackIndex:1,trackType:'audio'};
 const row={id:'r',clipId:'c',binding,offset:0,frames:75,text:'原台词',originalText:'原台词',revision:0,selected:true,overrides:{}};
 const other={...row,id:'r2',text:'第二句',originalText:'第二句',offset:25,selected:true,overrides:{}};
 const state={sessions:[{id:'s',name:'测试',context:{project:'工程',projectId:'p',timeline:'测试'},filter:{timelineIds:['t']},clips:[{id:'c',binding,status:'ready',selected:true}],rows:[row,other]}],roles:[],jobs:[{id:'j2',sessionId:'s',rowId:'r',status:'complete',revision:0,duration:2,frames:50,params:{text:'第二版本台词',provider:'volc'},file:'/output/new.wav'},{id:'j1',sessionId:'s',rowId:'r',status:'complete',revision:0,duration:3,frames:75,params:{text:'第一版本台词',provider:'volc'},file:'/output/old.wav'}],credentials:{volc:true,runninghub:true},settings:{},outputDirectory:'/用户/配音输出',catalog:{}};
 if(whole)state.sessions[0].rows=[{...row,kind:'performance',eventType:'whole',text:'',originalText:''}];
 window.calls=[];window.testState=state;let listener=()=>{};
 window.ez={filePath:f=>'/test/'+f.name,onState:f=>listener=f,request:async(method,p={})=>{calls.push({method,p});
 if(method==='state')return state;
 if(method==='preparePerformance'){const s=state.sessions[0];for(const r of s.rows)r.selected=false;for(const cid of p.clipIds){let r=s.rows.find(x=>x.kind==='performance'&&x.clipId===cid);if(!r){const c=s.clips.find(x=>x.id===cid);r={...row,id:'performance-'+cid,clipId:cid,kind:'performance',eventType:p.eventType,binding:c.binding,text:'',originalText:'',overrides:{}};s.rows.push(r);}r.selected=true;}listener(state);return {started:true};}
 if(method==='prepareRecording'){if(window.denyRecording)throw Error('麦克风权限未开启');return {ready:true};}
 if(method==='endRecording'||method==='openProviderKey')return {};
 if(method==='savePerformance'){window.recordedBytes=Array.from(new Uint8Array(p.bytes));if(window.failRecordingSave)throw Error('磁盘写入失败，可重试保存');const r=state.sessions[0].rows.find(r=>r.id===p.rowId);if(r.revision!==p.revision)throw Error('录音期间台词已改变');r.performance={id:'recorded',duration:1.5,text:r.text,file:'/recording.wav',enabled:true};r.revision++;listener(state);return r.performance;}
 if(method==='setPerformance'){const r=state.sessions[0].rows.find(r=>r.id===p.rowId);r.performance.enabled=p.enabled;r.revision++;listener(state);return r;}

 if(method==='context')return {project:'工程',projectId:'p',timeline:'测试',timelineId:'t',timecode:'01:00:00:00',tracks:[{index:1,name:'角色A',count:1}]};
 if(method==='updateRow'){const r=state.sessions[0].rows.find(r=>r.id===p.rowId);if(p.text!==undefined&&r.text!==p.text){r.text=p.text;r.revision++;}if(p.eventType!==undefined)r.eventType=p.eventType;if(p.overrides!==undefined){r.overrides=p.overrides;r.revision++;}if(p.selected!==undefined)r.selected=p.selected;listener(state);return r;}
 if(method==='selectRows'){for(const r of state.sessions[0].rows)if(p.rowIds.includes(r.id))r.selected=p.selected;listener(state);return {count:p.rowIds.length};}
 if(method==='applyVoice'){for(const r of state.sessions[0].rows)if(p.rowIds.includes(r.id)){r.overrides={...p.options};r.revision++;}listener(state);return {};}
 if(method==='listReferences')return [{choiceId:'choice',name:'时间线角色样音.wav',trackName:'A1 · 角色',mode:p.mode}];
 if(method==='captureReference'||method==='importReference'){const r={id:'role',name:'时间线角色样音',options:{provider:'runninghub',model:'indextts2',voiceMode:'reference',speed:1},reference:{name:'样音.wav',duration:5}};state.roles=[r];listener(state);return r;}
 if(method==='audio')return '/test-audio/'+(p.jobId||p.rowId||p.roleId)+'.mp3';
 if(method==='selectTake'){state.sessions[0].rows.find(r=>r.id===p.rowId).preferredJobId=p.jobId;listener(state);return {};}
 if(method==='configure'){Object.assign(state.settings,p);listener(state);return state;}
 if(method==='generate'&&window.fakeCompleteGeneration){const r=state.sessions[0].rows.find(r=>r.id===p.rowIds[0]);state.jobs.unshift({id:'latest',sessionId:'s',rowId:r.id,status:'complete',revision:r.revision,duration:2,frames:50,params:{provider:'volc',text:r.text}});r.preferredJobId='latest';listener(state);return [];}
 if(method==='generate'||method==='revealOutput'||method==='revealPerformance'||method==='openOutputFolder'||method==='resumeJob')return [];
 if(method==='fill')return p.jobIds.map(id=>({id,ok:true}));
 throw Error('未模拟 '+method);
 }};
 },{whole});await page.goto('/');await expect(page.locator('.sentence')).toHaveCount(whole?1:2);
}

module.exports={setup};
