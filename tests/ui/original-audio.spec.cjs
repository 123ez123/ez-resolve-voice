const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');

async function emptyClip(page,{legacy=false,mixed=false}={}){
  await setup(page);
  // 此组验证试听切换，不验证自然结束；200ms 夹具在慢机器上会先播完。
  await page.locator('#audio').evaluate(a=>a.loop=true);
  await page.evaluate(({legacy,mixed})=>{
    const s=testState.sessions[0],c=s.clips[0];c.sourceFile='/full-original.wav';
    c[legacy?'silence':'noTranscript']=true;s.rows=mixed?s.rows:[];
    if(mixed){c.id='empty';s.clips.push({id:'c',binding:{...c.binding,name:'对白.wav'},status:'ready',sourceFile:'/dialogue.wav'});}
  },{legacy,mixed});
  // 经现有状态刷新入口重新取得批次，模拟从磁盘读取历史项目。
  await page.locator('.history summary').click();
  await page.locator('.session-item').click();
}

test('无台词不是失败；完整原声可播放暂停，不改变选择或启动云请求',async({page})=>{
  await emptyClip(page);
  await expect(page.locator('#rows')).toContainText('未识别出台词');
  await expect(page.locator('#clip-errors')).toBeEmpty();await expect(page.locator('#analyze')).toBeDisabled();
  const button=page.locator('[data-listen-clip="c"]');await button.click();
  await expect(button).toHaveAttribute('aria-pressed','true');await expect(page.locator('#audio')).toHaveAttribute('aria-label',/完整原声/);await expect(page.locator('#audio')).toBeHidden();
  expect(await page.evaluate(()=>calls.filter(c=>c.method==='audio').at(-1).p)).toEqual({sessionId:'s',clipId:'c'});
  await button.click();await expect(button).toHaveAttribute('aria-pressed','false');
  expect(await page.evaluate(()=>calls.filter(c=>['analyze','generate','selectClip'].includes(c.method)).length)).toBe(0);
  await expect(page.locator('.clip')).not.toHaveClass(/active/);
  await page.screenshot({path:'artifacts/cinema-001-original-preview.png'});
});

test('旧 silence 批次兼容；混合批次查看无台词片段有明确空状态，可返回全部对白',async({page})=>{
  await emptyClip(page,{legacy:true,mixed:true});
  await page.locator('[data-clip="empty"] .clip-title').click();
  await expect(page.locator('#rows')).toContainText('未识别出台词');await expect(page.locator('[data-analyze]')).toHaveCount(0);
  await page.locator('[data-show-all]').click();await expect(page.locator('.sentence')).toHaveCount(2);
  await page.locator('[data-listen-clip="empty"]').click();
  await page.locator('[data-listen="source"]').first().click();
  await expect(page.locator('[data-listen-clip="empty"]')).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('[data-listen="source"]').first()).toHaveAttribute('aria-pressed','true');
});

test('快速切换试听时迟到的完整原声请求不能覆盖后来选择的新声',async({page})=>{
  await emptyClip(page,{mixed:true});
  await page.evaluate(()=>{const original=ez.request;ez.request=async(method,p)=>{if(method==='audio'&&p.clipId){await new Promise(r=>window.releaseClip=r);}return original(method,p);};});
  await page.locator('[data-listen-clip="empty"]').click();
  await page.locator('[data-listen="new"][data-rowid="r"]').click();
  await expect(page.locator('[data-listen="new"][data-rowid="r"]')).toHaveAttribute('aria-pressed','true');
  await page.evaluate(()=>releaseClip());
  await expect.poll(()=>page.evaluate(()=>calls.filter(c=>c.method==='audio'&&c.p.clipId).length)).toBe(1);
  await expect(page.locator('#audio')).toHaveAttribute('aria-label',/新声/);
  await expect(page.locator('[data-listen-clip="empty"]')).toHaveAttribute('aria-pressed','false');
});

test('试听自然结束后原声按钮恢复，播放器不再显示播放中',async({page})=>{
  await setup(page);
  await page.locator('#audio').evaluate(a=>{a.loop=false;a.addEventListener('ended',()=>window.audioEnded=true,{once:true});});
  await page.locator('[data-listen="source"]').first().click();
  await expect.poll(()=>page.evaluate(()=>window.audioEnded)).toBe(true);
  await expect(page.locator('[data-listen="source"]').first()).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('#audio')).toBeHidden();
});
