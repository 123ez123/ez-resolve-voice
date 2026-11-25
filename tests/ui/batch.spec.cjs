const {test,expect}=require('./audit-fixture.cjs');
// 隔离的界面测试替身：验证用户操作传给后台的范围，不调用云 API。
async function setup(page,count=6){await page.addInitScript(({count})=>{
  const binding={id:'clip',timelineId:'t1',timelineName:'第一场',start:90000,end:90100,fps:{n:25,d:1},trackIndex:1};
  const rows=Array.from({length:count},(_,i)=>({id:'r'+i,binding:{...binding,timelineId:i%2?'t2':'t1',timelineName:i%2?'第二场':'第一场',start:90000+125*i,end:90100+125*i},offset:0,frames:100,text:'第'+i+'句角色台词',originalText:'第'+i+'句角色台词',revision:0,selected:true,overrides:{}}));
  const state={sessions:[{id:'s',name:'批量测试',context:{timeline:'第一场'},filter:{timelineIds:['t1','t2']},clips:rows.map(r=>({id:r.id,binding:r.binding,status:'ready'})),rows}],jobs:[{id:'j0',rowId:'r0',status:'complete',revision:0,duration:3,frames:75},{id:'j1',rowId:'r1',status:'failed',revision:0,error:'模拟平台失败'}],roles:[],credentials:{volc:true},settings:{},catalog:{}};
  window.calls=[];let listener=()=>{};
  window.ez={onState:fn=>listener=fn,request:async(method,p)=>{window.calls.push({method,p});
    if(method==='state')return state;
 if(method==='setWorkspaceExpanded')return {expanded:p.expanded};
    if(method==='context')return {project:'测试',projectId:'p',timeline:'第一场',timelineId:'t1',timecode:'01:00:00:00',tracks:[{index:1,name:'角色A',count},{index:2,name:'角色B',count:0}]};
    if(method==='timelines')return [{id:'t1',name:'第一场',audioTracks:2,current:true},{id:'t2',name:'第二场',audioTracks:2}];
    if(method==='voices')return [{id:'zh_female_vv_uranus_bigtts',name:'Vivi'}];
    if(method==='selectRows'){for(const r of rows)if(p.rowIds.includes(r.id))r.selected=p.selected;listener(state);return {count:p.rowIds.length};}
    if(method==='updateRow'){Object.assign(rows.find(r=>r.id===p.rowId),p);listener(state);return {};}
    if(method==='scan')return state.sessions[0];
    if(method==='saveRole'){const role={id:'saved',name:p.name,options:p.options};state.roles=[role];listener(state);return role;}
    if(method==='generate')return [];
    if(method==='fill')return p.jobIds.map(id=>({id,ok:true}));
    throw Error('未模拟 '+method);
  }};
},{count});await page.goto('/');await page.locator('.history summary').click();await page.locator('[data-session="s"]').click();await page.locator('.history summary').click();await expect(page.locator('.sentence')).toHaveCount(count);}
test('多时间线、全部轨道、蓝色筛选准确传入批量读取',async({page})=>{await setup(page);await reveal(page,'#timelines-open');await page.locator('#timelines-open').click();await page.locator('[data-timeline-id="t2"]').check();await page.locator('#simple-submit').click();await expect(page.locator('#timelines-open')).toHaveText('2 条时间线');await reveal(page,'#track');await page.locator('#track').selectOption('');await reveal(page,'#color-filter');await page.locator('#color-filter').selectOption('Blue');await reveal(page,'#scan');await page.locator('#scan').click();const call=await page.evaluate(()=>calls.find(x=>x.method==='scan'));expect(call.p).toEqual({mode:'track',timelineIds:['t1','t2'],color:'Blue',trackIndex:undefined});await expect(page.locator('.timeline-lane')).toHaveCount(2);await expect(page.locator('.timeline-chip')).toHaveCount(6);});
test('500 句全选只有一次批量请求，空选择不能生成',async({page})=>{await setup(page,500);await page.locator('#select-all').uncheck();await expect(page.locator('#generate')).toBeDisabled();expect(await page.evaluate(()=>calls.filter(x=>x.method==='selectRows').length)).toBe(1);await page.locator('#select-all').check();await page.locator('#generate').click();const call=await page.evaluate(()=>calls.find(x=>x.method==='generate'));expect(call.p.rowIds).toHaveLength(500);});
test('失败重试只提交失败项，回填只提交已完成项',async({page})=>{await setup(page);await reveal(page,'#retry-failed');await page.locator('#retry-failed').click();const retry=await page.evaluate(()=>calls.find(x=>x.method==='generate'));expect(retry.p.rowIds).toEqual(['r1']);await page.locator('#fill').click();const fill=await page.evaluate(()=>calls.find(x=>x.method==='fill'));expect(fill.p.jobIds).toEqual(['j0']);});
test('无时间线选中时保留弹窗并给出提示',async({page})=>{await setup(page);await reveal(page,'#timelines-open');await page.locator('#timelines-open').click();await page.locator('[data-timeline-id="t1"]').uncheck();await page.locator('#simple-submit').click();await expect(page.locator('#simple-dialog')).toBeVisible();await expect(page.locator('#simple-dialog [role=alert]')).toContainText('至少选择');});

test('保存中文角色后声音卡和角色库立即同步名称',async({page})=>{await setup(page);await page.locator('#voice-more summary').click();await page.locator('#save-role').click();await page.locator('#role-name-input').fill('林舟 · 青年');await page.locator('#simple-submit').click();await expect(page.locator('#voice-name')).toHaveText('林舟 · 青年');await expect(page.locator('#role-list')).toContainText('林舟 · 青年');});

test('直接选蓝色即可按颜色整轨导入，无需先切换范围',async({page})=>{await setup(page);await reveal(page,'#color-filter');await page.locator('#color-filter').selectOption('Blue');await expect(page.locator('#scan')).toHaveText('按颜色导入');await reveal(page,'#scan');await page.locator('#scan').click();const call=await page.evaluate(()=>calls.find(x=>x.method==='scan'));expect(call.p.mode).toBe('track');expect(call.p.color).toBe('Blue');await expect(page.locator('[data-mode="track"]')).toHaveClass('active');});

// 从可见折叠入口进入低频功能，保留原有功能断言。
async function reveal(page,selector){const target=page.locator(selector);const ancestors=target.locator('xpath=ancestor::details');for(let i=0;i<await ancestors.count();i++){const d=ancestors.nth(i);if(!await d.evaluate(el=>el.open))await d.locator(':scope > summary').click();}}
