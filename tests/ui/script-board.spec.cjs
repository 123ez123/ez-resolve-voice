const {test,expect}=require('@playwright/test');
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
