const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');let count=0;
for(const folder of ['lib','ui','scripts','tests','tests/ui','.'])for(const name of fs.readdirSync(path.join(root,folder))){if(!/\.(cjs|js)$/.test(name))continue;execFileSync(process.execPath,['--check',path.join(root,folder,name)]);count++;}
console.log(`${count} 个 JavaScript 文件语法检查通过。`);
