// 使用 Chromium 的合成麦克风验证 Electron 权限、真实录音编码、IPC 和随包解码器。
// 不读取用户的物理麦克风，不上传音频；硬件体验另列验收项。
const {app,BrowserWindow,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const {Engine}=require('../lib/engine.cjs'),{Media}=require('../lib/media.cjs'),{MicrophoneGate}=require('../lib/microphone.cjs');
const root=path.resolve(__dirname,'..'),dir=path.join(app.getPath('appData'),'EZ Voice','validation','native-recorder-'+Date.now());
app.setPath('userData',path.join(dir,'browser'));app.commandLine.appendSwitch('use-fake-device-for-media-stream');
let win;const report={syntheticMicrophone:true,events:[]};
app.whenReady().then(async()=>{
 const media=new Media(path.join(root,'runtime/ffmpeg'),path.join(root,'runtime/ffprobe')),e=new Engine({dir,vault:{status:()=>({}),redact:String},media});
 const row={id:'r',clipId:'c',text:'录音测试',originalText:'录音测试',revision:0,frames:75,offset:0,selected:true,overrides:{},binding:{start:90000,end:90075,fps:{n:25,d:1},trackIndex:1,name:'录音测试'}};
 e.store.data.sessions=[{id:'s',name:'本机录音验证',context:{project:'测试',timeline:'测试'},clips:[{id:'c',status:'ready',binding:row.binding}],rows:[row]}];e.changed();
 const url=pathToFileURL(path.join(root,'ui/index.html')).href;
 win=new BrowserWindow({show:false,width:1380,height:900,webPreferences:{preload:path.join(root,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});const gate=new MicrophoneGate(win.webContents,url);
 win.webContents.session.setPermissionCheckHandler((wc,p,_origin,d)=>{const allowed=gate.check(wc,p,d);report.events.push({type:'check',permission:p,mediaType:d?.mediaType,allowed});return allowed;});
 win.webContents.session.setPermissionRequestHandler((wc,p,cb,d)=>{const allowed=gate.request(wc,p,d);report.events.push({type:'request',permission:p,mediaTypes:d?.mediaTypes,isMainFrame:d?.isMainFrame,allowed});cb(allowed);});
 ipcMain.handle('ez:request',async(_evt,method,p)=>{try{
  let value;if(method==='state')value=e.state();else if(method==='context')value={project:'测试',timeline:'测试',tracks:[]};else if(method==='prepareRecording'){gate.arm();value={ready:true};}else if(method==='endRecording'){gate.clear();value={};}else if(method==='savePerformance')value=await e.savePerformance(p);else throw Error(method);
  return {ok:true,value};
 }catch(err){return {ok:false,error:err.message};}});
 e.on('change',s=>win.webContents.send('ez:state',s));await win.loadURL(url);
 const js=source=>win.webContents.executeJavaScript(source,true);
 async function until(source){for(let i=0;i<60;i++){if(await js(source))return;await new Promise(r=>setTimeout(r,150));}throw Error('界面等待超时：'+await js("document.querySelector('#record-message').textContent"));}
 await until("!!document.querySelector('[data-record]')");await js("document.querySelector('[data-record]').click()");await until("document.querySelector('#record-dialog').open");await js("document.querySelector('#record-start').click()");await until("!document.querySelector('#record-stop').disabled");
 await new Promise(r=>setTimeout(r,1700));await js("document.querySelector('#record-stop').click()");await until("!document.querySelector('#record-save').disabled");await js("document.querySelector('#record-save').click()");await until("!document.querySelector('#record-dialog').open");
 assert.ok(row.performance?.file);report.audio=await media.probe(row.performance.file);assert.ok(report.audio.duration>1);assert.equal(report.audio.sampleRate,48000);assert.equal(report.audio.channels,1);assert.equal(e.store.data.roles.length,0);
 const restarted=new Engine({dir,vault:{status:()=>({}),redact:String},media});assert.equal(restarted.row('s','r').performance.id,row.performance.id);
 report.permissionAfterStop=await js("navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return 'allowed'},()=> 'denied')");assert.equal(report.permissionAfterStop,'denied');report.ok=true;
}).catch(e=>{report.ok=false;report.error=e.message;}).finally(()=>{fs.mkdirSync(path.join(root,'artifacts/performance-04'),{recursive:true});fs.writeFileSync(path.join(root,'artifacts/performance-04/native-recorder.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));win?.destroy();app.exit(report.ok?0:1);});
