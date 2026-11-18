const {test,expect}=require('@playwright/test');const {setup}=require('./fixtures.cjs');
test('首屏只显示主要导入，筛选按需展开',async({page})=>{
 await setup(page,{openSession:false});await expect(page.locator('#add-playhead')).toBeVisible();await expect(page.locator('#color-filter')).toBeHidden();await expect(page.locator('#workbench')).toBeHidden();
 await page.locator('#source-more summary').focus();await page.keyboard.press('Enter');await expect(page.locator('#color-filter')).toBeVisible();await page.locator('#color-filter').selectOption('Blue');await page.locator('#scan').click();await expect(page.locator('#clips')).toContainText('Blue');
});
test('默认界面聚焦台词，折叠设置保存状态且不触发付费',async({page})=>{
 await setup(page);await expect(page.locator('#provider')).toBeHidden();await expect(page.locator('#apply-voice')).toBeHidden();await expect(page.locator('[data-record="r"]')).toBeHidden();await expect(page.locator('#emotion')).toBeVisible();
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
