const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');

for (const width of [390,1100]) test('按角色改一句情绪，试听和重配范围明确 '+width,async({page})=>{
  await page.setViewportSize({width,height:800});await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const base=ez.request;
    let scene={id:'scene',revision:0,title:'候车室',source:'',voices:[{speaker:'小周',voiceId:'A'},{speaker:'阿满',voiceId:'B'}],
      rows:['小周','阿满','小周'].map((speaker,i)=>({id:'s'+i,speaker,text:'我在这里。',direction:'',revision:0,score:{...PerformanceScore.empty(),marks:i===1?[{word:'我',n:1,tag:'hopeful'}]:[]}}))};
    ez.request=async(m,p)=>{
      if(m==='scriptList')return [scene];if(m==='scriptOpen')return structuredClone(scene);
      if(m==='scriptJobs')return scene.rows.map((r,i)=>({id:'take'+i,rowId:r.id,revision:0,status:'complete',voiceId:r.speaker==='小周'?'A':'B'}));
      if(m==='scriptSave'){scene={...scene,...p,revision:scene.revision+1};return structuredClone(scene);}
      if(m==='scriptGenerate'){window.calls.push({method:m,p});return p.rowIds;}
      return base(m,p);
    };
  });
  await page.locator('#script-open').click();await page.locator('#script-scenes').selectOption('scene');
  if(!await page.locator('#cast-panel').isVisible())await page.locator('#cast-toggle').click();
  const role=page.getByRole('button',{name:'只看阿满的对白'});await role.click();
  await expect(role).toHaveAttribute('aria-pressed','true');await expect(page.locator('#script-filter')).toHaveValue('阿满');
  await expect(page.locator('.script-line')).toHaveCount(1);
  const row=page.locator('.script-line');await row.locator('.line-director>summary').click();
  await row.locator('[data-family]').selectOption('hope');
  await expect(row.locator('[data-level]')).toHaveValue('2');await expect(page.locator('#script-save')).toHaveText('保存修改');
  await row.locator('[data-level]').focus();await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowRight');
  await expect(row.locator('[data-level]')).toHaveValue('4');await expect(row.locator('[data-level]')).toBeFocused();
  await expect(row.locator('.opening-note')).toContainText('有了希望');await row.locator('[data-show-marks]').click();await row.locator('[data-remove]').click();await expect(row.locator('.opening-note')).toHaveCount(0);
  await expect(row.locator('[data-new]')).toHaveClass(/revise-primary/);await expect(page.locator('#script-generate')).not.toHaveClass(/stage-primary/);
  await row.locator('[data-word]').first().click();
  await expect(row.locator('[data-word]').first()).toBeFocused();await expect(row.locator('[data-panel=words]')).toHaveAttribute('open','');
  expect(await page.evaluate(()=>calls.filter(c=>c.method==='scriptGenerate').length)).toBe(0);
  await row.locator('[data-new]').click();await expect(page.locator('#script-save')).toHaveText('已保存');
  const jobs=await page.evaluate(()=>calls.filter(c=>c.method==='scriptGenerate').map(c=>c.p));expect(jobs).toHaveLength(1);expect(jobs[0].rowIds).toEqual(['s1']);
  await role.click();await expect(page.locator('.script-line')).toHaveCount(3);await expect(page.locator('#script-filter')).toHaveValue('');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('设置可按键盘切服务，草稿保留且不会误保存或测试',async({page})=>{
  await setup(page);await page.locator('#settings-open').click();await page.locator('[data-setting=deepseek]').click();
  await page.locator('#api-key-input').fill('example-only');
  await page.locator('[data-setting=deepseek]').focus();await page.keyboard.press('ArrowDown');
  await expect(page.locator('[data-setting=eleven]')).toBeFocused();await page.keyboard.press('ArrowUp');
  await expect(page.locator('[data-setting=deepseek]')).toHaveAttribute('aria-current','true');
  await expect(page.locator('#api-key-input')).toHaveValue('example-only');
  expect(await page.evaluate(()=>calls.some(c=>['configure','testProvider'].includes(c.method)))).toBe(false);
});

test('小屏展开编辑区，台词和设置仍可在可视宽度内操作',async({page})=>{
  await page.setViewportSize({width:360,height:780});await setup(page);
  await expect(page.locator('.sentence').first()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.locator('#settings-open').click();await expect(page.locator('#api-key-input')).toBeInViewport();
  expect(await page.locator('#settings-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
});
