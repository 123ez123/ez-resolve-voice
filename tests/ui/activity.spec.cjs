const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');

test('原声新声直接播放，按钮反馈暂停与切换，不出现播放器',async({page})=>{
 await setup(page);await page.locator('#audio').evaluate(a=>a.loop=true);
 const a=page.locator('[data-listen="source"]').first(),b=page.locator('[data-listen="new"]').first();
 await a.click();await expect(a).toHaveAttribute('aria-pressed','true');await expect(page.locator('#audio')).toBeHidden();await expect(page.locator('#player')).toHaveCount(0);
 await a.click();await expect(a).toHaveAttribute('aria-pressed','false');expect(await page.locator('#audio').evaluate(a=>a.paused)).toBe(true);
 await a.click();await b.click();await expect(a).toHaveAttribute('aria-pressed','false');await expect(b).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('#activity-dialog')).not.toBeVisible();expect(await page.evaluate(()=>calls.filter(c=>c.method==='generate').length)).toBe(0);
});
test('回填提示可打开操作记录，重开保留记录，默认关闭且可清空',async({page})=>{
 await setup(page);await expect(page.locator('#activity-dialog')).not.toBeVisible();await page.locator('#fill').click();
 await expect(page.locator('#toast-message')).toContainText('已回填 1 句');await page.locator('#toast-history').click();await expect(page.locator('#activity-list')).toContainText('已回填 1 句');
 await page.locator('[aria-label="关闭操作记录"]').click();await page.reload();await expect(page.locator('#activity-dialog')).not.toBeVisible();await page.locator('#activity-open').click();await expect(page.locator('#activity-list')).toContainText('已回填 1 句');
 await page.locator('#activity-clear').click();await expect(page.locator('#activity-list')).toContainText('还没有操作记录');
 await page.getByRole('button',{name:'撤销清空'}).click();await expect(page.locator('#activity-list')).toContainText('已回填 1 句');
});
test('部分回填失败显示准确数量与原因，不标成全部成功',async({page})=>{
 await setup(page);await page.evaluate(()=>{const original=ez.request;ez.request=async(m,p)=>m==='fill'?[{id:'j1',ok:true},{id:'j2',ok:false,error:'原片段已删除，请重新读取'}]:original(m,p);});
 await page.locator('#fill').click();await expect(page.locator('#toast-message')).toContainText('1 句回填成功，1 句失败');await page.locator('#toast-history').click();await page.locator('#activity-list summary').click();await expect(page.locator('#activity-list')).toContainText('原片段已删除');
});
test('后台完成通知区分生成成功、失败和取消；重复状态不会重复记录',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.jobs[0].status='running';emitState();testState.jobs[0].status='complete';emitState();emitState();});
 await expect(page.locator('#toast-message')).toContainText('已生成 1 句');await page.locator('#activity-open').click();await expect(page.locator('#activity-list li')).toHaveCount(1);
 await page.locator('[aria-label="关闭操作记录"]').click();await page.evaluate(()=>{testState.jobs[0].status='running';emitState();testState.jobs[0].status='failed';testState.jobs[0].error='平台超时';emitState();});
 await expect(page.locator('#toast-message')).toContainText('1 句生成失败');await page.locator('#activity-open').click();await page.locator('#activity-list summary').click();await expect(page.locator('#activity-list')).toContainText('平台超时');
});
test('日志存储异常不影响回填，不伪称记录已经持久保存',async({page})=>{
 await setup(page);await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw Error('配额已满');};});await page.locator('#fill').click();await expect(page.locator('#toast-message')).toContainText('已回填 1 句');await page.locator('#activity-open').click();await expect(page.locator('#activity-hint')).toContainText('本次窗口');
});
test('操作记录有上限；内容按文字显示且不会保存密钥格式',async({page})=>{
 await setup(page);await page.evaluate(()=>{for(let i=0;i<105;i++){testState.backgroundError='API Key: secret-'+i+' <img src=x onerror=alert(1)>';emitState();}});await page.locator('#activity-open').click();await expect(page.locator('#activity-list li')).toHaveCount(100);await expect(page.locator('#activity-list img')).toHaveCount(0);expect(await page.evaluate(()=>localStorage.getItem('ez-voice-activity-v1'))).not.toContain('secret-');
});
test('试听读取失败可见，按钮可重试且无浮动播放器',async({page})=>{
 await setup(page);await page.evaluate(()=>{const original=ez.request;ez.request=async(m,p)=>{if(m==='audio')throw Error('音频文件不可用');return original(m,p);};});
 const a=page.locator('[data-listen="source"]').first();await a.click();await expect(page.locator('#toast-message')).toContainText('音频文件不可用');await expect(a).toBeEnabled();await expect(a).toHaveAttribute('aria-pressed','false');await expect(page.locator('#player')).toHaveCount(0);
});

test('回填防重命中说明已存在，不误报新增；记录显示结果轨道',async({page})=>{
 await setup(page);await page.evaluate(()=>{const original=ez.request;ez.request=async(m,p)=>m==='fill'?[{id:'j2',ok:true,duplicate:true,trackIndex:3}]:original(m,p);});await page.locator('#fill').click();await expect(page.locator('#toast-message')).toContainText('1 句已在时间线，未重复插入');await page.locator('#toast-history').click();await page.locator('#activity-list summary').click();await expect(page.locator('#activity-list')).toContainText('A3');
});
test('收起工作区停止试听，避免按钮隐藏后无法暂停',async({page})=>{
 await setup(page);await page.locator('#audio').evaluate(a=>a.loop=true);await page.locator('[data-listen="source"]').first().click();await page.locator('#workspace-toggle').click();expect(await page.locator('#audio').evaluate(a=>a.paused)).toBe(true);await expect(page.locator('.editor')).toBeHidden();
});

test('分析结束与取消有反馈，载入历史结果不伪造完成记录',async({page})=>{
 await setup(page);await page.locator('#activity-open').click();await expect(page.locator('#activity-list')).toContainText('还没有操作记录');await page.keyboard.press('Escape');
 await page.evaluate(()=>{testState.operation={kind:'analyze',sessionId:'s',done:1,total:1};emitState();testState.operation=null;emitState();});await expect(page.locator('#toast-message')).toContainText('分析已结束 · 已处理 1 / 1 个片段');
 await page.evaluate(()=>{testState.jobs[0].status='running';emitState();testState.jobs[0].status='cancelled';emitState();});await expect(page.locator('#toast-message')).toContainText('1 句已停止');
});
test('窄窗记录不横向溢出，Escape 关闭后恢复入口焦点',async({page})=>{
 await setup(page,{openSession:false});await page.setViewportSize({width:420,height:780});await page.locator('#activity-open').click();expect(await page.locator('#activity-dialog').evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.keyboard.press('Escape');await expect(page.locator('#activity-dialog')).not.toBeVisible();await expect(page.locator('#activity-open')).toBeFocused();
});
test('其他时间线的后台结果记录实际来源，不误记为当前批次',async({page})=>{
 await setup(page);await page.evaluate(()=>{testState.sessions.push({id:'other',context:{timeline:'另一条时间线'},clips:[],rows:[]});testState.jobs.push({id:'remote',sessionId:'other',status:'running'});emitState();testState.jobs.at(-1).status='complete';emitState();});await page.locator('#activity-open').click();await expect(page.locator('#activity-list')).toContainText('另一条时间线');
});
