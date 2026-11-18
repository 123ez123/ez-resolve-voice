const {test,expect}=require('./audit-fixture.cjs'),{setup}=require('./fixtures.cjs');

test('重开纯整段批次保持转换路径，不能把无台词任务误切成文字配音',async({page})=>{
 await setup(page,{whole:true});await expect(page.locator('#provider')).toHaveValue('runninghub');await expect(page.locator('#model')).toHaveValue('convert');await expect(page.locator('#voice-mode')).toHaveValue('reference');await expect(page.locator('#emotion')).toBeDisabled();await expect(page.locator('#emotion')).toHaveAttribute('aria-checked','true');await expect(page.locator('#emotion-note')).toContainText('不改词');
});

test('原音色为默认，情绪可开关；关闭后生成仍使用自己的原声',async({page})=>{
 await setup(page);await expect(page.locator('#voice-mode')).toHaveValue('original');await expect(page.locator('#voice-select')).toBeHidden();
 await expect(page.locator('[data-row="r"] .row-voice-label')).toContainText('原句音色');await expect(page.locator('#emotion-note')).toContainText('每句使用自己的原声');
 await page.locator('#emotion').click();await expect(page.locator('#emotion')).toHaveAttribute('aria-checked','true');await page.locator('#emotion').click();
 await page.locator('[data-text="r"]').fill('这是修改后的词');await page.locator('[data-generate="r"]').click();
 expect(await page.evaluate(()=>calls.find(c=>c.method==='generate').p.options)).toMatchObject({provider:'runninghub',voiceMode:'original',model:'indextts2',preserveEmotion:false});
});

test('不支持录音跟随的引擎给出明确切换动作；无密钥不回退到平台女声',async({page})=>{
 await setup(page);await page.evaluate(()=>testState.credentials={volc:true});await reveal(page,'#provider');await page.locator('#provider').selectOption('volc');
 await expect(page.locator('#emotion')).toBeDisabled();await expect(page.locator('#emotion-note')).toContainText('不跟随原录音');await page.locator('#emotion-original').click();
 await expect(page.locator('#provider')).toHaveValue('runninghub');await expect(page.locator('#voice-mode')).toHaveValue('original');await expect(page.locator('#emotion')).toBeEnabled();await expect(page.locator('#emotion')).toHaveAttribute('aria-checked','true');
 await expect(page.locator('#provider-status')).toContainText('配置 API');await reveal(page,'#provider-status');await page.locator('#provider-status').click();await expect(page.locator('[data-setting="runninghub"]')).toHaveClass(/active/);
 expect(await page.evaluate(()=>calls.some(c=>['generate','configure'].includes(c.method)))).toBe(false);
});

test('从音色转换切回原音色改词，不遗留只接受原词的转换模式',async({page})=>{
 await setup(page);await reveal(page,'#model');await page.locator('#model').selectOption('convert');await expect(page.locator('#emotion')).toBeDisabled();
 await page.locator('#voice-mode').selectOption('original');await expect(page.locator('#model')).toHaveValue('indextts2');await expect(page.locator('#emotion')).toBeEnabled();
 await page.locator('[data-text="r"]').fill('真的采用新台词');await page.locator('[data-generate="r"]').click();expect(await page.evaluate(()=>calls.find(c=>c.method==='generate').p.options.model)).toBe('indextts2');
});

test('本句恢复原声会退出转换模式，但不覆盖其他句独立声音',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.sessions[0].rows[0].overrides={provider:'runninghub',voiceMode:'reference',model:'convert',preserveEmotion:true};testState.sessions[0].rows[1].overrides={provider:'volc',voiceId:'explicit-choice',voiceMode:'preset'};});
 await page.locator('[data-reference="r"]').click();await page.locator('#picker-original').click();
 const rows=await page.evaluate(()=>testState.sessions[0].rows);expect(rows[0].overrides).toMatchObject({provider:'runninghub',voiceMode:'original',model:'indextts2',preserveEmotion:true});expect(rows[1].overrides.voiceId).toBe('explicit-choice');
});

test('升级后的默认原音色不冒充旧平台音频；已有版本继续可比较',async({page})=>{
 await setup(page);await expect(page.locator('[data-row="r"] .result-voice-note')).toContainText('火山引擎音色');await expect(page.locator('[data-row="r"] .result-voice-note')).toContainText('待生成');
 await page.locator('[data-compare="r"]').click();await expect(page.locator('#compare-version option:checked')).toContainText('火山');await page.keyboard.press('Escape');
 await page.evaluate(()=>{testState.jobs[0].params={provider:'runninghub',voiceMode:'original',text:'原台词'};});await page.evaluate(()=>ez.request('configure',{}));await expect(page.locator('[data-row="r"] .result-voice-note')).toHaveCount(0);
});

test('新建批次恢复原音色默认，旧批次台词和声音不被覆盖',async({page})=>{
 await setup(page);await reveal(page,'#provider');await page.locator('#provider').selectOption('volc');await page.locator('[data-text="r"]').fill('保留这份编辑');await page.locator('.history summary').click();await page.locator('#new-session').click();
 await expect(page.locator('#voice-mode')).toHaveValue('original');await expect(page.locator('#provider')).toHaveValue('runninghub');await expect(page.locator('#generate')).toBeDisabled();expect(await page.evaluate(()=>testState.sessions[0].rows[0].text)).toBe('保留这份编辑');expect(await page.evaluate(()=>testState.jobs.length)).toBe(2);
});

// 从可见折叠入口进入低频功能，保留原有功能断言。
async function reveal(page,selector){const target=page.locator(selector);const ancestors=target.locator('xpath=ancestor::details');for(let i=0;i<await ancestors.count();i++){const d=ancestors.nth(i);if(!await d.evaluate(el=>el.open))await d.locator(':scope > summary').click();}}
