const {test,expect}=require('./audit-fixture.cjs'),{setup}=require('./fixtures.cjs');
async function fakeMic(page){
  await page.addInitScript(()=>{
    window.micTracks=[];window.micRequests=0;
    navigator.mediaDevices.enumerateDevices=async()=>[{kind:'audioinput',deviceId:'test-mic',label:'测试麦克风'}];
    navigator.mediaDevices.getUserMedia=async constraints=>{
      window.micRequests++;window.micConstraints=constraints;
      const ac=new AudioContext(),osc=ac.createOscillator(),gain=ac.createGain(),out=ac.createMediaStreamDestination();osc.frequency.value=440;gain.gain.value=.2;osc.connect(gain).connect(out);osc.start();await ac.resume();
      const track=out.stream.getAudioTracks()[0],stop=track.stop.bind(track);track.stop=()=>{stop();osc.stop();void ac.close();};window.micTracks.push(track);
      if(window.delayMic)await new Promise(r=>window.releaseMic=r);return out.stream;
    };
  });
}
test('重录遇到麦克风故障后仍可试听并保存上一条原始录音',async({page})=>{
  await page.addInitScript(()=>{
    const create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=blob=>{window.previewBlob=blob;return create(blob);};
  });
  await fakeMic(page);await setup(page);await reveal(page,'[data-record="r"]');
  await page.locator('[data-record="r"]').click();
  await page.locator('#record-start').click();
  await expect(page.locator('#record-time')).toHaveText('00:01');
  await page.locator('#record-stop').click();
  const player=page.locator('#record-preview');
  await expect(player).toBeVisible();
  const original=await page.evaluate(async()=>Array.from(new Uint8Array(await previewBlob.arrayBuffer())));
  await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('busy','NotReadableError');};});
  await page.locator('#record-start').click();
  await expect(page.locator('#record-message')).toContainText('麦克风无法读取');
  await expect(player).toBeVisible();
  await page.locator('#record-save').click();
  await expect(page.locator('#record-dialog')).not.toBeVisible();
  expect(await page.evaluate(()=>Array.from(recordedBytes))).toEqual(original);
});
test('逐句真实 MediaRecorder 录制、试听、重录、保存；原词与角色库保持独立',async({page})=>{
  await fakeMic(page);await setup(page);await reveal(page,'#provider');await page.locator('#provider').selectOption('volc');await reveal(page,'[data-record="r"]');await page.locator('[data-record="r"]').click();expect(await page.evaluate(()=>micRequests)).toBe(0);
  await page.locator('#record-device').selectOption('test-mic');await page.locator('#record-start').click();await expect(page.locator('#record-stop')).toBeEnabled();
  await expect(page.locator('#record-time')).toHaveText('00:01');await page.locator('#record-stop').click();await expect(page.locator('#record-save')).toBeEnabled();await expect(page.locator('#record-preview')).toBeVisible();
  expect(await page.evaluate(()=>micTracks.every(t=>t.readyState==='ended'))).toBe(true);expect(await page.evaluate(()=>micConstraints.video)).toBe(false);
  await page.locator('#record-start').click();await expect(page.locator('#record-stop')).toBeEnabled();await expect(page.locator('#record-time')).toHaveText('00:01');await page.locator('#record-stop').click();await expect(page.locator('#record-save')).toBeEnabled();await page.locator('#record-save').click();
  await expect(page.locator('#record-dialog')).not.toBeVisible();await expect(page.locator('[data-row="r"] .performance-line')).toContainText('表演');await expect(page.locator('[data-row="r2"] .performance-line')).toHaveCount(0);
  const data=await page.evaluate(()=>({bytes:recordedBytes.length,calls:calls.filter(x=>x.method==='savePerformance').length,roles:testState.roles.length,source:testState.sessions[0].rows[0].originalText}));expect(data.bytes).toBeGreaterThan(1000);expect(data.calls).toBe(1);expect(data.roles).toBe(0);expect(data.source).toBe('原台词');
  await page.locator('[data-performance-file="r"]').click();expect(await page.evaluate(()=>calls.filter(x=>x.method==='revealPerformance').at(-1).p)).toEqual({sessionId:'s',rowId:'r'});
  await page.locator('[data-performance-original="r"]').click();await expect(page.locator('[data-row="r"] .row-voice-label')).toContainText('原句音色');await page.locator('[data-performance-enabled="r"]').uncheck();expect(await page.evaluate(()=>testState.sessions[0].rows[0].performance.enabled)).toBe(false);
});
test('权限未允许或取消等待时不保存；迟到的麦克风流及时释放',async({page})=>{
  await fakeMic(page);await setup(page);await page.evaluate(()=>window.denyRecording=true);await reveal(page,'[data-record="r"]');await page.locator('[data-record="r"]').click();await page.locator('#record-start').click();await expect(page.locator('#record-message')).toContainText('权限');await expect(page.locator('#record-start')).toBeEnabled();expect(await page.evaluate(()=>micRequests)).toBe(0);
  await page.evaluate(()=>{window.denyRecording=false;window.delayMic=true;});await page.locator('#record-start').click();await expect.poll(()=>page.evaluate(()=>micRequests)).toBe(1);await page.locator('#record-close').click();await page.evaluate(()=>releaseMic());await expect.poll(()=>page.evaluate(()=>micTracks.every(t=>t.readyState==='ended'))).toBe(true);expect(await page.evaluate(()=>calls.filter(x=>x.method==='savePerformance').length)).toBe(0);
});
test('保存失败保留录音供重试，关闭停止设备，其他弹窗不影响录音数据',async({page})=>{
  await fakeMic(page);await setup(page);await reveal(page,'[data-record="r"]');await page.locator('[data-record="r"]').click();await page.locator('#record-start').click();await expect(page.locator('#record-time')).toHaveText('00:01');await page.locator('#record-stop').click();await expect(page.locator('#record-save')).toBeEnabled();
  await page.evaluate(()=>window.failRecordingSave=true);await page.locator('#record-save').click();await expect(page.locator('#record-message')).toContainText('可重试保存');await expect(page.locator('#record-preview')).toBeVisible();await page.evaluate(()=>window.failRecordingSave=false);await page.locator('#record-save').click();await expect(page.locator('#record-dialog')).not.toBeVisible();
  await reveal(page,'[data-record="r2"]');await page.locator('[data-record="r2"]').click();await page.locator('#record-start').click();await expect(page.locator('#record-stop')).toBeEnabled();await page.keyboard.press('Escape');await expect(page.locator('#record-discard')).toBeVisible();await expect(page.locator('#record-dialog')).toBeVisible();await page.locator('#record-discard').click();await expect(page.locator('#record-dialog')).not.toBeVisible();expect(await page.evaluate(()=>micTracks.every(t=>t.readyState==='ended'))).toBe(true);expect(await page.evaluate(()=>testState.sessions[0].rows[1].performance)).toBeUndefined();
});
test('七家设置都有小密钥入口，地区按未保存的选择跳转，不发送草稿密钥',async({page})=>{
  await setup(page);await page.locator('#settings-open').click();
  for(const provider of ['runninghub','asr','translation','volc','minimax','fish','eleven']){await page.locator(`[data-setting="${provider}"]`).click();await page.locator('#api-key-input').fill('local-unsaved-example');if(provider==='runninghub')await page.locator('#runninghub-site').selectOption('international');if(provider==='minimax')await page.locator('#minimax-region').selectOption('cn');await page.getByRole('button',{name:'获取密钥',exact:true}).click();await expect(page.locator('#api-key-input')).toHaveValue('local-unsaved-example');}
  const calls=await page.evaluate(()=>window.calls.filter(x=>x.method==='openProviderKey'));expect(calls).toHaveLength(7);expect(calls[0].p.site).toBe('international');expect(calls[4].p.region).toBe('cn');expect(JSON.stringify(calls)).not.toContain('local-unsaved-example');expect(await page.evaluate(()=>window.calls.some(x=>x.method==='configure'))).toBe(false);
});
test('火山情绪入口区分文字提示与复刻样音，不声称能跟随另一份表演',async({page})=>{
  await setup(page);await reveal(page,'#provider');await page.locator('#provider').selectOption('volc');await page.locator('#emotion-help').click();await expect(page.locator('#instruction')).toBeFocused();await page.locator('#instruction').fill('压抑的愤怒');await page.locator('#resource').selectOption('seed-icl-2.0');await expect(page.locator('#fidelity-field')).toBeVisible();await expect(page.locator('#instruction-field')).not.toBeVisible();await page.locator('#tone-fidelity').selectOption('true');await reveal(page,'#provider');await page.locator('#provider').selectOption('minimax');await reveal(page,'#provider');await page.locator('#provider').selectOption('volc');await expect(page.locator('#instruction-field')).not.toBeVisible();await expect(page.locator('#fidelity-field')).toBeVisible();await page.locator('[data-generate="r"]').click();
  const p=await page.evaluate(()=>calls.find(x=>x.method==='generate').p.options);expect(p.toneFidelity).toBe(true);expect(p.instruction).toBe('');expect(p.preserveEmotion).toBe(false);
});

test('等待麦克风时切到后台会作废启动，返回后可重新录制',async({page})=>{
  await fakeMic(page);await setup(page);await page.evaluate(()=>window.delayMic=true);await reveal(page,'[data-record="r"]');await page.locator('[data-record="r"]').click();await page.locator('#record-start').click();await expect.poll(()=>page.evaluate(()=>micRequests)).toBe(1);
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));releaseMic();});
  await expect.poll(()=>page.evaluate(()=>micTracks.every(t=>t.readyState==='ended'))).toBe(true);await expect(page.locator('#record-start')).toBeEnabled();await expect(page.locator('#record-save')).toBeDisabled();
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});window.delayMic=false;});await page.locator('#record-start').click();await expect(page.locator('#record-stop')).toBeEnabled();await page.locator('#record-close').click();expect(await page.evaluate(()=>micTracks.every(t=>t.readyState==='ended'))).toBe(true);
});

// 从可见折叠入口进入低频功能，保留原有功能断言。
async function reveal(page,selector){const target=page.locator(selector);const ancestors=target.locator('xpath=ancestor::details');for(let i=0;i<await ancestors.count();i++){const d=ancestors.nth(i);if(!await d.evaluate(el=>el.open))await d.locator(':scope > summary').click();}}
