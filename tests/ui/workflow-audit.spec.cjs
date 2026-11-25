const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');
const fs=require('node:fs'),path=require('node:path');
test('逐个审查固定按钮均有可读名称与点击处理或原生关闭行为',async({page})=>{
  // 记录真正注册在控件／父容器上的点击处理，能识别列表事件委托。
  await page.addInitScript(()=>{
    const old=EventTarget.prototype.addEventListener,targets=new WeakSet();
    EventTarget.prototype.addEventListener=function(type,...args){if(type==='click')targets.add(this);return old.call(this,type,...args);};
    window.checkControl=b=>{
      let t=b;while(t&&t!==document.body){if(t.onclick||targets.has(t))return true;t=t.parentElement;}
      return b.form?.method==='dialog';
    };
  });
  await setup(page);await page.locator('#voice-more summary').click();await page.locator('#save-role').click();
  await expect(page.locator('#simple-submit')).toBeVisible();
  const result=await page.locator('button').evaluateAll(items=>items.map(b=>({
    id:b.id||b.getAttributeNames().filter(n=>n.startsWith('data-')).sort().join('+')||'关闭弹窗',
    named:!!(b.getAttribute('aria-label')||b.textContent.trim()||b.title||b.getAttribute('aria-labelledby')),
    action:!!window.checkControl(b)
  })));
  if(process.env.EZ_BUTTON_AUDIT){
    const folder=path.resolve(__dirname,'../../artifacts/button-audit');fs.mkdirSync(folder,{recursive:true});
    fs.writeFileSync(path.join(folder,'inventory.json'),JSON.stringify(result));
  }
  expect(result.filter(b=>!b.named||!b.action)).toEqual([]);
  const ids=await page.locator('[id]').evaluateAll(els=>els.map(el=>el.id));
  expect(new Set(ids).size).toBe(ids.length);
});
for(const width of [360,480,1280]){
  test('模式入口、焦点、草稿与反复切换 '+width+'px',async({page})=>{
    await page.setViewportSize({width,height:660});
    await setup(page,{openSession:false});
    await page.evaluate(()=>{const base=ez.request;ez.request=(m,p)=>m==='scriptList'?[]:base(m,p);});
    const edit=page.getByRole('button',{name:'配音编辑',exact:true}),script=page.getByRole('button',{name:'剧本分析配音',exact:true}),source=page.locator('#script-source');
    for(const b of [edit,script]){await expect(b).toBeInViewport();expect((await b.boundingBox()).height).toBeGreaterThanOrEqual(48);}
    await script.focus();await page.keyboard.press('Enter');await expect(source).toBeFocused();
    await source.fill('甲：别关灯。乙：我在。');
    for(let i=0;i<12;i++){
      await edit.click();await expect(page.locator('#add-playhead')).toBeVisible();await expect(source).toBeHidden();
      await script.click();await expect(source).toHaveValue('甲：别关灯。乙：我在。');
    }
    await page.locator('#settings-open').click();await expect(page.locator('#settings-dialog')).toBeVisible();await page.keyboard.press('Escape');
    await expect(source).toBeVisible();await page.keyboard.press('Escape');await expect(edit).toHaveAttribute('aria-pressed','true');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    expect(await page.evaluate(()=>calls.some(x=>['scan','analyze','scriptAnalyze','scriptGenerate','generate','scriptFill','fill'].includes(x.method)))).toBe(false);
  });
}
async function press(page,selector){
  const button=page.locator(selector).first();
  await button.evaluate(el=>{for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;});
  await button.click({timeout:3500});
}
test('编辑工具逐项走查，模拟读写成功、取音状态、无样音、静音与恢复',async({page})=>{
  await setup(page);
  await page.evaluate(()=>{
    const old=ez.request;window.auditCalls=[];
    ez.request=async(m,p)=>{
      auditCalls.push({m,p});
      if(m==='voices')return [{id:'id',name:'测试音色'}];
      if(m==='mute'){
        testState.sessions[0].clips[0].muteSnapshot=p.muted?{enabled:true}:null;emitState();return [{clipId:'c'}];
      }
      if(m==='analyze'){testState.sessions[0].clips[0].status='ready';emitState();return {};}
      return old(m,p);
    };
  });
  await press(page,'#refresh-context');await press(page,'#output-open');
  await press(page,'[data-file]');await press(page,'[data-reset-row]');
  await press(page,'#pick-reference');await press(page,'#picker-import');
  await page.locator('#voice-more summary').evaluate(e=>e.parentElement.open=true);
  await page.locator('#provider').selectOption('volc');await press(page,'#refresh-voices');
  await press(page,'#clone-voice');await expect(page.locator('#simple-title')).toContainText('创建角色音色');await page.keyboard.press('Escape');
  await press(page,'#audition');await press(page,'#regenerate');
  await press(page,'#mute');await press(page,'#restore');
  await page.evaluate(()=>{testState.sessions[0].clips[0].status='pending';emitState();});
  await press(page,'#analyze');
  await page.evaluate(()=>{testState.jobs[0].status='running';emitState();});
  await press(page,'#cancel');
  const methods=await page.evaluate(()=>auditCalls.map(c=>c.m));
  for(const m of ['openOutputFolder','revealOutput','voices','generate','mute','analyze','cancel'])expect(methods).toContain(m);
});
test('剧本保存、读取音色失败、停止后重新生成、新剧本均有面板反馈',async({page})=>{
  await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const old=ez.request;let scene={id:'film',title:'门外',source:'甲：是谁？',rows:[{id:'r',speaker:'甲',text:'是谁？',direction:'迟疑',revision:0}],voices:[{speaker:'甲',voiceId:'EXAVITQu4vr4xnSDxMaL'}],revision:0},jobs=[];
    ez.request=async(m,p)=>{
      if(m==='scriptList')return [scene];if(m==='scriptOpen')return structuredClone(scene);
      if(m==='scriptJobs')return jobs;
      if(m==='scriptSave'){scene={...scene,...p,revision:scene.revision+1};return structuredClone(scene);}
      if(m==='scriptGenerate'){jobs=[{id:'j',rowId:'r',status:'running',revision:0}];return jobs;}
      if(m==='scriptStop'){jobs[0].status='cancelled';return {};}
      if(m==='voices')throw Error('音色库读取超时，可填写 Voice ID');
      return old(m,p);
    };
  });
  await press(page,'#script-open');await page.locator('#script-scenes').selectOption('film');
  await press(page,'#script-voices');await expect(page.locator('#script-status')).toContainText('超时');
  await page.locator('.line-director > summary').first().click();await page.locator('[data-field="direction"]').fill('压低声音');await press(page,'#script-save');await expect(page.locator('#script-status')).toContainText('已保存');
  await press(page,'#script-one');await press(page,'#script-stop');await expect(page.locator('#script-status')).toContainText('已停止');
  await press(page,'#script-one');await press(page,'#script-new');await expect(page.locator('#script-source')).toBeFocused();
  await page.locator('#script-scenes').selectOption('film');await expect(page.locator('[data-field="direction"]')).toHaveValue('压低声音');
});
test('设置变更、单句音频比较、表演试听、样音刷新与取消重命名',async({page})=>{
  await setup(page);
  await page.evaluate(()=>{
    const old=ez.request;
    ez.request=async(m,p)=>{
      if(m==='chooseOutputFolder'){testState.outputDirectory='/测试/新目录';return testState;}
      return old(m,p);
    };
    testState.sessions[0].rows[0].performance={name:'本句表演',file:'/test/perf.wav',duration:2};
    testState.credentials.fish=true;
    testState.roles=[{id:'role-a',name:'小禾',reference:{name:'参考',file:'/test/ref.wav',duration:2},options:{provider:'runninghub',model:'indextts2'}}];emitState();
  });
  await press(page,'#settings-open');await page.locator('[data-setting="storage"]').click();
  await press(page,'#choose-output');await expect(page.locator('.path-display')).toHaveText('/测试/新目录');await press(page,'#open-output');await press(page,'#reset-output');
  await page.locator('[data-setting="fish"]').click();page.once('dialog',d=>d.accept());await press(page,'#delete-key');
  expect(await page.evaluate(()=>calls.some(c=>c.method==='configure'&&c.p.keys?.fish==='__DELETE__'))).toBe(true);
  await page.keyboard.press('Escape');
  await press(page,'[data-performance-play]');await press(page,'[data-compare="r"]');
  await press(page,'#compare-sequence');await press(page,'#compare-switch');await page.keyboard.press('Escape');
  await press(page,'[data-role="role-a"]');await press(page,'#reference-play');
  await press(page,'#pick-reference');await press(page,'#picker-refresh');await page.keyboard.press('Escape');
  await press(page,'#library-open');await press(page,'[data-manage-rename="role-a"]');await press(page,'[data-manage-cancel]');await expect(page.locator('[data-manage-open="role-a"]')).toHaveText('小禾');
});
test('片段内分析、剧本试听和另存新版本触发对应操作',async({page})=>{
  await setup(page);
  await page.evaluate(()=>{
    const old=ez.request;const scene={id:'s1',revision:0,title:'声音测试',source:'甲：去吧。',voices:[{speaker:'甲',voiceId:'A'}],rows:[{id:'r',revision:0,text:'去吧。',speaker:'甲',direction:'释然'}]};
    ez.request=async(m,p)=>{
      if(m==='scriptList')return [scene];if(m==='scriptOpen')return structuredClone(scene);
      if(m==='scriptJobs')return [{id:'j2',rowId:'r',revision:0,voiceId:'A',status:'complete'}];
      if(m==='scriptGenerate'){window.newTake=p;return [{id:'new'}];}
      if(m==='analyze'){window.analyzed=p.sessionId;return {};}return old(m,p);
    };
    testState.sessions[0].rows=[];testState.sessions[0].clips[0].status='pending';emitState();
  });
  await press(page,'[data-analyze]');expect(await page.evaluate(()=>analyzed)).toBe('s');
  await press(page,'#script-open');await page.locator('#script-scenes').selectOption('s1');
  await press(page,'[data-play="j2"]');await press(page,'.take-more > summary');await press(page,'[data-new]');expect((await page.evaluate(()=>newTake)).force).toBe(true);
});
