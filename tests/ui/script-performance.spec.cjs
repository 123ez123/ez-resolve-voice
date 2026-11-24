const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
async function openScene(page){
  await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const previous=ez.request;
    const scene={id:'stage',revision:0,title:'对白试演',source:'甲：我在。\n乙：知道了。',voices:[{speaker:'甲',voiceId:'A'},{speaker:'乙',voiceId:'B'}],
      rows:[{id:'a',text:'我在。',speaker:'甲',revision:0,direction:'',performance:{id:'mic',enabled:true}},{id:'b',text:'知道了。',speaker:'乙',revision:0,direction:''}],placements:[{jobIds:['old']}]};
    window.actions=[];
    ez.request=async(m,p)=>{
      window.actions.push({m,p});if(m==='scriptList')return [scene];if(m==='scriptOpen')return structuredClone(scene);
      if(m==='scriptJobs')return [{id:'old',status:'complete',rowId:'a',voiceId:'A',revision:0}];
      if(m==='scriptPerformanceMode'){scene.rows[0].performance.enabled=p.enabled;scene.revision++;return structuredClone(scene);}
      if(m==='scriptRetake')return {projectId:'p',timelineId:'tl',activeId:'old',lineStart:51,home:51,frame:p.frame??51,first:0,timecode:'00:00:02:03',breathStart:null,pictureMessage:'该位置无画面',capabilities:window.hostCapabilities};
      return previous(m,p);
    };
  });
  await page.locator('#script-open').click();await page.locator('#script-scenes').selectOption('stage');
}
test('缺少移动接口时保留监看器定位并在提交前禁用移动',async({page})=>{
  await openScene(page);
  await page.evaluate(()=>window.hostCapabilities={move:false,picture:false});
  await page.locator('[data-rhythm]').click();
  await expect(page.locator('#rhythm-move')).toBeDisabled();
  await expect(page.locator('#rhythm-home')).toBeDisabled();
  await expect(page.locator('#rhythm-seek')).toBeEnabled();
  await expect(page.locator('#rhythm-status')).toContainText('不支持脚本移动');
});
test('逐句入口显示对应的台词和角色，只录本句且切回文字输入可逆',async({page})=>{
  await openScene(page);const rows=page.locator('.script-line');
  await expect(page.getByRole('button',{name:'我来演'})).toHaveCount(2);await rows.nth(1).getByRole('button',{name:'我来演'}).click();
  await expect(page.locator('#record-text')).toHaveText('知道了。');await expect(page.locator('#record-voice')).toContainText('乙');await page.locator('#record-close').click();
  const mode=rows.first().locator('[data-mode]');await mode.click();await expect(mode).toHaveText('输入：文字');await expect(rows.first().locator('[data-generate-act]')).toHaveCount(0);
  await mode.click();await expect(rows.first().locator('[data-generate-act]')).toBeVisible();expect(await page.evaluate(()=>actions.filter(a=>a.m==='scriptGenerate'))).toHaveLength(0);
});
test('帧预览与剪辑分成两次点击，停顿和呼吸默认收起',async({page})=>{
  await openScene(page);await page.locator('[data-rhythm]').click();await expect(page.locator('#rhythm-place')).not.toBeVisible();
  await page.locator('#rhythm-offset').fill('-4');await page.locator('#rhythm-peek').click();await expect(page.locator('#rhythm-status')).toContainText('提前 4 帧');
  expect(await page.evaluate(()=>actions.filter(e=>e.m==='scriptRetake').map(e=>e.p.action))).toEqual(['rhythmOpen','rhythmFrame']);
  await page.locator('#rhythm-move').click();await expect(page.locator('#rhythm-status')).toContainText('已移动本句');
  expect(await page.evaluate(()=>actions.filter(e=>e.p?.action==='moveDialogue').map(e=>[e.p.frame,e.p.expected]))).toEqual([[47,51]]);
  await page.locator('#rhythm-pause summary').click();await expect(page.locator('#rhythm-edit')).toBeVisible();
});
