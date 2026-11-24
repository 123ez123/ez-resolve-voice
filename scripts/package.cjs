// 只收集明确列出的交付文件；凭据、测试录音、开发依赖都不会进入安装包。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),version=require('../package.json').version,dist=path.join(root,'dist');fs.mkdirSync(dist,{recursive:true});
function copy(from,to){fs.mkdirSync(path.dirname(to),{recursive:true});fs.cpSync(from,to,{recursive:true});}
function files(dir,base=dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(x=>x.isDirectory()?files(path.join(dir,x.name),base):[path.relative(base,path.join(dir,x.name))]);}
const targets=process.argv.length>2 ? process.argv.slice(2) : ['macOS','Windows'];
if(targets.some(target=>!['macOS','Windows'].includes(target)))throw Error('打包平台应为 macOS 或 Windows');
for(const target of targets){
  const name=`EZ-Voice-${version}-${target}`,stage=path.join(dist,name);fs.rmSync(stage,{recursive:true,force:true});fs.mkdirSync(stage);
  for(const f of ['manifest.xml','main.cjs','preload.cjs','lib','ui','使用说明.txt','验证记录.txt'])copy(path.join(root,f),path.join(stage,f));
  fs.writeFileSync(path.join(stage,'package.json'),JSON.stringify({name:'ez-resolve-voice',version,main:'main.cjs',private:true},null,2));
  for(const f of ['install.cjs','EZ Voice.lua'])copy(path.join(root,'scripts',f),path.join(stage,'scripts',f));
  const mac=target==='macOS';copy(path.join(root,mac?'安装 EZ Voice.command':'安装 EZ Voice.cmd'),path.join(stage,mac?'安装 EZ Voice.command':'安装 EZ Voice.cmd'));
  for(const f of ['node','ffmpeg','ffprobe'])copy(path.join(root,mac?'runtime':'build/win-x64',f+(mac?'':'.exe')),path.join(stage,'runtime',f+(mac?'':'.exe')));
  if(mac){for(const f of ['node','ffmpeg','ffprobe'])fs.chmodSync(path.join(stage,'runtime',f),0o755);fs.chmodSync(path.join(stage,'安装 EZ Voice.command'),0o755);}
  copy(path.join(root,'build',mac?'mac-arm64':'win-x64','Node-LICENSE.txt'),path.join(stage,'third-party','Node-LICENSE.txt'));
  copy(path.join(root,'build/vendor/clean/ffmpeg-9.0.2/COPYING.LGPLv2.1'),path.join(stage,'third-party','FFmpeg-LICENSE.txt'));
  copy(path.join(root,'build/vendor/ffmpeg-9.0.2.tar.xz'),path.join(stage,'third-party','ffmpeg-9.0.2.tar.xz'));
  copy(path.join(root,'scripts/build-audio-runtime.sh'),path.join(stage,'third-party','build-audio-runtime.sh'));
  copy(path.join(root,'第三方组件.txt'),path.join(stage,'third-party','第三方组件.txt'));
  fs.writeFileSync(path.join(stage,'checksums.json'),JSON.stringify(Object.fromEntries(files(stage).map(f=>[f.split(path.sep).join('/'),crypto.createHash('sha256').update(fs.readFileSync(path.join(stage,f))).digest('hex')])),null,2));
  const archive=path.join(dist,name+'.zip');fs.rmSync(archive,{force:true});
  // 标准 ZIP UTF-8 标志让 Windows 解压器也能识别中文一键安装文件名。Python 只用于开发机打包。
  const python=process.env.PYTHON || (process.platform==='win32'?'python':'python3');
  execFileSync(python,['-m','zipfile','-c',archive,name],{cwd:dist});
  const sha=crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');fs.writeFileSync(archive+'.sha256',sha+'  '+path.basename(archive)+'\n');
  console.log(JSON.stringify({platform:target,archive,MB:Math.round(fs.statSync(archive).size/1048576),sha256:sha}));
}
