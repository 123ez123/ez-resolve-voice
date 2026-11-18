const {test,expect}=require('./audit-fixture.cjs');const {setup}=require('./fixtures.cjs');
// 用可控状态复现边界，验证用户真正看到的范围和传给后台的参数，不调用付费服务。
test('过滤后显示隐藏所选；全选只影响所见，“仅选当前”明确替换范围',async({page})=>{
 await setup(page);await page.evaluate(()=>{const s=testState.sessions[0];s.clips.push({...s.clips[0],id:'c2',binding:{...s.clips[0].binding,name:'另一角色.wav'}});s.rows.push({...s.rows[0],id:'r3',clipId:'c2'});emitState();});
 await page.locator('[data-clip="c"] .clip-title').click();await expect(page.locator('.sentence')).toHaveCount(2);await expect(page.locator('#hidden-selection')).toHaveText('其中 1 项在其他片段');
 await page.locator('#select-all').uncheck();expect(await page.evaluate(()=>calls.filter(c=>c.method==='selectRows').at(-1).p.rowIds)).toEqual(['r','r2']);expect(await page.evaluate(()=>testState.sessions[0].rows[2].selected)).toBe(true);
 await page.locator('#select-visible').click();await expect(page.locator('#hidden-selection')).toBeHidden();expect(await page.evaluate(()=>testState.sessions[0].rows.map(r=>r.selected))).toEqual([true,true,false]);
});
test('新建不必打开历史；保留旧批次和已完成版本',async({page})=>{
 await setup(page);await expect(page.locator('#new-session')).toBeVisible();await page.locator('#new-session').click();await expect(page.locator('.editor')).toBeHidden();expect(await page.evaluate(()=>[testState.sessions.length,testState.jobs.length])).toEqual([1,2]);
});
test('空台词生成前定位并阻止提交，补词后可继续',async({page})=>{
 await setup(page);await page.locator('[data-text="r2"]').fill('');await page.locator('#generate').click();await expect(page.locator('#toast')).toContainText('空台词');await expect(page.locator('[data-text="r2"]')).toBeFocused();expect(await page.evaluate(()=>calls.some(c=>c.method==='generate'))).toBe(false);
 await page.locator('[data-text="r2"]').fill('补上台词');await page.locator('#generate').click();expect(await page.evaluate(()=>calls.filter(c=>c.method==='generate').length)).toBe(1);
});
test('写盘失败显式暂停，导出与重试保存入口不依赖任务重新提交',async({page})=>{
 await setup(page);await page.evaluate(()=>{const original=ez.request;ez.request=async(m,p)=>{if(m==='retryStorage'){calls.push({method:m,p});testState.storageError=null;emitState();return {saved:true};}if(m==='exportRecovery'){calls.push({method:m,p});return {saved:true};}return original(m,p);};testState.storageError={message:'本地保存失败，已暂停处理'};emitState();});
 await expect(page.locator('#storage-alert')).toBeVisible();await expect(page.locator('#generate')).toBeDisabled();await expect(page.locator('[data-generate="r"]')).toBeDisabled();await page.locator('#export-recovery').click();await expect(page.locator('#toast')).toContainText('恢复副本已导出');await page.locator('#retry-storage').click();await expect(page.locator('#storage-alert')).toBeHidden();await expect(page.locator('#generate')).toBeEnabled();expect(await page.evaluate(()=>calls.some(c=>c.method==='generate'))).toBe(false);
});
test('分析期间所有分析入口均禁用',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.sessions[0].rows=[];testState.sessions[0].clips[0].status='reading';testState.operation={kind:'analyze',done:0,total:1};emitState();});await expect(page.locator('#analyze')).toBeDisabled();await expect(page.locator('[data-analyze]')).toBeDisabled();
});
test('超长适配失败可用完整声音回填，不重新生成',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.jobs[0].fillError='需要加速超过 35%';testState.jobs[0].fillFitFailed=true;emitState();});await page.locator('[data-fill-full="j2"]').click();expect(await page.evaluate(()=>calls.find(c=>c.method==='fill').p)).toEqual({jobIds:['j2'],fit:false});expect(await page.evaluate(()=>calls.some(c=>c.method==='generate'))).toBe(false);
});
test('受理不明的任务关闭核对窗口零提交；明确核对后才提交新版本',async({page})=>{
 await setup(page);await page.evaluate(()=>{Object.assign(testState.jobs[0],{status:'interrupted',submissionPending:true});emitState();});await expect(page.locator('[data-generate="r"]')).toHaveText('核对任务');await page.locator('[data-generate="r"]').click();await expect(page.locator('#simple-dialog')).toContainText('可能再次计费');await page.locator('#simple-dialog .close-button').click();expect(await page.evaluate(()=>calls.some(c=>c.method==='generate'))).toBe(false);
 await page.locator('[data-generate="r"]').click();await page.locator('#simple-submit').click();expect(await page.evaluate(()=>calls.find(c=>c.method==='generate').p.acknowledgeUncertain)).toEqual(['j2']);
});
