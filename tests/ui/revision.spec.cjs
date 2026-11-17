const {test,expect}=require('@playwright/test');const fs=require('node:fs'),path=require('node:path');
const audio=fs.readFileSync(path.join(__dirname,'../fixtures/tone.mp3'));
async function setup(page){
 await page.route('**/test-audio/**',r=>r.fulfill({contentType:'audio/mpeg',body:audio}));
 await page.addInitScript(()=>{
 const binding={id:'c',name:'角色测试.wav',projectId:'p',timelineId:'t',timelineName:'测试',start:90000,end:90075,fps:{n:25,d:1},trackIndex:1,trackType:'audio'};
 const row={id:'r',clipId:'c',binding,offset:0,frames:75,text:'原台词',originalText:'原台词',revision:0,selected:true,overrides:{}};
 const other={...row,id:'r2',text:'第二句',originalText:'第二句',offset:25,selected:true,overrides:{}};
 const state={sessions:[{id:'s',name:'测试',context:{project:'工程',projectId:'p',timeline:'测试'},filter:{timelineIds:['t']},clips:[{id:'c',binding,status:'ready',selected:true}],rows:[row,other]}],roles:[],jobs:[{id:'j2',sessionId:'s',rowId:'r',status:'complete',revision:0,duration:2,frames:50,params:{text:'第二版本台词',provider:'volc'},file:'/output/new.wav'},{id:'j1',sessionId:'s',rowId:'r',status:'complete',revision:0,duration:3,frames:75,params:{text:'第一版本台词',provider:'volc'},file:'/output/old.wav'}],credentials:{volc:true,runninghub:true},settings:{},outputDirectory:'/用户/配音输出',catalog:{}};
 window.calls=[];window.testState=state;let listener=()=>{};
 window.ez={filePath:f=>'/test/'+f.name,onState:f=>listener=f,request:async(method,p={})=>{calls.push({method,p});
 if(method==='state')return state;
 if(method==='context')return {project:'工程',projectId:'p',timeline:'测试',timelineId:'t',timecode:'01:00:00:00',tracks:[{index:1,name:'角色A',count:1}]};
 if(method==='updateRow'){const r=state.sessions[0].rows.find(r=>r.id===p.rowId);if(p.text!==undefined&&r.text!==p.text){r.text=p.text;r.revision++;}if(p.overrides!==undefined){r.overrides=p.overrides;r.revision++;}if(p.selected!==undefined)r.selected=p.selected;listener(state);return r;}
 if(method==='selectRows'){for(const r of state.sessions[0].rows)if(p.rowIds.includes(r.id))r.selected=p.selected;listener(state);return {count:p.rowIds.length};}
 if(method==='applyVoice'){for(const r of state.sessions[0].rows)if(p.rowIds.includes(r.id)){r.overrides={...p.options};r.revision++;}listener(state);return {};}
 if(method==='listReferences')return [{choiceId:'choice',name:'时间线角色样音.wav',trackName:'A1 · 角色',mode:p.mode}];
 if(method==='captureReference'||method==='importReference'){const r={id:'role',name:'时间线角色样音',options:{provider:'runninghub',model:'indextts2',voiceMode:'reference',speed:1},reference:{name:'样音.wav',duration:5}};state.roles=[r];listener(state);return r;}
 if(method==='audio')return '/test-audio/'+(p.jobId||p.rowId||p.roleId)+'.mp3';
 if(method==='selectTake'){state.sessions[0].rows.find(r=>r.id===p.rowId).preferredJobId=p.jobId;listener(state);return {};}
 if(method==='configure'){Object.assign(state.settings,p);listener(state);return state;}
 if(method==='generate'&&window.fakeCompleteGeneration){const r=state.sessions[0].rows.find(r=>r.id===p.rowIds[0]);state.jobs.unshift({id:'latest',sessionId:'s',rowId:r.id,status:'complete',revision:r.revision,duration:2,frames:50,params:{provider:'volc',text:r.text}});r.preferredJobId='latest';listener(state);return [];}
 if(method==='generate'||method==='revealOutput'||method==='openOutputFolder'||method==='resumeJob')return [];
 if(method==='fill')return p.jobIds.map(id=>({id,ok:true}));
 throw Error('未模拟 '+method);
 }};
 });await page.goto('/');await expect(page.locator('.sentence')).toHaveCount(2);
}
test('不改音色只改词：选择原音色、参考情绪、点击本句生成前保存最后输入',async({page})=>{
 await setup(page);await page.locator('#voice-mode').selectOption('original');await expect(page.locator('#provider')).toHaveValue('runninghub');await expect(page.locator('#model')).toBeVisible();await page.locator('#emotion').click();
 await page.locator('[data-text="r"]').fill('只修改这句台词');await page.locator('[data-generate="r"]').click();
 const calls=await page.evaluate(()=>window.calls),generate=calls.find(c=>c.method==='generate'),edit=calls.find(c=>c.method==='updateRow'&&c.p.text==='只修改这句台词');
 expect(edit).toBeTruthy();expect(calls.indexOf(edit)).toBeLessThan(calls.indexOf(generate));expect(generate.p.rowIds).toEqual(['r']);expect(generate.p.options).toMatchObject({provider:'runninghub',voiceMode:'original',preserveEmotion:true});
 await expect(page.locator('.original-line').first()).toContainText('原台词');await expect(page.locator('[data-text="r"]')).toHaveValue('只修改这句台词');
});
test('从时间线拾取音色只应用当前句，原声按钮恢复当前句，其他句子不变',async({page})=>{
 await setup(page);await page.locator('[data-reference="r"]').click();await expect(page.locator('.reference-choice')).toContainText('时间线角色样音.wav');await page.locator('[data-choice="choice"]:not([data-preview])').click();
 const rows=await page.evaluate(()=>testState.sessions[0].rows);expect(rows[0].overrides).toMatchObject({provider:'runninghub',voiceMode:'reference',referenceRoleId:'role'});expect(rows[1].overrides).toEqual({});
 await expect(page.locator('[data-reference="r"]')).toContainText('时间线角色样音');await page.locator('[data-reference="r"]').click();await page.locator('#picker-original').click();expect(await page.evaluate(()=>testState.sessions[0].rows[0].overrides.voiceMode)).toBe('original');
});
test('全轨使用同一参考声线与情绪，通过一次批量设置请求保存',async({page})=>{
 await setup(page);await page.locator('#voice-mode').selectOption('reference');await page.locator('[data-choice="choice"]:not([data-preview])').click();await page.locator('#emotion').click();await page.locator('#apply-voice').click();
 const call=await page.evaluate(()=>calls.find(c=>c.method==='applyVoice'));expect(call.p.rowIds).toEqual(['r','r2']);expect(call.p.options).toMatchObject({provider:'runninghub',voiceMode:'reference',referenceRoleId:'role',preserveEmotion:true});await expect(page.locator('[data-reference="r2"]')).toContainText('时间线角色样音');
});
test('版本对比展示该版本的台词，选用旧版本后回填同一版本，文件入口对应所选版本',async({page})=>{
 await setup(page);await page.locator('[data-compare="r"]').click();await expect(page.locator('#compare-text')).toHaveText('第二版本台词');await page.locator('#compare-version').selectOption('j1');await expect(page.locator('#compare-text')).toHaveText('第一版本台词');
 await expect(page.locator('#compare-source')).toHaveAttribute('src','/test-audio/r.mp3');await expect(page.locator('#compare-new')).toHaveAttribute('src','/test-audio/j1.mp3');
 await page.locator('#compare-file').click();expect(await page.evaluate(()=>calls.find(c=>c.method==='revealOutput').p.jobId)).toBe('j1');
 await page.locator('#simple-submit').click();await expect(page.locator('[data-take="r"]')).toHaveValue('j1');await page.locator('#fill').click();expect(await page.evaluate(()=>calls.find(c=>c.method==='fill').p.jobIds)).toEqual(['j1']);
});
test('旧版本可试听但不能选用回填；输出设置展示目录，RunningHub 设置保存站点',async({page})=>{
 await setup(page);await page.locator('[data-text="r"]').fill('改过台词');await page.locator('#session-title').click();await page.locator('[data-compare="r"]').click();await expect(page.locator('#simple-submit')).toBeDisabled();await expect(page.locator('#compare-meta')).toContainText('旧台词');await page.locator('#simple-dialog .close-button').click();
 await page.locator('#settings-open').click();await page.locator('[data-setting="storage"]').click();await expect(page.locator('.path-display')).toHaveText('/用户/配音输出');await page.locator('[data-setting="runninghub"]').click();await page.locator('#runninghub-site').selectOption('international');await page.locator('#save-settings').click();expect(await page.evaluate(()=>calls.find(c=>c.method==='configure').p.runninghubSite)).toBe('international');
});
test('从多个来源选择样音可试听；关闭选择器停止后台刷新',async({page})=>{
 await setup(page);await page.locator('[data-reference="r"]').click();await page.locator('[data-picker-mode="pool"]').click();await expect.poll(()=>page.evaluate(()=>calls.filter(c=>c.method==='listReferences').at(-1).p.mode)).toBe('pool');await page.locator('[data-choice="choice"][data-preview]').click();await expect(page.locator('#picker-player')).toBeVisible();await expect(page.locator('#picker-audio')).toBeVisible();await page.locator('#simple-dialog .close-button').click();await expect(page.locator('#simple-dialog')).not.toBeVisible();expect(await page.evaluate(()=>calls.some(c=>c.method==='updateRow'))).toBe(false);
});

test('选过旧版本后重新生成会显示最新版本，不停留在旧声音',async({page})=>{
 await setup(page);await page.locator('[data-take="r"]').selectOption('j1');await page.evaluate(()=>window.fakeCompleteGeneration=true);await page.locator('[data-generate="r"]').click();await expect(page.locator('[data-take="r"]')).toHaveValue('latest');
});

test('试听按钮反馈播放状态，再次点击暂停；只保持一条声音播放',async({page})=>{
 await setup(page);await page.evaluate(()=>document.querySelector('#audio').loop=true);
 await page.locator('[data-listen="source"][data-rowid="r"]').click();await expect(page.locator('[data-listen="source"][data-rowid="r"]')).toHaveAttribute('aria-pressed','true');
 await page.locator('[data-listen="new"][data-rowid="r"]').click();await expect(page.locator('[data-listen="source"][data-rowid="r"]')).toHaveAttribute('aria-pressed','false');await expect(page.locator('[data-listen="new"][data-rowid="r"]')).toHaveAttribute('aria-pressed','true');
 await page.locator('[data-listen="new"][data-rowid="r"]').click();await expect(page.locator('[data-listen="new"][data-rowid="r"]')).toHaveAttribute('aria-pressed','false');expect(await page.locator('#audio').evaluate(a=>a.paused)).toBe(true);
});
test('键盘生成保存当前台词；中文输入法组合输入期间不触发生成',async({page})=>{
 await setup(page);await page.locator('[data-text="r"]').fill('快捷键改词');await page.locator('[data-text="r"]').press('Control+Enter');await expect.poll(()=>page.evaluate(()=>calls.filter(c=>c.method==='generate').length)).toBe(1);
 await page.locator('[data-text="r"]').dispatchEvent('keydown',{key:'Enter',ctrlKey:true,isComposing:true});expect(await page.evaluate(()=>calls.filter(c=>c.method==='generate').length)).toBe(1);
});
test('Shift 连选只发一次批量请求，拖入样音只导入一次并切换参考配音',async({page})=>{
 await setup(page);await page.locator('[data-select="r"]').uncheck();await page.locator('[data-select="r2"]').click({modifiers:['Shift']});const selection=await page.evaluate(()=>calls.find(c=>c.method==='selectRows'));expect(selection.p.rowIds).toEqual(['r','r2']);expect(selection.p.selected).toBe(false);
 const transfer=await page.evaluateHandle(()=>{const dt=new DataTransfer();dt.items.add(new File(['sample'],'sample.wav',{type:'audio/wav'}));return dt;});await page.locator('.voice-controls').dispatchEvent('drop',{dataTransfer:transfer});await expect(page.locator('#provider')).toHaveValue('runninghub');await expect(page.locator('#voice-mode')).toHaveValue('reference');expect(await page.evaluate(()=>calls.filter(c=>c.method==='importReference').length)).toBe(1);
});
