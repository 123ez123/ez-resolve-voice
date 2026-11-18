const {test,expect}=require('./audit-fixture.cjs'),{setup}=require('./fixtures.cjs');
test('重复生成复用已有声音时准确提示，不声称再次付费提交',async({page})=>{
 await setup(page);await page.evaluate(()=>{const request=window.ez.request;window.ez.request=async(m,p)=>m==='generate'?[testState.jobs[0]]:request(m,p);});await page.locator('#generate').click();await expect(page.locator('#toast-message')).toHaveText('已复用 1 句已有声音。');
});
test('本句设置经过鼠标释放、后台推送和保存后仍展开，主动收起后保持关闭',async({page})=>{
 await setup(page);const details=page.locator('[data-row="r2"] .row-override');await details.locator('summary').click();
 // 等真实的 pointerup 延迟刷新经过，防止仅在点击后的瞬间断言而漏掉回缩。
 await page.waitForTimeout(350);await expect(details).toHaveAttribute('open','');await page.evaluate(()=>emitState());await expect(details).toHaveAttribute('open','');
 await page.locator('[data-emotion-override="r2"]').selectOption('true');await page.locator('#session-title').click();await page.waitForTimeout(350);await expect(details).toHaveAttribute('open','');await expect(page.locator('[data-row="r2"] .row-emotion')).toHaveText('参考原声情绪');
 await details.locator('summary').click();await page.waitForTimeout(350);await page.evaluate(()=>emitState());await expect(details).not.toHaveAttribute('open','');
});
test('默认开关与单句覆盖不一致时明确提示，单独应用情绪保留各自音色',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.sessions[0].rows[0].overrides={provider:'runninghub',voiceMode:'reference',referenceRoleId:'voice-a',preserveEmotion:true};testState.sessions[0].rows[1].overrides={provider:'runninghub',voiceMode:'original',preserveEmotion:true};emitState();});
 await expect(page.locator('#emotion')).toHaveAttribute('aria-checked','false');await expect(page.locator('#voice-scope')).toContainText('情绪与默认不同 2 项');await expect(page.locator('[data-row="r"] .row-emotion')).toHaveText('参考原声情绪');
 await page.locator('#apply-emotion').click();const rows=await page.evaluate(()=>testState.sessions[0].rows);expect(rows[0].overrides.referenceRoleId).toBe('voice-a');expect(rows[1].overrides.voiceMode).toBe('original');expect(rows.every(r=>r.overrides.preserveEmotion===false)).toBe(true);await expect(page.locator('[data-row="r"] .row-emotion')).toHaveText('不参考情绪');expect(await page.evaluate(()=>calls.some(c=>c.method==='applyVoice'))).toBe(false);
});
test('情绪设置改变后，旧音频标注真实参数，对比窗不冒充新情绪',async({page})=>{
 await setup(page);await page.evaluate(()=>{Object.assign(testState.jobs[0].params,{provider:'runninghub',voiceMode:'original',preserveEmotion:false});emitState();});await page.locator('#emotion').click();await expect(page.locator('[data-row="r"] .result-emotion-note')).toContainText('已有声音：不参考情绪');await page.locator('[data-compare="r"]').click();await expect(page.locator('#compare-meta')).toContainText('不参考情绪');
});
test('固定录音表演不能伪装成关闭情绪；混合不兼容范围不允许一键覆盖',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.sessions[0].rows[0].performance={enabled:true,file:'/p.wav',duration:2,text:'原台词'};emitState();});await expect(page.locator('[data-row="r"] .row-emotion')).toHaveText('跟随录音 · 固定');await expect(page.locator('#voice-scope')).toContainText('固定录音项');await expect(page.locator('#apply-emotion')).toBeDisabled();await page.locator('[data-row="r"] .row-override summary').click();await expect(page.locator('[data-emotion-override="r"]')).toBeDisabled();
});
test('片段独立音色和默认音色不同可见，未选择句子不显示多余范围提示',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.sessions[0].rows[0].overrides={voiceMode:'reference',referenceRoleId:'a'};emitState();});await expect(page.locator('#voice-scope')).toContainText('音色另设 1 项');await page.locator('#select-all').uncheck();await expect(page.locator('#voice-scope')).toBeHidden();
});
