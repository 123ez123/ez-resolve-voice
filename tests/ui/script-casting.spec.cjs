const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
const fs=require('node:fs'),path=require('node:path');

test('窄窗中分析有即时反馈，角色可复用手输或历史音色，能定位阻挡回填的句子',async({page})=>{
  await setup(page,{openSession:false});
  await page.setViewportSize({width:480,height:800});
  await page.evaluate(sample=>{
    const prior=ez.request;
    const scene={id:'s',revision:0,voices:[],portraits:[{speaker:'甲',index:7}],rows:['甲','乙'].map((speaker,i)=>({id:String(i),revision:0,speaker,text:'你好。'}))};
    ez.request=async(method,p)=>{
      if(method==='scriptAnalyze'){await new Promise(resolve=>window.finishAnalysis=resolve);return structuredClone(scene);}
      if(method==='scriptList')return [];
      if(method==='scriptJobs')return [];
      if(method==='scriptAudit')return {findings:[]};
      if(method==='scriptVoiceHistory')return [{voiceId:'stored',speaker:'旧场角色'}];
      if(method==='scriptSetPortrait'){scene.portraits=[{speaker:p.speaker,index:p.index}];return scene.portraits;}
      if(method==='scriptVoicePreview'){
        if(window.previewed)throw Error('这个音色没有公开样音');
        window.previewed=p.voiceId;return Uint8Array.from(sample);
      }
      return prior(method,p);
    };
  },Array.from(fs.readFileSync(path.join(__dirname,'../fixtures/tone.mp3'))));
  await page.locator('#script-open').click();await page.locator('#script-source').fill('甲：你好。乙：你好。');
  await page.locator('#script-analyze').click();
  await expect(page.locator('#script-feedback')).toBeInViewport();
  await expect(page.locator('#script-analyze')).toHaveText('正在分析剧本…');
  await page.evaluate(()=>finishAnalysis());
  await expect(page.locator('#script-next')).toHaveText('为「甲」选音色');
  await page.locator('#script-next').click();await expect(page.locator('[data-voice-for="甲"]')).toBeFocused();
  const face=page.locator('[data-portrait-role="甲"]');
  const atlasRatio=await face.locator('.cast-portrait').evaluate(async el=>{
    const asset=new Image();asset.src=getComputedStyle(el).backgroundImage.slice(5,-2);
    await asset.decode();return asset.naturalWidth/asset.naturalHeight;
  });
  expect(atlasRatio).toBeCloseTo(2,2);
  await face.focus();await page.keyboard.press('Enter');
  await expect(face).toHaveAccessibleName('甲的头像：女孩，换下一张');
  await expect(face).toBeFocused();await expect(page.locator('.script-line .portrait-0').first()).toBeVisible();
  await page.locator('[data-voice-for="甲"]').selectOption('stored');
  await page.locator('[data-enter-voice="甲"]').click();await page.locator('[data-speaker="甲"]').fill('custom-voice');
  const other=page.locator('[data-voice-for="乙"]');
  await other.focus();await other.selectOption('custom-voice');
  await page.locator('[data-preview-role="乙"]').click();
  await expect(page.locator('#script-status')).toContainText('正在试听「乙」');
  await expect(page.locator('[data-preview-role="乙"]')).toHaveAttribute('aria-pressed','false');
  await page.locator('[data-preview-role="乙"]').click();
  await expect(page.locator('#script-status')).toContainText('没有公开样音');
  expect(await page.evaluate(()=>previewed)).toBe('custom-voice');
  await page.locator('#script-next').click();
  await expect(page.locator('[data-first]').first()).toBeFocused();
  expect(await page.locator('#script-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
});
