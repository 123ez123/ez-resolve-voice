const {app,BrowserWindow,ipcMain,dialog,safeStorage,protocol,net,shell,systemPreferences,screen}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {Vault,atomic}=require('./lib/store.cjs');
const {Media}=require('./lib/media.cjs');
const {Engine}=require('./lib/engine.cjs');
const {ResolveBridge}=require('./lib/resolve.cjs');
const {LuaClient}=require('./lib/lua-client.cjs');
const {MicrophoneGate}=require('./lib/microphone.cjs');
const {providerLink}=require('./lib/provider-links.cjs');
const {WorkspaceWindow}=require('./lib/workspace-window.cjs');
protocol.registerSchemesAsPrivileged([{scheme:'ez-audio',privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true}}]);
app.setName('EZ Voice');
app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','browser'));
let window,workflow,engine,luaClient,allowUnsavedExit=false;
function mayClose(){
  if(!engine?.storageError||allowUnsavedExit)return true;
  const options={type:'warning',title:'还有未保存的工作',message:'当前记录还没有写入磁盘',detail:'请先重试保存或导出恢复副本。直接退出可能丢失最近编辑和云任务号。',buttons:['返回保存','仍然退出'],defaultId:0,cancelId:0};
  const choice=window&&!window.isDestroyed()?dialog.showMessageBoxSync(window,options):dialog.showMessageBoxSync(options);
  allowUnsavedExit=choice===1;return allowUnsavedExit;
}
const primary=app.requestSingleInstanceLock();
if(!primary)app.quit();
app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.show();window.focus();}});
function binary(name){
  const file=path.join(__dirname,'runtime',process.platform==='win32'?name+'.exe':name);
  if(!fs.existsSync(file))throw Error('音频运行组件缺失，请重新运行一键安装器');return file;
}
if(primary)app.whenReady().then(async()=>{
  const dir=path.join(app.getPath('appData'),'EZ Voice');fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const vault=new Vault(dir,safeStorage);vault.importBootstrap();
  let bridge,connectionError;
  try{
    let resolve;
    const bridgeArg=process.argv.find(a=>a.startsWith('--ez-bridge='));
    if(bridgeArg){
      const bridgeDir=fs.realpathSync(bridgeArg.slice('--ez-bridge='.length));
      const root=path.join(dir,'ipc')+path.sep;
      if(!bridgeDir.startsWith(root))throw Error('脚本连接目录无效');
      luaClient=new LuaClient(bridgeDir,{onFailure:error=>engine?.storageFailed(error,'脚本连接记录保存失败，已暂停处理。请重试保存或导出副本，再从达芬奇脚本菜单重新打开。')});resolve=luaClient.root;
    }else{
      workflow=require('./WorkflowIntegration.node');
      if(!await workflow.InitializePromise('com.ez.voice'))throw Error('请从达芬奇脚本菜单重新打开');
      resolve=await workflow.GetResolvePromise();
    }
    if(!resolve)throw Error('未获取到达芬奇连接');
    bridge=new ResolveBridge(resolve,dir,binary('ffmpeg'));
  }catch(e){connectionError=e.message;fs.writeFileSync(path.join(dir,'connection-status.json'),JSON.stringify({time:new Date().toISOString(),error:connectionError}));}
  engine=new Engine({dir,vault,bridge,media:new Media(binary('ffmpeg'),binary('ffprobe')),defaultOutputDirectory:path.join(app.getPath('documents'),'EZ Voice','配音输出')});
  const uiURL=pathToFileURL(path.join(__dirname,'ui/index.html')).href;
  window=new BrowserWindow({title:'EZ Voice · 角色配音',width:420,height:Math.min(780,screen.getPrimaryDisplay().workArea.height),minWidth:360,minHeight:560,backgroundColor:'#111318',show:false,autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true}});
  const workspaceWindow=new WorkspaceWindow(window,screen);
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',(event,url)=>{if(url!==uiURL)event.preventDefault();});
  const microphone=new MicrophoneGate(window.webContents,uiURL);
  window.webContents.session.setPermissionCheckHandler((contents,permission,_origin,details)=>microphone.check(contents,permission,details));
  window.webContents.session.setPermissionRequestHandler((contents,permission,callback,details)=>callback(microphone.request(contents,permission,details)));
  window.webContents.on('did-start-navigation',()=>microphone.clear());
  window.webContents.on('render-process-gone',()=>microphone.clear());
  protocol.handle('ez-audio',request=>{
    const token=new URL(request.url).hostname,file=engine.audioFiles.get(token);
    if(!file)return new Response('Not found',{status:404});
    return net.fetch(pathToFileURL(file).href,{headers:request.headers});
  });
  const handlers={
    scriptStop:p=>engine.stopScript(p.id),
    scriptSetPortrait:p=>engine.scripts.setPortrait(p),
    scriptVoiceHistory:()=>engine.scripts.recentVoices(),
    scriptVoicePreview:p=>engine.providers.voicePreview(p.voiceId),
    scriptList:()=>engine.scripts.drafts.map(({id,title})=>({id,title})),
    scriptOpen:p=>engine.scripts.get(p.id),
    scriptAnalyze:p=>engine.scripts.analyze(p),
    scriptAudit:p=>engine.scripts.audit(p),
    scriptAccept:p=>engine.scripts.accept(p),
    scriptSave:p=>engine.scripts.save(p),
    scriptCapture:p=>engine.scripts.capture(p),scriptPerformanceMode:p=>engine.scripts.performanceMode(p),
    scriptAdopt:p=>engine.scripts.adopt(p),
    scriptRetake:p=>engine.scripts.retake(p),
    scriptFill:p=>engine.scripts.fill(p),
    scriptGenerate:p=>engine.generateScript(p),
    scriptSuggest:p=>engine.scripts.suggest(p),
    scriptTakeNotes:({id,jobId})=>{
      const job=engine.store.data.jobs.find(j=>j.id===jobId&&j.sessionId===id&&j.params.kind==='script');
      if(!job)throw Error('找不到此场录音');
      const p=job.params;return {outputFormat:p.outputFormat||'mp3_44100_128',sourceAudio:job.sourceAudio,taggedText:job.pauseEdit?'本地停顿调整 · 距句首 '+job.pauseEdit.frameOffset+' 帧，停顿增减 '+job.pauseEdit.delta+' 帧 · '+p.text:p.performanceId?'按本句实录表演 · '+p.text:p.taggedText||[p.cue,p.direction].filter(Boolean).map(t=>'['+t+'] ').join('')+p.text,score:p.score||null,tuning:p.tuning||null};
    },
    scriptJobs:p=>engine.store.data.jobs.filter(j=>j.sessionId===p.id&&j.params.kind==='script').map(({id,rowId,status,stage,error,submissionPending,revision,params,takeNumber})=>({id,rowId,status,stage,error,submissionPending,revision,takeNumber,performanceId:params.performanceId||'',text:params.text,speaker:params.speaker,voiceId:params.voiceId})),
    manageLibrary:p=>engine.manageLibrary(p),
    retryStorage:()=>engine.retryStorage(),
    exportRecovery:async()=>{
      const result=await dialog.showSaveDialog(window,{title:'导出当前工作台恢复副本',defaultPath:'EZ-Voice-恢复副本.json'});
      if(result.canceled)return {saved:false};
      atomic(result.filePath,engine.store.data);return {saved:true};
    },
    setWorkspaceExpanded:p=>workspaceWindow.setExpanded(p.expanded),
    prepareRecording:async()=>{
      if(process.platform==='darwin'&&!await systemPreferences.askForMediaAccess('microphone'))throw Error('麦克风权限未开启：在系统设置 → 隐私与安全性 → 麦克风中允许 Electron / 达芬奇，然后重开插件');
      microphone.arm();return {ready:true};
    },
    endRecording:()=>{microphone.clear();return {stopped:true};},
    savePerformance:p=>engine.savePerformance(p),setPerformance:p=>engine.setPerformance(p),
    openElevenVoices:async()=>{await shell.openExternal('https://elevenlabs.io/app/voice-library');return {opened:true};},
    openProviderKey:async p=>{await shell.openExternal(providerLink(p));return {opened:true};},
    state:()=>({...engine.state(),connectionError}),
    context:async()=>{
      try{return await engine.context();}
      catch(error){if(error.code==='NO_TIMELINE')return {noTimeline:true};throw error;}
    },timelines:()=>engine.timelines(),
    configure:p=>engine.configure(p),scan:p=>engine.scan(p),analyze:p=>engine.analyze(p),preparePerformance:p=>engine.preparePerformance(p),
    updateRow:p=>engine.updateRow(p),selectClip:p=>engine.selectClip(p),setClipVoice:p=>engine.setClipVoice(p),applyVoice:p=>engine.applyVoice(p),selectTake:p=>engine.selectTake(p),listReferences:p=>engine.listReferences(p),captureReference:p=>engine.captureReference(p),resumeJob:p=>engine.resumeJob(p),selectRows:p=>engine.selectRows(p),saveRole:p=>engine.saveRole(p),cloneRole:p=>engine.cloneRole(p),
    generate:p=>engine.generate(p),applyEmotion:p=>engine.applyEmotion(p),cancel:()=>engine.cancel(),translate:p=>engine.translate(p),fill:p=>engine.fill(p),mute:p=>engine.mute(p),
    voices:p=>engine.providers.voices(p.provider),testConnection:p=>engine.testConnection(p),
    audio:p=>'ez-audio://'+engine.audio(p),
    importReference:async p=>{
      let file=p?.file;
      if(!file){const result=await dialog.showOpenDialog(window,{title:'选择角色样音',properties:['openFile'],filters:[{name:'声音',extensions:['wav','mp3','m4a','flac','aif','aiff','ogg']}]});if(result.canceled)return null;file=result.filePaths[0];}
      return engine.importReference(file);
    },
    revealOutput:p=>{const file=engine.outputFile(p);shell.showItemInFolder(file);return {file};},
    revealPerformance:p=>{const file=engine.performanceFile(p);shell.showItemInFolder(file);return {file};},
    openOutputFolder:async()=>{const directory=engine.output.check(engine.output.directory());const error=await shell.openPath(directory);if(error)throw Error(error);return {directory};},
    chooseOutputFolder:async()=>{const selected=await dialog.showOpenDialog(window,{title:'选择声音输出目录',defaultPath:engine.output.directory(),properties:['openDirectory','createDirectory']});if(selected.canceled)return null;return engine.configure({outputDirectory:selected.filePaths[0]});},
    diagnostics:async()=>{
      const result=await dialog.showSaveDialog(window,{title:'导出诊断',defaultPath:'EZ-Voice-诊断.json'});if(result.canceled)return;
      const diagnostic={version:require('./package.json').version,platform:process.platform,arch:process.arch,connected:!!bridge,credentials:vault.status(),operation:engine.operation,jobs:engine.store.data.jobs.map(j=>({id:j.id,status:j.status,provider:j.params.provider,error:j.error,fillError:j.fillError,timing:j.timing})),connectionError};
      fs.writeFileSync(result.filePath,vault.redact(JSON.stringify(diagnostic,null,2)));return {saved:true};
    }
  };
  ipcMain.handle('ez:request',async(event,method,payload={})=>{
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||event.senderFrame?.url!==uiURL)throw Error('请求来源无效');
    if(!Object.hasOwn(handlers,method))throw Error('不支持的操作');
    try{return {ok:true,value:await handlers[method](payload)};}catch(e){const error=vault.redact(e.message);try{fs.appendFileSync(path.join(dir,'errors.log'),JSON.stringify({time:new Date().toISOString(),method,error})+'\n');}catch{}return {ok:false,error};}
  });
  engine.on('change',state=>{if(!window.isDestroyed())window.webContents.send('ez:state',state);});
  window.on('close',event=>{if(!mayClose())event.preventDefault();});
  window.webContents.on('will-prevent-unload',event=>{
    const discard=dialog.showMessageBoxSync(window,{type:'warning',message:'还有未保存的编辑或录音。',buttons:['返回保存','放弃并关闭'],defaultId:0,cancelId:0});
    if(discard===1)event.preventDefault();
  });
  window.once('ready-to-show',()=>window.show());window.loadURL(uiURL);
  if(workflow&&bridge)workflow.RegisterCallback('ResolveQuit',()=>app.quit());
}).catch(e=>{dialog.showErrorBox('EZ Voice 启动失败',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
app.on('before-quit',event=>{
  if(!mayClose()){event.preventDefault();return;}
});
app.on('will-quit',()=>{
  engine?.cancel(true);luaClient?.close();try{workflow?.CleanUp();}catch{}
});
