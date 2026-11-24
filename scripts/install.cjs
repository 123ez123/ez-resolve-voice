const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
function findElectron(root,depth=0){
  if(depth>4||!fs.existsSync(root))return null;
  for(const x of fs.readdirSync(root,{withFileTypes:true}))if(x.isFile()&&x.name.toLowerCase()==='electron.exe')return path.join(root,x.name);
  for(const x of fs.readdirSync(root,{withFileTypes:true}))if(x.isDirectory()){const found=findElectron(path.join(root,x.name),depth+1);if(found)return found;}
  return null;
}
function verifyPackage(source){
  const file=path.join(source,'checksums.json');if(!fs.existsSync(file))return;
  const manifest=JSON.parse(fs.readFileSync(file,'utf8'));
  for(const [relative,hash]of Object.entries(manifest)){
    const p=path.resolve(source,relative);if(!p.startsWith(path.resolve(source)+path.sep)||!/^[a-f0-9]{64}$/.test(hash))throw Error('安装包校验清单无效');
    if(!fs.existsSync(p)||crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')!==hash)throw Error('安装文件损坏：'+relative+'，请重新解压');
  }
}
function install({source=path.resolve(__dirname,'..'),platform=process.platform,base,sdk,scriptsDir,electron}={}){
  const mac=platform==='darwin';if(!mac&&platform!=='win32')throw Error('支持 macOS 与 Windows');
  base=base||(mac?'/Library/Application Support/Blackmagic Design/DaVinci Resolve':path.join(process.env.ProgramData||'C:\\ProgramData','Blackmagic Design','DaVinci Resolve','Support'));
  sdk=sdk||path.join(base,'Developer','Workflow Integrations','Examples','SamplePlugin','WorkflowIntegration.node');
  scriptsDir=scriptsDir||path.join(base,'Fusion','Scripts','Utility');
  if(!fs.existsSync(sdk))throw Error('没有找到达芬奇 Studio 开发组件，请先安装 DaVinci Resolve Studio 20.3.2 或更新版本。');
  verifyPackage(source);
  electron=electron||(mac?'/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/Applications/.hidden/Electron.app/Contents/MacOS/Electron':findElectron(path.join(process.env.ProgramFiles||'C:\\Program Files','Blackmagic Design','DaVinci Resolve')));
  if(!electron||!fs.existsSync(electron))throw Error('没有找到达芬奇内置 Electron 窗口组件。请检查 Studio 安装位置；自定义目录需使用 --electron 指定 Electron.exe。');
  const root=path.join(base,'Workflow Integration Plugins'),target=path.join(root,'com.ez.voice'),stage=path.join(root,'.ez-voice-stage-'+crypto.randomUUID());
  const files=['package.json','manifest.xml','main.cjs','preload.cjs','lib','ui','runtime'];
  for(const file of ['third-party','使用说明.txt'])if(fs.existsSync(path.join(source,file)))files.push(file);
  for(const file of files)if(!fs.existsSync(path.join(source,file)))throw Error('安装包缺少 '+file+'，请完整解压后重新运行');
  const runtime=path.join(source,'runtime');for(const name of ['ffmpeg','ffprobe'])if(!fs.existsSync(path.join(runtime,mac?name:name+'.exe')))throw Error('安装包缺少声音处理组件：'+name);
  // staging 完整写入后才替换旧版；任何一步失败都恢复旧插件与原脚本。
  fs.mkdirSync(root,{recursive:true});fs.mkdirSync(stage);
  const launcher=path.join(scriptsDir,'EZ Voice.lua'),oldLauncher=fs.existsSync(launcher)?fs.readFileSync(launcher):null;
  let backup,activated=false;
  try{
    for(const file of files)fs.cpSync(path.join(source,file),path.join(stage,file),{recursive:true,dereference:true});
    fs.copyFileSync(sdk,path.join(stage,'WorkflowIntegration.node'));
    fs.writeFileSync(path.join(stage,'host-config.json'),JSON.stringify({electron}));
    if(mac){for(const f of ['ffmpeg','ffprobe'])fs.chmodSync(path.join(stage,'runtime',f),0o755);}
    if(fs.existsSync(target)){const backups=path.join(base,'EZ Voice Backups');fs.mkdirSync(backups,{recursive:true});backup=path.join(backups,'com.ez.voice-'+Date.now());fs.renameSync(target,backup);}
    fs.renameSync(stage,target);activated=true;fs.mkdirSync(scriptsDir,{recursive:true});
    const lua=fs.readFileSync(path.join(source,'scripts','EZ Voice.lua'),'utf8');fs.writeFileSync(launcher,lua);
    return {target,launcher,backup,message:'安装完成。请在达芬奇「工作区 → 脚本 → EZ Voice」启动。首次安装后如菜单未更新，请保存工程并重启达芬奇。'};
  }catch(e){
    if(activated)fs.rmSync(target,{recursive:true,force:true});if(backup)fs.renameSync(backup,target);
    fs.rmSync(stage,{recursive:true,force:true});if(oldLauncher)fs.writeFileSync(launcher,oldLauncher);else if(fs.existsSync(launcher))fs.unlinkSync(launcher);
    throw e;
  }
}
if(require.main===module){try{const i=process.argv.indexOf('--electron');console.log(JSON.stringify(install({electron:i>=0?process.argv[i+1]:undefined}),null,2));}catch(e){
  if(process.platform==='win32'&&['EACCES','EPERM'].includes(e.code)&&!process.argv.includes('--elevated')){
    // 仅在系统安装目录拒绝写入时请求 Windows 管理员权限；不修改脚本执行策略。
    const q=s=>"'"+s.replaceAll("'","''")+"'",args='"'+__filename+'" --elevated';
    try{execFileSync('powershell.exe',['-NoProfile','-Command',`$p=Start-Process -FilePath ${q(process.execPath)} -ArgumentList ${q(args)} -Verb RunAs -Wait -PassThru; exit $p.ExitCode`],{stdio:'inherit'});}catch{process.exitCode=1;}
  }else{console.error('安装未完成：'+e.message);process.exitCode=1;}
}}
module.exports={install,verifyPackage,findElectron};
