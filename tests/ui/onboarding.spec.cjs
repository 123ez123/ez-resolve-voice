const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
test('批量标题来自实际素材时间线，不误显示当前播放头所在时间线',async({page})=>{
 await setup(page);await page.evaluate(()=>{const s=testState.sessions[0];s.context.timeline='无关的当前时间线';s.clips[0].binding.timelineName='实际来源甲';emitState();});await expect(page.locator('#session-subtitle')).toContainText('实际来源甲');await expect(page.locator('#session-subtitle')).not.toContainText('无关');
 await page.evaluate(()=>{const s=testState.sessions[0];s.clips.push({...s.clips[0],id:'another',binding:{...s.clips[0].binding,timelineName:'实际来源乙'}});emitState();});await expect(page.locator('#session-subtitle')).toContainText('2 条时间线 · 2 个原始片段');
});

test('可自由展开收起，收起后保留台词和声音设置，窄窗设置面板不溢出',async({page})=>{
 await setup(page);await page.locator('[data-text="r"]').fill('收起后仍保留');await page.locator('#emotion').click();
 await page.locator('#workspace-toggle').click();await expect(page.locator('.editor')).toBeHidden();
 await expect(page.locator('#workspace-toggle')).toHaveAttribute('aria-expanded','false');
 await page.setViewportSize({width:420,height:780});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.evaluate(()=>ez.request('configure',{}));await expect(page.locator('.editor')).toBeHidden();
 await page.locator('#settings-open').click();expect(await page.locator('#settings-dialog').evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true);await page.keyboard.press('Escape');
 await page.locator('#workspace-toggle').click();await page.setViewportSize({width:1380,height:900});
 await expect(page.locator('[data-text="r"]')).toHaveValue('收起后仍保留');await expect(page.locator('#emotion')).toHaveAttribute('aria-checked','true');
 expect(await page.evaluate(()=>calls.filter(c=>c.method==='setWorkspaceExpanded').map(c=>c.p.expanded))).toEqual([true,false,true]);
});

test('尚未取音也能手动展开；重新收起不会自动打开历史',async({page})=>{
 await setup(page,{openSession:false});await page.locator('#workspace-toggle').click();await expect(page.locator('.editor')).toBeVisible();await expect(page.locator('.sentence')).toHaveCount(0);
 await page.locator('#workspace-toggle').click();await expect(page.locator('.editor')).toBeHidden();await expect(page.locator('#clips .clip')).toHaveCount(0);
});

// Cinema-004：覆盖首屏、颜色批次隔离与片段身份；结果记录在本轮验收文档。
test('有历史也先显示侧栏；状态推送不展开，主动选入声音后才显示编辑区',async({page})=>{
 await setup(page,{openSession:false});
 await expect(page.locator('#add-playhead')).toBeVisible();
 await expect(page.locator('.editor')).toBeHidden();
 await expect(page.locator('#clips .clip')).toHaveCount(0);
 await page.evaluate(()=>ez.request('configure',{}));
 await expect(page.locator('.editor')).toBeHidden();
 await page.locator('#add-playhead').click();
 await expect(page.locator('.editor')).toBeVisible();
 await expect(page.locator('#clips .clip')).toHaveCount(1);
 await expect(page.locator('#analyze')).toBeEnabled();
 await expect(page.locator('.sentence')).toHaveCount(0);
 expect(await page.evaluate(()=>calls.some(c=>['generate','analyze'].includes(c.method)))).toBe(false);
});

test('按颜色进入新批次，旧词和版本留在历史，旧片段过滤不带到新批次',async({page})=>{
 await setup(page);
 await page.locator('.clip-title').click();
 await page.locator('[data-text="r"]').fill('需要保存的新台词');
 await reveal(page,'#color-filter');await page.locator('#color-filter').selectOption('Blue');
 await reveal(page,'#scan');await page.locator('#scan').click();
 await expect(page.locator('#clips')).toContainText('Blue角色.wav');
 await expect(page.locator('.sentence')).toHaveCount(0);
 await expect(page.locator('[data-show-all]')).toHaveCount(0);
 await expect(page.locator('#generate')).toBeDisabled();
 const snapshot=await page.evaluate(()=>({call:calls.find(c=>c.method==='scan'),old:testState.sessions.find(s=>s.id==='s'),jobs:testState.jobs.length}));
 expect(snapshot.call.p).toMatchObject({mode:'track',color:'Blue'});
 expect(snapshot.call.p).not.toHaveProperty('appendSessionId');
 expect(snapshot.old.rows[0].text).toBe('需要保存的新台词');
 expect(snapshot.jobs).toBe(2);
 await reveal(page,'#color-filter');await page.locator('#color-filter').selectOption('Green');
 await reveal(page,'#scan');await page.locator('#scan').click();
 await expect(page.locator('#clips .clip')).toHaveCount(1);
 await expect(page.locator('#clips')).toContainText('Green角色.wav');
 await expect(page.locator('#clips')).not.toContainText('Blue角色.wav');
 await page.locator('.history summary').click();
 await expect(page.locator('[data-session="s2"]')).toContainText('蓝色');
 await page.locator('[data-session="s"]').click();
 await expect(page.locator('[data-text="r"]')).toHaveValue('需要保存的新台词');
 await expect(page.locator('[data-compare="r"]')).toBeEnabled();
});

test('读取失败不清空旧内容；播放头仍可追加；新建后收起编辑区并停止试听',async({page})=>{
 await setup(page);
 await page.evaluate(()=>window.failScan=true);
 await reveal(page,'#color-filter');await page.locator('#color-filter').selectOption('Blue');
 await reveal(page,'#scan');await page.locator('#scan').click();
 await expect(page.locator('#toast')).toContainText('没有可读取');
 await expect(page.locator('.sentence')).toHaveCount(2);
 await expect(page.locator('#clips')).toContainText('角色测试.wav');
 await page.evaluate(()=>window.failScan=false);
 await page.locator('#add-playhead').click();
 const call=await page.evaluate(()=>calls.filter(c=>c.method==='scan').at(-1));
 expect(call.p).toMatchObject({mode:'playhead',color:'',appendSessionId:'s'});
 await expect(page.locator('.sentence')).toHaveCount(2);
 await page.locator('[data-listen="source"][data-rowid="r"]').click();
 await page.locator('.history summary').click();await page.locator('#new-session').click();
 await expect(page.locator('.editor')).toBeHidden();
 await expect(page.locator('#player')).toBeHidden();
 expect(await page.locator('#audio').evaluate(a=>a.paused)).toBe(true);
});

test('读取等待期间阻止重复读取和修改旧片段，避免新旧范围混用',async({page})=>{
 await setup(page);await page.evaluate(()=>window.deferScan=true);
 await reveal(page,'#color-filter');await page.locator('#color-filter').selectOption('Blue');await reveal(page,'#scan');await page.locator('#scan').click();
 await expect.poll(()=>page.evaluate(()=>calls.filter(c=>c.method==='scan').length)).toBe(1);
 await expect(page.locator('#scan')).toBeDisabled();await expect(page.locator('#add-playhead')).toBeDisabled();
 await expect(page.locator('.editor')).toHaveAttribute('inert','');
 await page.evaluate(()=>{document.querySelector('#scan').click();document.querySelector('#add-playhead').click();});
 expect(await page.evaluate(()=>calls.filter(c=>c.method==='scan').length)).toBe(1);
 await page.evaluate(()=>finishScan());
 await expect(page.locator('#scan')).toBeEnabled();await expect(page.locator('.editor')).not.toHaveAttribute('inert','');
});

test('分析后每句前方显示方形加号，键盘导入只绑定当前句，不误改其他句',async({page})=>{
 await setup(page);await expect(page.locator('#clips .voice-add')).toHaveCount(0);
 const plus=page.getByRole('button',{name:'为第 1 句选择音色'});const size=await plus.boundingBox();expect(size.width).toBe(size.height);
 const order=await plus.evaluate(el=>el.parentElement.firstElementChild===el);expect(order).toBe(true);
 await plus.focus();await page.keyboard.press('Enter');await expect(page.getByRole('button',{name:'当前时间线',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'本地音频',exact:true})).toBeVisible();
 await page.locator('#picker-import').click();await expect(page.locator('[data-row="r"] .row-voice-label')).toHaveText('本地角色样音');await expect(page.locator('[data-row="r2"] .row-voice-label')).toHaveText('原句音色');
 const rows=await page.evaluate(()=>testState.sessions[0].rows);expect(rows[0].overrides).toMatchObject({voiceMode:'reference',referenceRoleId:'role'});expect(rows[1].overrides).toEqual({});expect(await page.evaluate(()=>calls.some(c=>['setClipVoice','generate'].includes(c.method)))).toBe(false);
});

test('单句加号从时间线选音色保留本句情绪，其他句不受影响',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.sessions[0].rows[1].overrides={preserveEmotion:true};emitState();});await page.locator('[data-reference="r2"]').click();await page.locator('[data-choice]:not([data-preview])').click();
 await expect(page.locator('[data-row="r2"] .row-voice-label')).toHaveText('时间线角色样音');await expect(page.locator('[data-row="r"] .row-voice-label')).toHaveText('原句音色');expect(await page.evaluate(()=>testState.sessions[0].rows[1].overrides.preserveEmotion)).toBe(true);
});

test('取消文件选择不改音色；关闭后迟到的导入不能改另一句或默认音色',async({page})=>{
 await setup(page);await page.evaluate(()=>window.cancelReferenceImport=true);
 await page.locator('[data-reference="r"]').click();await page.locator('#picker-import').click();
 await expect(page.locator('#simple-dialog')).toBeVisible();
 expect(await page.evaluate(()=>calls.some(c=>['updateRow','setClipVoice'].includes(c.method)))).toBe(false);
 await page.evaluate(()=>{window.cancelReferenceImport=false;window.deferReferenceImport=true;});
 await page.locator('#picker-import').click();
 await expect.poll(()=>page.evaluate(()=>typeof window.finishReferenceImport)).toBe('function');
 await page.keyboard.press('Escape');
 await page.locator('[data-reference="r2"]').click();
 await page.evaluate(()=>finishReferenceImport());
 await expect.poll(()=>page.evaluate(()=>testState.roles.length)).toBe(1);
 await expect(page.locator('#simple-dialog')).toBeVisible();
 await expect(page.locator('#voice-mode')).toHaveValue('original');
 expect(await page.evaluate(()=>testState.sessions[0].rows.map(r=>r.overrides))).toEqual([{},{}]);
 expect(await page.evaluate(()=>testState.sessions[0].clips[0].voice)).toBeUndefined();
});

test('未分析时没有句子音色加号，分析结果出现后每句才可绑定',async({page})=>{
 await setup(page,{openSession:false});await page.locator('#add-playhead').click();await expect(page.locator('#clips .voice-add')).toHaveCount(0);await expect(page.locator('[data-reference]')).toHaveCount(0);
 await page.evaluate(()=>{const s=testState.sessions[0],example=testState.sessions[1].rows[0];s.rows=[{...example,id:'new-row',clipId:s.clips[0].id,binding:s.clips[0].binding,overrides:{}}];s.clips[0].status='ready';emitState();});await expect(page.getByRole('button',{name:'为第 1 句选择音色'})).toBeVisible();
 expect(await page.evaluate(()=>calls.some(c=>['setClipVoice','generate'].includes(c.method)))).toBe(false);
});

test('侧栏模式保留后台任务提示与停止，不因收起编辑区自动取消',async({page})=>{
 await setup(page,{openSession:false});
 await page.evaluate(()=>{testState.jobs.push({id:'running',sessionId:'s',rowId:'r2',status:'running'});return ez.request('configure',{});});
 await expect(page.locator('.editor')).toBeHidden();
 await expect(page.locator('#source-activity')).toBeVisible();
 await expect(page.locator('#source-activity-text')).toContainText('剩余 1');
 expect(await page.evaluate(()=>calls.some(c=>c.method==='cancel'))).toBe(false);
 await page.locator('#source-cancel').click();
 await expect(page.locator('#source-activity')).toBeHidden();
});

// 从可见折叠入口进入低频功能，保留原有功能断言。
async function reveal(page,selector){const target=page.locator(selector);const ancestors=target.locator('xpath=ancestor::details');for(let i=0;i<await ancestors.count();i++){const d=ancestors.nth(i);if(!await d.evaluate(el=>el.open))await d.locator(':scope > summary').click();}}
