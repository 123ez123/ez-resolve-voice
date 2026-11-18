const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
async function openSettings(page){
  await setup(page,{openSession:false});
  await page.locator('#settings-open').click();
  await page.locator('[data-setting="eleven"]').click();
}
test('切换平台、关窗和重开保留同一次连接结果，双击不会重复测试',async({page})=>{
  await openSettings(page);
  await page.evaluate(()=>{
    const old=ez.request;window.probes=[];
    ez.request=(method,p)=>{
      if(method==='testConnection'){probes.push(p.provider);return new Promise(resolve=>window.finishProbe=resolve);}
      return old(method,p);
    };
  });
  const button=page.locator('#test-key'),status=page.locator('#test-result');
  await button.click();await expect(button).toBeDisabled();await button.evaluate(b=>b.click());
  await page.locator('[data-setting="fish"]').click();await expect(status).not.toContainText('正在测试');
  await page.locator('[data-setting="eleven"]').click();await expect(button).toBeDisabled();
  await page.getByLabel('关闭设置').click();
  await page.evaluate(()=>finishProbe({message:'连接通过，可以读取音色。'}));
  await page.locator('#settings-open').click();await expect(status).toContainText('连接通过');await expect(button).toBeEnabled();
  expect(await page.evaluate(()=>probes)).toEqual(['eleven']);
  await page.locator('#api-key-input').fill('new-fixture');await expect(status).not.toContainText('连接通过');
});
test('保存失败显示在面板，保留草稿且不会发送测试请求',async({page})=>{
  await openSettings(page);
  await page.evaluate(()=>{
    const old=ez.request;window.probes=0;
    ez.request=(method,p)=>{if(method==='configure')throw Error('系统钥匙串尚未解锁');if(method==='testConnection')window.probes++;return old(method,p);};
  });
  await page.locator('#api-key-input').fill('fixture');await page.locator('#test-key').click();
  await expect(page.locator('#test-result')).toContainText('系统钥匙串');await expect(page.locator('#api-key-input')).toHaveValue('fixture');
  await expect(page.locator('#test-key')).toBeEnabled();expect(await page.evaluate(()=>probes)).toBe(0);
});
test('失联有截止时间，重新测试成功后旧响应不会改写界面',async({page})=>{
  await openSettings(page);await page.clock.install();
  await page.evaluate(()=>{
    const old=ez.request;window.probes=0;
    ez.request=(method,p)=>{if(method!=='testConnection')return old(method,p);
      if(++window.probes===1)return new Promise(resolve=>window.oldProbe=resolve);
      return {message:'第二次连接通过'};
    };
  });
  await page.locator('#test-key').click();await page.clock.fastForward(20010);
  await expect(page.locator('#test-result')).toContainText('超时');await page.locator('#test-key').click();
  await page.evaluate(()=>oldProbe({message:'过期的结果'}));
  await expect(page.locator('#test-result')).toHaveText('第二次连接通过');
});
