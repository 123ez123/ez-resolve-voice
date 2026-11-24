const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
for(const width of [390,1200])test('角色连续性、点词移位、旧版保护与可收起精调 '+width,async({page})=>{
 await page.setViewportSize({width,height:820});await setup(page,{openSession:false});
 await page.evaluate(()=>{
  const base=ez.request;let scene={id:'s',title:'车站',source:'',revision:0,voices:[{speaker:'甲',voiceId:'A'}],rows:['甲','乙','甲'].map((speaker,i)=>({id:'r'+i,speaker,text:'别走。再等。',direction:'',revision:0,score:{...PerformanceScore.empty(),family:'fear',level:1,trigger:'听到脚步停下'}}))};
  ez.request=async(m,p)=>{if(m==='openElevenVoices'){window.openedVoiceLibrary=true;return {opened:true};}if(m==='scriptList')return [scene];if(m==='scriptOpen')return structuredClone(scene);if(m==='scriptJobs')return [];
   if(m==='scriptSuggest')return {score:{...PerformanceScore.empty(),family:'hope',level:2,state:'听到对方应答'}};
   if(m==='scriptSave'){scene={...scene,...p,revision:scene.revision+1};return structuredClone(scene);}return base(m,p);};
 });
 await page.locator('#script-open').click();await page.locator('#script-scenes').selectOption('s');
 await page.locator('#script-eleven-library').click();expect(await page.evaluate(()=>window.openedVoiceLibrary)).toBe(true);
 await page.getByRole('button',{name:'为甲粘贴音色 ID'}).click();const voice=page.getByRole('textbox',{name:'甲 的音色 ID'});await expect(voice).toBeFocused();await expect(voice).toHaveValue('A');await voice.fill('externalVoice123');await page.locator('#script-save').click();await expect(page.locator('[data-voice-for=甲]')).toHaveValue('externalVoice123');await expect(page.locator('[data-voice-for=乙]')).toHaveValue('');
 const row=page.locator('.script-line').first();await row.locator('.line-director summary').click();
 await expect(row.locator('[data-jump]')).toHaveCount(2);
 await row.locator('[data-suggest]').click();await expect(page.locator('#script-proposal pre')).toContainText('听到对方应答');await page.getByRole('button',{name:'放弃建议'}).click();await expect(row.locator('[data-family]')).toHaveValue('fear');
 await row.locator('[data-suggest]').click();await page.locator('#adopt-proposal').click();await expect(row.locator('[data-family]')).toHaveValue('hope');await row.locator('[data-panel=words]>summary').click();await row.locator('[data-word]').first().click();await row.locator('[data-tag]').selectOption('exhales');
 await row.locator('[data-word]').first().click();await expect(row.locator('[data-tag]')).toHaveValue('exhales');
 await row.locator('[data-insert]').click();await row.locator('.wire-preview summary').click();await expect(row.locator('.wire-preview p')).toContainText('[exhales]');
 await row.locator('[data-word]').last().click();await row.locator('[data-move]').click();await expect(row.locator('.score-mark')).toContainText('呼气');
 await row.locator('[data-level]').fill('3');await expect(row.locator('.score-mood output')).toHaveText('明显流露');
 await row.locator('[data-lock]').check();await page.locator('#script-save').click();await expect(row.locator('[data-family]')).toBeDisabled();
 await row.locator('[data-panel=arc]>summary').click();await row.locator('[data-jump]').last().click();await expect(page.locator('.script-line').last().locator('details.line-director')).toHaveAttribute('open','');
 await page.locator('#script-quality summary').click();await page.locator('#script-format').selectOption('wav_48000');await page.locator('#script-save').click();
 await page.locator('#script-new').click();await page.locator('#script-scenes').selectOption('s');await expect(page.locator('#script-format')).toHaveValue('wav_48000');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
test('配音编辑按厂商显示官网试听入口，点击后保留现有批次',async({page})=>{
 await setup(page);await expect(page.locator('#editor-eleven-library')).toBeHidden();
 await page.locator('#voice-more summary').click();await page.locator('#provider').selectOption('eleven');
 await expect(page.locator('#editor-eleven-library')).toBeVisible();await page.locator('#editor-eleven-library').click();
 expect(await page.evaluate(()=>window.calls.filter(c=>c.method==='openElevenVoices').length)).toBe(1);
 await page.locator('#provider').selectOption('volc');await expect(page.locator('#editor-eleven-library')).toBeHidden();
 await expect(page.locator('[data-row="r"]')).toBeVisible();
});
