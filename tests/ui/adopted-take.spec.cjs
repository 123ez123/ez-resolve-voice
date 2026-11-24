const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
test('前后文的邻句用采用版，当前句用候选，多版未定不代选',async({page})=>{
  await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const request=ez.request;
    const rows=['甲','乙'].map((speaker,i)=>({id:speaker,speaker,text:'对白'+i,revision:0,direction:'',adoption:{jobId:speaker+'1',revision:0}}));
    const scene={id:'scene',revision:0,title:'对话',source:'甲：对白0。乙：对白1。',rows,voices:rows.map(r=>({speaker:r.speaker,voiceId:r.speaker}))};
    const jobs=rows.flatMap(r=>[2,1].map(takeNumber=>({id:r.id+takeNumber,rowId:r.id,voiceId:r.speaker,status:'complete',revision:0,takeNumber})));
    window.sequenceIds=[];
    ez.request=async(m,p)=>{
      if(m==='scriptList')return [scene];
      if(m==='scriptOpen')return structuredClone(scene);
      if(m==='scriptJobs')return jobs;
      if(m==='audio')sequenceIds.push(p.jobId);
      return request(m,p);
    };
    window.unadopt=()=>{delete rows[0].adoption;};
  });
  await page.locator('#script-open').click();
  const selectScene=()=>page.locator('#script-scenes').selectOption('scene');
  await selectScene();
  const lines=page.locator('.script-line');
  await lines.first().locator('[data-take]').selectOption('甲2');
  await lines.last().locator('[data-take]').selectOption('乙2');
  await lines.last().locator('[data-context]').click();
  await expect.poll(()=>page.evaluate(()=>sequenceIds.slice(0,2))).toEqual(['甲1','乙2']);
  await page.evaluate(()=>{unadopt();sequenceIds.length=0;});
  await page.locator('#script-new').click();await selectScene();
  await lines.last().locator('[data-context]').click();
  await expect(page.locator('#script-status')).toContainText('采用');
  expect(await page.evaluate(()=>sequenceIds)).toEqual([]);
});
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
