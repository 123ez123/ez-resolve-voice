const {test,expect}=require('./audit-fixture.cjs');const {setup}=require('./fixtures.cjs');
async function prepare(page,type='cough'){await page.locator('#prepare-open').click();await page.locator('#prepare-type').selectOption(type);await page.locator('#simple-submit').click();await expect(page.locator('[data-row="performance-c"]')).toBeVisible();}
test('读取咳嗽整段不识别也不生成，保留原台词；元数据独立于台词',async({page})=>{
 await setup(page);await prepare(page);const r=page.locator('[data-row="performance-c"]');await expect(r.locator('textarea')).toHaveCount(0);await expect(r).toContainText('整段换声');await expect(page.locator('[data-text]')).toHaveCount(2);await expect(page.locator('#model')).toHaveValue('convert');await expect(page.locator('#voice-mode')).toHaveValue('reference');await expect(page.locator('#emotion')).toBeDisabled();await expect(page.locator('#emotion')).toHaveAttribute('aria-checked','true');await expect(page.locator('#emotion-note')).toContainText('不改词');
 expect(await page.evaluate(()=>calls.find(c=>c.method==='preparePerformance').p)).toEqual({sessionId:'s',clipIds:['c'],eventType:'cough'});expect(await page.evaluate(()=>calls.some(c=>['analyze','generate'].includes(c.method)))).toBe(false);
 await r.locator('[data-event-type]').selectOption('breath');expect(await page.evaluate(()=>calls.filter(c=>c.method==='updateRow').at(-1).p.eventType)).toBe('breath');
 await page.screenshot({path:'artifacts/cinema-002/performance-task-ui.png'});await reveal(page,'#model');await page.locator('#model').selectOption('indextts2');await expect(page.locator('#emotion')).toBeEnabled();
});
test('给整段拾取角色音色后保留音色转换模型，生成只提交整段任务',async({page})=>{
 await setup(page);await prepare(page,'whole');const r=page.locator('[data-row="performance-c"]');await r.locator('[data-reference]').click();await expect(page.locator('#picker-original')).toBeHidden();await page.locator('[data-choice]:not([data-preview])').click();
 expect(await page.evaluate(()=>testState.sessions[0].rows.find(r=>r.kind==='performance').overrides.model)).toBe('convert');
 await page.locator('#generate').click();const p=await page.evaluate(()=>calls.find(c=>c.method==='generate').p);expect(p.rowIds).toEqual(['performance-c']);expect(p.options.model).toBe('convert');
});
test('纯表演不能翻译，混合选择只说明可翻译的台词数；重复准备不复制整段',async({page})=>{
 await setup(page);await prepare(page);await expect(page.locator('#translate-open')).toBeDisabled();await prepare(page);await expect(page.locator('.performance-task')).toHaveCount(1);
 await page.locator('#select-all').check();await reveal(page,'#translate-open');await page.locator('#translate-open').click();await expect(page.locator('#simple-body')).toContainText('翻译 2 句');await expect(page.locator('#simple-body')).toContainText('整段表演自动跳过');
});

// 从可见折叠入口进入低频功能，保留原有功能断言。
async function reveal(page,selector){const target=page.locator(selector);const ancestors=target.locator('xpath=ancestor::details');for(let i=0;i<await ancestors.count();i++){const d=ancestors.nth(i);if(!await d.evaluate(el=>el.open))await d.locator(':scope > summary').click();}}
