const {test,expect}=require('./audit-fixture.cjs');const {setup}=require('./fixtures.cjs');
test('首屏只显示主要导入，筛选按需展开',async({page})=>{
 await setup(page,{openSession:false});await expect(page.locator('#add-playhead')).toBeVisible();await expect(page.locator('#color-filter')).toBeHidden();await expect(page.locator('#workbench')).toBeHidden();
 await page.locator('#source-more summary').focus();await page.keyboard.press('Enter');await expect(page.locator('#color-filter')).toBeVisible();await page.locator('#color-filter').selectOption('Blue');await page.locator('#scan').click();await expect(page.locator('#clips')).toContainText('Blue');
});
test('默认界面聚焦台词，折叠设置保存状态且不触发付费',async({page})=>{
 await setup(page);await expect(page.locator('#provider')).toBeHidden();await expect(page.locator('#apply-voice')).toBeHidden();await expect(page.locator('[data-record="r"]')).toBeVisible();await expect(page.locator('#emotion')).toBeVisible();
 await page.locator('#voice-more summary').click();await expect(page.locator('#provider')).toBeVisible();await expect(page.locator('#model')).toBeVisible();await page.locator('#voice-more summary').click();
 await page.locator('.batch-more summary').click();await expect(page.locator('#apply-voice')).toBeVisible();await page.locator('.batch-more summary').click();
 await page.locator('[data-row="r"] .row-override summary').click();await expect(page.locator('[data-record="r"]')).toBeVisible();await expect(page.locator('[data-file="j2"]')).toBeVisible();await page.evaluate(()=>emitState());await expect(page.locator('[data-record="r"]')).toBeVisible();
 expect(await page.evaluate(()=>calls.some(x=>x.method==='generate'))).toBe(false);
});
test('音色方块在台词左边，警告不被折叠；正常尺寸没有横向溢出',async({page})=>{
 await setup(page);const square=page.locator('[data-reference="r"]');const a=await square.boundingBox(),b=await page.locator('[data-text="r"]').boundingBox();expect(a.x+a.width).toBeLessThan(b.x);expect(a.width).toBe(a.height);
 await square.click();await page.locator('#picker-import').click();await expect(square).toContainText('本地角色样音');await expect(page.locator('[data-reference="r2"]')).toContainText('原句音色');
 await expect(page.locator('[data-row="r"] .row-warning').first()).toBeVisible();
 await page.screenshot({path:'artifacts/cinema-007-simple.png',fullPage:true});
 for(const width of [1100,1380]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
});
test('折叠筛选后播放头按钮仍显示音轨范围，角色整轨不悄悄改为A1',async({page})=>{
 await setup(page);await expect(page.locator('#add-playhead')).toContainText('全部音轨');await page.locator('#source-more summary').click();await page.locator('[data-mode="track"]').click();await expect(page.locator('#track')).toHaveValue('');await page.locator('#track').selectOption('1');await page.locator('#source-more summary').click();await expect(page.locator('#add-playhead')).toContainText('A1');
});
test('取音失败能单独继续分析，回填失败直接取出已有声音',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.sessions[0].clips[0].error='声音已保存，等待恢复';testState.sessions[0].clips[0].status='failed';testState.jobs[0].fillError='原片段已删除';const old=ez.request;ez.request=async(m,p)=>{if(m==='analyze'){calls.push({method:m,p});return {started:true};}return old(m,p);};emitState();});
 await expect(page.locator('#clip-errors button')).toHaveText('继续分析');await page.locator('#clip-errors button').click();expect(await page.evaluate(()=>calls.find(c=>c.method==='analyze').p)).toEqual({sessionId:'s',clipIds:['c']});await expect(page.getByRole('button',{name:'取出声音',exact:true})).toBeVisible();
});
