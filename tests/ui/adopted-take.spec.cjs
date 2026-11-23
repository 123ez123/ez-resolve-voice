const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
test('采用版本持久，试听另一版、切场和回填独立',async({page})=>{
  await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const base=ez.request;
    const scene={id:'s1',revision:0,title:'四号线',source:'甲：我在。',voices:[{speaker:'甲',voiceId:'A'}],rows:[{id:'d',text:'我在。',speaker:'甲',revision:0,direction:''}]};
    const jobs=['V2','V1'].map(id=>({id,status:'complete',rowId:'d',voiceId:'A',revision:0}));
    ez.request=async(m,p)=>{
      if(m==='scriptList')return [scene];if(m==='scriptOpen')return structuredClone(scene);if(m==='scriptJobs')return jobs;
      if(m==='scriptAdopt'){scene.rows[0].adoption={jobId:p.jobId,revision:0};scene.revision++;return structuredClone(scene);}
      if(m==='scriptFill'){window.fillJobs=p.jobIds;return {added:1,roles:1,timeline:'测试'};}return base(m,p);
    };
  });
  await page.locator('#script-open').click();await page.locator('#script-scenes').selectOption('s1');
  const take=page.locator('[data-take]');await expect(page.locator('#script-fill')).toBeDisabled();
  await take.selectOption('V1');await page.getByRole('button',{name:'采用此版'}).click();
  await take.selectOption('V2');await page.locator('#script-fill').click();expect(await page.evaluate(()=>window.fillJobs)).toEqual(['V1']);
  await page.locator('#script-new').click();await page.locator('#script-scenes').selectOption('s1');
  await expect(take).toHaveValue('V1');await expect(page.getByRole('button',{name:'已采用'})).toBeDisabled();
});
