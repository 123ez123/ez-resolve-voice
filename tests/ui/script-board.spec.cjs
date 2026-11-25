const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
test('剧本从独立入口审稿、按角色生成、重新打开后沿用原音轨批次',async({page})=>{
 await setup(page);
 await page.evaluate(()=>{
   const prior=window.ez.request;
   let draft;
   window.ez.request=async(method,p)=>{
     if(!method.startsWith('script'))return prior(method,p);
     calls.push({method,p});
     if(method==='scriptList')return draft?[draft]:[];
     if(method==='scriptOpen')return structuredClone(draft);
     if(method==='scriptJobs')return [];
     if(method==='scriptAnalyze'){
       draft={id:'scene',title:p.title,source:p.source,voices:[],revision:0,rows:['甲','乙'].map((speaker,i)=>({id:'row'+i,speaker,text:'台词'+i,direction:'克制'}))};
       return structuredClone(draft);
     }
     if(method==='scriptSave'){draft={...draft,...p,revision:draft.revision+1};return structuredClone(draft);}
     if(method==='scriptGenerate')return p.rowIds;
   };
 });
 await page.locator('#script-open').click();
 await page.locator('#script-name').fill('第一场');
 await page.locator('#script-source').fill('甲：台词0。乙：台词1。');
 await page.locator('#script-analyze').click();
 await expect(page.locator('.script-line')).toHaveCount(2);
 await page.locator('#script-filter').selectOption('乙');await expect(page.locator('.script-line')).toHaveCount(1);
 await page.locator('[data-voice-for="乙"]').selectOption('custom');
 await page.locator('[data-speaker="乙"]').fill('voiceB');
 await page.locator('.script-line textarea').fill('改过的台词');
 await page.locator('#script-generate').click();
 await expect(page.locator('#script-status')).toContainText('已处理 1 句');
 const sent=await page.evaluate(()=>calls.filter(c=>c.method==='scriptGenerate'));
 expect(sent[0].p.rowIds).toEqual(['row1']);
 await page.locator('#script-add').click();await page.locator('[data-discard]').click();
 await page.locator('#script-close').click();await expect(page.locator('#script-dialog')).toBeHidden();
 await expect(page.locator('.sentence')).toHaveCount(2);
 expect(await page.evaluate(()=>calls.some(c=>['scan','fill','generate','analyze'].includes(c.method)))).toBe(false);
});
test('新剧本底部直接导入按钮在换行后仍完整可见且可点击',async({page})=>{
  await page.setViewportSize({width:402,height:742});
  await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const prior=ez.request;
    ez.request=async(method,p)=>{
      if(method==='scriptList')return [{id:'existing',title:'旧场次'}];
      if(method==='scriptAnalyze')throw Error(p.manual?'直接导入已响应':'单场剧本为空或超过 12000 字');
      return prior(method,p);
    };
  });
  await page.locator('#script-open').click();
  await page.locator('#script-analyze').click();
  await expect(page.locator('#script-status')).toContainText('单场剧本为空');
  const manual=page.locator('#script-manual');
  for(const viewport of [{width:402,height:742},{width:390,height:550},{width:960,height:720}]){
    await page.setViewportSize(viewport);
    const layout=await manual.evaluate(el=>{
      const rect=el.getBoundingClientRect(),body=el.closest('.script-body');
      return {bottom:rect.bottom,edge:Math.min(innerHeight,body.getBoundingClientRect().bottom),scroll:body.scrollTop};
    });
    expect(layout.scroll).toBe(0);
    expect(layout.edge-layout.bottom).toBeGreaterThanOrEqual(8);
    await expect(manual).toBeInViewport({ratio:1});
  }
  await page.setViewportSize({width:402,height:742});
  await manual.click();await expect(page.locator('#script-status')).toHaveText('直接导入已响应');
});
test('窄窗能打开剧本和设置并保存 DeepSeek 凭据',async({page})=>{
 await page.setViewportSize({width:390,height:700});
 await setup(page,{openSession:false});
 await page.locator('#settings-open').click();await page.locator('[data-setting="deepseek"]').click();
 await page.locator('#api-key-input').fill('test-only-key');
 await page.locator('#save-settings').click();
 expect(await page.evaluate(()=>calls.find(c=>c.method==='configure').p.keys.deepseek)).toBe('test-only-key');
});
test('可选本机导入和缺密钥反馈留在弹窗内，剧本输入可继续修改',async({page})=>{
 await setup(page,{openSession:false});
 await page.evaluate(()=>{
  const original=ez.request;ez.request=async(m,p)=>{
   if(m==='scriptList')return [];
   if(m==='scriptAnalyze'){calls.push({method:m,p});throw Error(p.manual?'第 2 行格式不符':'请在设置中填写 DeepSeek API Key');}
   return original(m,p);
  };
 });
 await page.locator('#script-open').click();await page.locator('#script-source').fill('甲：等等。\n场景说明');
 await page.locator('#script-manual').click();await expect(page.locator('#script-status')).toContainText('第 2 行');
 await page.locator('#script-analyze').click();await expect(page.locator('#script-status')).toContainText('DeepSeek API Key');
 await expect(page.locator('#script-source')).toHaveValue('甲：等等。\n场景说明');
});
test('窄窗导演可看情绪、选音色、设停顿，按全场原序将不同角色的版本回填',async({page})=>{
  await page.setViewportSize({width:400,height:720});await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const old=ez.request;
    let scene={id:'s1',revision:0,title:'末班车',source:'甲：等等。乙：快来！',voices:[],rows:['甲','乙'].map((speaker,i)=>({id:'d'+i,speaker,revision:0,text:i?'快来！':'等等。',direction:i?'由惊转喜':'怕被发现',cue:i?'shouts':'whispers'}))},jobs=[];
    ez.request=async(m,p)=>{
      if(m==='scriptList')return [scene];if(m==='scriptOpen')return structuredClone(scene);if(m==='scriptJobs')return jobs;
      if(m==='scriptSave'){scene={...scene,rows:p.rows,voices:p.voices,revision:scene.revision+1};return structuredClone(scene);}
      if(m==='scriptGenerate'){jobs=scene.rows.map((r,i)=>({id:'take'+i,rowId:r.id,status:'complete',revision:0,voiceId:scene.voices[i].voiceId}));return jobs;}
      if(m==='scriptFill'){window.fillPayload=p;return {timeline:'测试片场',roles:2,added:2,existing:0};}
      return old(m,p);
    };
  });
  await page.locator('#script-open').click();await page.locator('#script-scenes').selectOption('s1');
  await expect(page.locator('[aria-label="情绪与表演"]').first()).toHaveValue('怕被发现');await expect(page.locator('#script-fill')).toBeHidden();
  const primary=page.locator('#script-actions .stage-primary:visible');
  await expect(primary).toHaveCount(1);await expect(primary).toHaveAttribute('id','script-next');
  await expect(primary).toContainText('选音色');
  await expect(page.locator('[data-field=direction]').first()).toBeHidden();
  await page.locator('#cast-toggle').click();await expect(page.locator('#cast-panel')).toBeHidden();
  await expect(page.locator('#cast-toggle')).toHaveAttribute('aria-expanded','false');
  await page.locator('#cast-toggle').click();await expect(page.locator('#cast-panel')).toBeVisible();
  await page.locator('#script-all').uncheck();await expect(page.locator('#script-generate')).toBeDisabled();
  await page.locator('#script-all').check();await expect(page.locator('#script-generate')).toHaveText('生成所选 2 句');
  await page.locator('[data-voice-for="甲"]').selectOption({label:'Sarah'});await page.locator('[data-voice-for="乙"]').selectOption({label:'George'});
  await page.locator('#script-timing summary').click();await page.getByLabel('第 2 句前留白秒数').fill('0.5');
  await page.locator('#script-generate').click();await expect(page.locator('#script-fill')).toBeEnabled();
  await expect(primary).toHaveCount(1);await expect(primary).toHaveAttribute('id','script-fill');
  await expect(page.locator('#script-ready')).toHaveText('已配 2 / 2 句');
  const row=page.locator('.script-line').first();
  await expect(row.locator('[data-play]')).toBeVisible();await expect(row.locator('[data-file]')).toBeHidden();
  await row.locator('.take-more>summary').focus();await page.keyboard.press('Enter');await expect(row.locator('[data-file]')).toBeVisible();
  await page.locator('.script-line-tools h3').click();await expect(row.locator('[data-file]')).toBeHidden();
  await page.locator('#script-filter').selectOption('乙');await page.locator('#script-fill').click();
  expect((await page.evaluate(()=>fillPayload)).jobIds).toEqual(['take0','take1']);
  await expect(page.locator('#script-status')).toContainText('2 条角色轨 · 新增 2 句');
  expect(await page.locator('#script-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
});

test('本场分别显示三句处理中和两句排队',async({page})=>{
  await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const base=ez.request;
    const rows=Array.from({length:5},(_,i)=>({id:'r'+i,speaker:'甲',text:'台词'+i,revision:0}));
    const scene={id:'s',title:'并发测试',revision:0,source:'',voices:[],rows};
    ez.request=async(method,p)=>{
      if(method==='scriptList')return [scene];
      if(method==='scriptOpen')return scene;
      if(method==='scriptJobs')return rows.map((row,i)=>({id:'j'+i,rowId:row.id,status:i<3?'running':'queued'}));
      return base(method,p);
    };
  });
  await page.locator('#script-open').click();await page.locator('#script-scenes').selectOption('s');
  await expect(page.locator('#script-ready')).toContainText('3 句处理中 · 2 句排队');
  await expect(page.locator('#script-stop')).toBeVisible();
});
