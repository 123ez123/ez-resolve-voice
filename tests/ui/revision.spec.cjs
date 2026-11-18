const {test,expect}=require('./audit-fixture.cjs');const {setup}=require('./fixtures.cjs');
test('不改音色只改词：选择原音色、参考情绪、点击本句生成前保存最后输入',async({page})=>{
 await setup(page);await expect(page.locator('#voice-mode')).toHaveValue('original');await expect(page.locator('#provider')).toHaveValue('runninghub');await expect(page.locator('#model')).toBeHidden();await reveal(page,'#model');await expect(page.locator('#model')).toBeVisible();await expect(page.locator('#emotion')).toBeEnabled();await page.locator('#emotion').click();
 await page.locator('[data-text="r"]').fill('只修改这句台词');await page.locator('[data-generate="r"]').click();
 const calls=await page.evaluate(()=>window.calls),generate=calls.find(c=>c.method==='generate'),edit=calls.find(c=>c.method==='updateRow'&&c.p.text==='只修改这句台词');
 expect(edit).toBeTruthy();expect(calls.indexOf(edit)).toBeLessThan(calls.indexOf(generate));expect(generate.p.rowIds).toEqual(['r']);expect(generate.p.options).toMatchObject({provider:'runninghub',voiceMode:'original',preserveEmotion:true});
 await expect(page.locator('.original-line').first()).toContainText('原台词');await expect(page.locator('[data-text="r"]')).toHaveValue('只修改这句台词');
});
test('从时间线拾取音色只应用当前句，原声按钮恢复当前句，其他句子不变',async({page})=>{
 await setup(page);await page.locator('[data-reference="r"]').click();await expect(page.locator('.reference-choice')).toContainText('时间线角色样音.wav');await page.locator('[data-choice="choice"]:not([data-preview])').click();
 const rows=await page.evaluate(()=>testState.sessions[0].rows);expect(rows[0].overrides).toMatchObject({provider:'runninghub',voiceMode:'reference',referenceRoleId:'role'});expect(rows[1].overrides).toEqual({});
 await expect(page.locator('[data-row="r"] .row-voice-label')).toContainText('时间线角色样音');await page.locator('[data-reference="r"]').click();await page.locator('#picker-original').click();expect(await page.evaluate(()=>testState.sessions[0].rows[0].overrides.voiceMode)).toBe('original');
});
test('全轨使用同一参考声线与情绪，通过一次批量设置请求保存',async({page})=>{
 await setup(page);await page.locator('#voice-mode').selectOption('reference');await page.locator('[data-choice="choice"]:not([data-preview])').click();await page.locator('#emotion').click();await reveal(page,'#apply-voice');await page.locator('#apply-voice').click();
 const call=await page.evaluate(()=>calls.find(c=>c.method==='applyVoice'));expect(call.p.rowIds).toEqual(['r','r2']);expect(call.p.options).toMatchObject({provider:'runninghub',voiceMode:'reference',referenceRoleId:'role',preserveEmotion:true});await expect(page.locator('[data-row="r2"] .row-voice-label')).toContainText('时间线角色样音');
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

// 从可见折叠入口进入低频功能，保留原有功能断言。
async function reveal(page,selector){const target=page.locator(selector);const ancestors=target.locator('xpath=ancestor::details');for(let i=0;i<await ancestors.count();i++){const d=ancestors.nth(i);if(!await d.evaluate(el=>el.open))await d.locator(':scope > summary').click();}}
