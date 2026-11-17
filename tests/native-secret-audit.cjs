// 发布前本机检查：只输出是否匹配，不输出任何密钥、台词或音频内容。
const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {Vault}=require('../lib/store.cjs');app.setName('EZ Voice');app.setPath('userData',path.join(app.getPath('appData'),'EZ Voice','validation-browser'));
const root=path.resolve(__dirname,'..');
app.whenReady().then(()=>{
  const v=new Vault(path.join(app.getPath('appData'),'EZ Voice'),safeStorage),values=[...new Set(Object.keys(v.status()).map(k=>v.get(k)).filter(Boolean))];
  const source=execFileSync('git',['ls-files','-z'],{cwd:root}).toString().split('\0').filter(Boolean).map(f=>path.join(root,f));
  function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(x=>x.isDirectory()?walk(path.join(dir,x.name)):[path.join(dir,x.name)]);}
  const distribution=['macOS','Windows'].flatMap(p=>walk(path.join(root,'dist','EZ-Voice-'+require('../package.json').version+'-'+p)));
  const all=source.concat(distribution);let hits=0;for(const file of all){const data=fs.readFileSync(file);if(values.some(v=>data.includes(Buffer.from(v))))hits++;}
  const report={date:new Date().toISOString(),configuredSecrets:values.length,scannedFiles:all.length,credentialValueMatches:hits,ok:values.length>0&&hits===0};
  fs.writeFileSync(path.join(root,'artifacts/secret-audit.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));app.exit(report.ok?0:1);
}).catch(()=>{console.error('发布凭据检查未完成');app.exit(1);});
