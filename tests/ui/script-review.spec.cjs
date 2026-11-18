const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
for(const width of [360,780,1380]){
 test('剧本可用面积、独立复核与角色补句 '+width,async({page})=>{
  await page.setViewportSize({width,height:780});await setup(page,{openSession:false});
  await page.evaluate(()=>{
   const native=ez.request;let auditCalls=0;
   const s={id:'scene',title:'夜班',source:'甲：我在。\n广播：回家。',voices:[],revision:0,rows:[{id:'a',speaker:'甲',text:'我在。',direction:'压低'}]};
   ez.request=async(m,p)=>{
    if(m==='scriptList')return [];
    if(m==='scriptAnalyze'||m==='scriptOpen')return structuredClone(s);
    if(m==='scriptJobs')return [];
    if(m==='scriptAudit'){if(++auditCalls===1)throw Error('云端中断，可重新核查');return {stamp:'one',findings:[{line:2,speaker:'广播',text:'回家。',kind:'missing'}]};}
    if(m==='scriptAccept'){s.rows.push({id:'b',speaker:'广播',text:'回家。',direction:''});s.review={stamp:'two',findings:[]};return structuredClone(s);}
    return native(m,p);
   };
  });
  await page.locator('#script-open').click();
  expect((await page.locator('#script-source').boundingBox()).height).toBeGreaterThan(250);
  await page.locator('#script-source').fill('甲：我在。\n广播：回家。');await page.locator('#script-analyze').click();
  await expect(page.locator('#script-proof-count')).toHaveText('待重试');await expect(page.locator('.script-line')).toHaveCount(1);
  await page.locator('#script-audit').click();await expect(page.locator('#script-proof-count')).toHaveText('1 项待核对');
  await page.getByRole('button',{name:'补入此句'}).click();await expect(page.locator('.script-line')).toHaveCount(2);
  await expect(page.locator('[data-voice-for="广播"]')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  if(width>=760){
   const a=await page.locator('.script-cast').boundingBox(),b=await page.locator('.script-dialogue').boundingBox();
   expect(b.x).toBeGreaterThanOrEqual(a.x+a.width);expect(Math.abs(a.y-b.y)).toBeLessThan(2);
  }
 });
}
