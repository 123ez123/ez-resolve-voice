'use strict';
// 单独管理录音生命周期。主工作台只负责句子绑定，避免播放、弹窗与队列互相牵连。
window.createPerformanceRecorder=({request,onSaved})=>{
  const el=id=>document.getElementById(id),dialog=el('record-dialog');
  let target=null,afterSave=null,saveMethod='savePerformance',stream=null,recorder=null,context=null,animation=0,timer=0,blob=null,url='',generation=0,saving=false,starting=false;
  const message=text=>{el('record-message').textContent=text;};
  let previousBlob=null;
  function release(){
    clearInterval(timer);cancelAnimationFrame(animation);
    if(stream){for(const t of stream.getTracks()){t.onended=null;t.stop();}stream=null;}
    if(context){void context.close().catch(()=>{});context=null;}
    void request('endRecording').catch(()=>{});el('record-meter').value=0;
  }
  function discardPreview(){el('record-preview').pause();el('record-preview').removeAttribute('src');el('record-preview').hidden=true;if(url)URL.revokeObjectURL(url);url='';blob=null;el('record-save').disabled=true;}
  function showTake(take){
    discardPreview();blob=take;url=URL.createObjectURL(take);el('record-preview').src=url;
    el('record-start').textContent='重录';
  }
  function idle(){
    el('record-start').disabled=false;el('record-stop').disabled=true;el('record-device').disabled=false;dialog.classList.remove('recording');
    el('record-preview').hidden=!blob;el('record-save').disabled=!blob;el('record-previous').hidden=!previousBlob;
  }
  function stop(reason='录音已停止，可以试听或重录。'){
    if(!recorder)return;
    message(reason);el('record-stop').disabled=true;
    // 设备报错时可能已经 inactive，仍须释放麦克风，不能依赖 onstop 一定到达。
    if(recorder.state==='inactive'){release();idle();recorder=null;return;}
    recorder.stop();release();
  }
  function close(){
    if(saving){message('正在保存，请稍候。');return;}
    generation++;starting=false;if(recorder&&recorder.state!=='inactive')recorder.stop();recorder=null;release();previousBlob=null;discardPreview();target=null;dialog.close();
  }
  function requestClose(){
    if(saving){message('正在保存，请稍候。');return;}
    if(!recorder&&!blob){close();return;}
    stop('已停止录音。可保存到本句，或放弃这条录音。');
    el('record-discard').hidden=false;
    message('录音还未保存。可保存到本句，或放弃这条录音。');
    if(!el('record-save').disabled)el('record-save').focus();
  }
  el('record-discard').onclick=close;
  window.addEventListener('beforeunload',event=>{
    if(recorder||blob||saving){event.preventDefault();event.returnValue='';}
  });
  async function devices(){
    const own=generation,list=await navigator.mediaDevices.enumerateDevices();
    if(own!==generation||!dialog.open)return;
    const before=el('record-device').value;
    el('record-device').replaceChildren(new Option('系统默认麦克风',''));
    list.filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default').forEach((d,i)=>el('record-device').append(new Option(d.label||`麦克风 ${i+1}`,d.deviceId)));
    if([...el('record-device').options].some(o=>o.value===before))el('record-device').value=before;
  }
  async function start(){
    if(starting||saving||recorder)return;
    const own=++generation;starting=true;el('record-discard').hidden=true;el('record-start').disabled=true;el('record-device').disabled=true;
    // 重录只暂时收起旧录音；设备拒绝、断开或编码失败时仍可试听和保存原字节。
    el('record-preview').pause();el('record-preview').hidden=true;el('record-save').disabled=true;el('record-previous').hidden=true;
    try{
      if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('当前环境不支持录音，请从达芬奇脚本菜单打开新版插件');
      document.querySelectorAll('audio').forEach(a=>a.pause());message('正在连接麦克风…');
      await request('prepareRecording');if(own!==generation||!dialog.open){void request('endRecording').catch(()=>{});return;}
      const deviceId=el('record-device').value;
      const incoming=await navigator.mediaDevices.getUserMedia({audio:{...(deviceId?{deviceId:{exact:deviceId}}:{}),channelCount:1,echoCancellation:true,noiseSuppression:false,autoGainControl:false},video:false});
      // 用户可能在权限弹窗期间已取消；迟到的麦克风流必须立即关闭。
      if(own!==generation||!dialog.open){incoming.getTracks().forEach(t=>t.stop());return;}
      stream=incoming;void devices().catch(()=>{});
      const mime=['audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
      if(!mime)throw Error('没有可用的录音格式，请更新达芬奇');
      const chunks=[];let size=0,failed=false;recorder=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:128000});
      recorder.ondataavailable=e=>{if(own!==generation||!e.data.size)return;size+=e.data.size;if(size>16*1024*1024){failed=true;stop('录音过大，请分句重录。');return;}chunks.push(e.data);};
      recorder.onerror=()=>{failed=true;stop('录音设备异常，请重新选择麦克风。');};
      recorder.onstop=()=>{
        if(own!==generation)return;release();recorder=null;
        if(!failed&&chunks.length){previousBlob=blob;showTake(new Blob(chunks,{type:mime}));}
        else if(!failed)message(blob?'本次没有录到声音，已保留上一条。':'本次没有录到声音，请重录。');
        idle();
      };
      for(const t of stream.getAudioTracks())t.onended=()=>stop('麦克风已断开，已保留录到的部分，请试听检查。');
      context=new AudioContext();const analyser=context.createAnalyser();analyser.fftSize=256;context.createMediaStreamSource(stream).connect(analyser);const samples=new Uint8Array(analyser.fftSize);
      function meter(){if(own!==generation||!context)return;analyser.getByteTimeDomainData(samples);let peak=0;for(const n of samples)peak=Math.max(peak,Math.abs(n-128)/128);el('record-meter').value=peak;animation=requestAnimationFrame(meter);}
      recorder.start(250);meter();const began=performance.now();el('record-time').textContent='00:00';
      timer=setInterval(()=>{const seconds=Math.floor((performance.now()-began)/1000);el('record-time').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');if(seconds>=120)stop('已到 2 分钟上限，请试听后保存。');},200);
      el('record-stop').disabled=false;dialog.classList.add('recording');message('录音中 · 照着台词演一遍，停止后再试听。');
    }catch(e){if(own===generation){recorder=null;release();idle();message((({NotAllowedError:'麦克风权限未开启，请在系统设置允许后重试。',NotFoundError:'没有找到麦克风，请连接设备后重试。',NotReadableError:'麦克风无法读取，可能被其他软件占用。',OverconstrainedError:'所选麦克风已断开，请选择其他设备。'})[e.name]||e.message)+(blob?' 已保留上一条。':''));}}
    finally{if(own===generation)starting=false;}
  }
  el('record-start').onclick=()=>void start();el('record-stop').onclick=()=>stop();el('record-close').onclick=requestClose;
  dialog.addEventListener('close',()=>{el('record-discard').hidden=true;});
  el('record-previous').onclick=()=>{
    if(starting||recorder||saving||!previousBlob)return;
    const prior=previousBlob;previousBlob=null;showTake(prior);idle();message('已恢复上一条录音，可以试听或保存。');
  };
  dialog.addEventListener('cancel',e=>{e.preventDefault();requestClose();});
  el('record-save').onclick=async()=>{
    if(!blob||!target||saving)return;saving=true;el('record-save').disabled=true;el('record-start').disabled=true;message('正在保存到本机…');
    try{const done=afterSave||onSaved,record=await request(saveMethod,{...target,bytes:await blob.arrayBuffer(),mime:blob.type});saving=false;close();await done(record);}
    catch(e){saving=false;el('record-save').disabled=false;el('record-start').disabled=false;message(e.message);}
  };
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden)return;
    // 权限弹窗尚未返回时切到后台，也要作废本次启动；迟到的流由 start 关闭。
    if(starting&&!recorder){generation++;starting=false;release();idle();message('窗口已切到后台，请返回后重新开始录音。');}
    else stop('窗口已切到后台，已停止录音。');
  });
  window.addEventListener('pagehide',()=>{generation++;if(recorder?.state==='recording')recorder.stop();release();discardPreview();});
  return {open:async (row,options={})=>{
    if(dialog.open)return;afterSave=options.onSaved;saveMethod=options.saveMethod||'savePerformance';target=options.target||{sessionId:row.sessionId,rowId:row.id,revision:row.revision};generation++;discardPreview();idle();el('record-start').textContent='开始录音';el('record-time').textContent='00:00';el('record-text').textContent=row.kind==='performance'?'录下完整表演，可包含呼吸、咳嗽和停顿。':row.text;el('record-voice').textContent='角色音色：'+row.voiceLabel;message(options.hint||'仅保存本句表演，点击生成时才上传。');dialog.showModal();
    try{if(navigator.mediaDevices)await devices();}catch{message('点击开始录音后选择麦克风。');}
  }};
};
