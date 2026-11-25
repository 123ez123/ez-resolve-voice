const {test,expect}=require('./audit-fixture.cjs');
const {setup}=require('./fixtures.cjs');

test('两百句滚动期间打开和收起面板，空闲轮询保留行控件',async({page},info)=>{
  await page.setViewportSize({width:960,height:760});await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const base=ez.request;
    const rows=Array.from({length:200},(_,i)=>({id:'r'+i,speaker:'演员',text:'这是第'+i+'句对白。',revision:0}));
    const draft={id:'perf',title:'长场次',source:'',revision:1,voices:[{speaker:'演员',voiceId:'A'}],rows};
    const jobs=rows.map((row,i)=>({id:'j'+i,rowId:row.id,voiceId:'A',revision:0,status:'complete'}));
    window.pollCount=0;
    ez.request=async(method,p)=>{
      if(method==='scriptList')return [draft];
      if(method==='scriptOpen')return structuredClone(draft);
      if(method==='scriptJobs'){window.pollCount++;return structuredClone(jobs);}
      return base(method,p);
    };
  });
  await page.locator('#script-open').click();await page.locator('#script-scenes').selectOption('perf');
  await expect(page.locator('#script-ready')).toContainText('200 / 200');
  const report=await page.evaluate(async()=>{
    const list=document.querySelector('.script-dialogue'),row=document.querySelector('.script-line');
    const stableRow=list.querySelectorAll('.script-line')[1],first=stableRow.querySelector('[data-play]'),details=row.querySelector('.line-director');
    const frame=()=>new Promise(r=>requestAnimationFrame(r));
    let last=await frame();const intervals=[];
    for(let i=0;i<160;i++){
      if(i===10||i===22)details.open=!details.open;
      list.scrollTop=Math.min(i,160-i)*16;
      const now=await frame();intervals.push(now-last);last=now;
    }
    intervals.sort((a,b)=>a-b);
    return {median:intervals[80],p95:intervals[151],worst:intervals.at(-1),over34:intervals.filter(v=>v>34).length,
      stable:first===stableRow.querySelector('[data-play]'),polls:window.pollCount,scrolled:list.scrollTop,overflow:document.documentElement.scrollWidth>innerWidth};
  });
  console.log('长列表帧间隔 '+JSON.stringify(report));
  expect(report.stable).toBe(true);await expect.poll(()=>page.evaluate(()=>pollCount)).toBeGreaterThan(1);expect(report.scrolled).toBeGreaterThan(0);expect(report.overflow).toBe(false);
});

test('输入草稿重开保留，规范对白优先本机导入，分析仍可选择',async({page},info)=>{
  await page.setViewportSize({width:390,height:650});await setup(page,{openSession:false});
  await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{
    const base=ez.request;ez.request=(m,p)=>m==='scriptList'?Promise.resolve([]):base(m,p);
  }));
  await page.reload();
  await page.locator('#script-open').click();
  await page.locator('#script-source').fill('小齐：等一下。医生：我在。');
  await expect(page.getByRole('button',{name:'分析剧本',exact:true})).toHaveClass(/primary/);
  await page.locator('#script-source').fill('小齐：等一下。\n医生：我在。');
  await page.locator('#script-name').fill('诊室');
  await page.reload();await page.locator('#script-open').click();
  await expect(page.locator('#script-source')).toHaveValue('小齐：等一下。\n医生：我在。');
  await expect(page.locator('#script-name')).toHaveValue('诊室');
  const direct=page.getByRole('button',{name:'直接导入 2 句'});
  await expect(direct).toHaveClass(/primary/);await expect(direct).toBeInViewport({ratio:1});
  await expect(page.getByRole('button',{name:'用 AI 分析演法'})).toBeVisible();
  await page.screenshot({path:info.outputPath('narrow-draft.png')});
  await page.evaluate(()=>{
    const base=ez.request;
    ez.request=async(m,p)=>{
      if(m==='scriptAnalyze'){window.imported=p;return {id:'s',source:p.source,title:p.title,revision:0,voices:[],rows:[{id:'a',speaker:'小齐',text:'等一下。'}]};}
      if(m==='scriptList'||m==='scriptJobs')return [];
      return base(m,p);
    };
  });
  await direct.focus();await page.keyboard.press('Enter');
  await expect(page.locator('.script-line')).toHaveCount(1);
  expect(await page.evaluate(()=>imported.manual)).toBe(true);
  expect(await page.evaluate(()=>localStorage.getItem('ez-script-input'))).toBeNull();
});

test('减少动态效果时弹窗、按钮和忙碌伪元素即时响应，关闭后回到入口',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});await setup(page,{openSession:false});
  const settings=page.locator('#settings-open');
  await settings.focus();await page.keyboard.press('Enter');
  const modal=page.getByRole('dialog',{name:'工作室设置'});
  await expect(modal).toBeVisible();
  expect(await modal.evaluate(el=>[getComputedStyle(el).transitionDuration,getComputedStyle(el,'::backdrop').transitionDuration])).toEqual(['0s','0s']);
  expect(await page.locator('#test-key').evaluate(el=>{el.setAttribute('aria-busy','true');const name=getComputedStyle(el,'::after').animationName;el.removeAttribute('aria-busy');return name;})).toBe('none');
  await page.keyboard.press('Escape');await expect(modal).toBeHidden();await expect(settings).toBeFocused();
});

test('编辑区后台单句更新时保留另一句的键盘焦点和原控件',async({page})=>{
  await setup(page);const button=page.locator('[data-record="r2"]');await button.focus();
  const stable=await button.evaluate(el=>{
    testState.jobs[0].error='示例：需要重试';emitState();
    return el.isConnected&&document.activeElement===el;
  });
  expect(stable).toBe(true);
});

test('等候试听音频时可以再次停止，迟到的音频不会自动播放',async({page})=>{
  await setup(page,{openSession:false});
  await page.evaluate(()=>{
    const base=ez.request,scene={id:'s',title:'试听',revision:0,source:'',voices:[{speaker:'甲',voiceId:'A'}],rows:[{id:'r',speaker:'甲',text:'等。',revision:0}]};
    let resolveAudio;window.finishAudio=()=>resolveAudio('/test-audio/j.mp3');
    window.plays=0;HTMLMediaElement.prototype.play=async()=>{window.plays++;};
    ez.request=async(m,p)=>{
      if(m==='scriptList')return [scene];if(m==='scriptOpen')return scene;
      if(m==='scriptJobs')return [{id:'j',rowId:'r',voiceId:'A',status:'complete',revision:0}];
      if(m==='audio')return new Promise(resolve=>{resolveAudio=resolve;});return base(m,p);
    };
  });
  await page.locator('#script-open').click();await page.locator('#script-scenes').selectOption('s');
  const play=page.locator('[data-play="j"]');await play.click();await expect(play).toHaveText('停止试听');
  await play.click();await page.evaluate(()=>finishAudio());
  await expect(play).toHaveAttribute('aria-pressed','false');expect(await page.evaluate(()=>plays)).toBe(0);
});

test('已连接达芬奇且没有活动时间线时显示打开时间线的提示',async({page})=>{
  await setup(page,{openSession:false});
  await page.evaluate(()=>{const prior=ez.request;ez.request=(m,p)=>m==='context'?Promise.resolve({noTimeline:true}):prior(m,p);});
  await page.locator('#refresh-context').click();
  await expect(page.locator('#connection')).toHaveText('达芬奇已连接');
  await expect(page.locator('#timeline-name')).toHaveText('打开时间线后点刷新');
});

test('五百句滚动中有任务进度时保留其他行的试听图标',async({page})=>{
  await page.setViewportSize({width:1200,height:800});await setup(page);
  await page.evaluate(()=>{
    const s=testState.sessions[0],example=s.rows[0];
    s.rows=Array.from({length:500},(_,i)=>({...example,id:'l'+i,text:'第'+i+'句对白',offset:i*25}));
    testState.jobs=[];emitState();
  });
  const report=await page.evaluate(async()=>{
    const list=document.querySelector('#rows'),icon=list.querySelector('.listen svg path');
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    let previous=await frame();const samples=[],updates=[];
    for(let i=0;i<165;i++){
      list.scrollTop=i*24;
      if([45,85,125].includes(i)){
        const start=performance.now();
        testState.jobs.unshift({id:'j'+i,sessionId:'s',rowId:'l'+i,status:'running',revision:0,params:{provider:'eleven'}});
        emitState();updates.push(performance.now()-start);
      }
      const now=await frame();if(i>4)samples.push(now-previous);previous=now;
    }
    samples.sort((a,b)=>a-b);
    return {p50:samples[80],p95:samples[151],worst:samples.at(-1),updates,stable:icon.isConnected,scrolled:list.scrollTop};
  });
  console.log('时间线滚动与后台刷新 '+JSON.stringify(report));
  expect(report.stable).toBe(true);expect(report.scrolled).toBeGreaterThan(0);
});
