// 审计只收集控件 ID、操作类型和浏览器异常，不记录输入框、角色名、密钥或台词。
const framework=require('@playwright/test');
if(!process.env.EZ_BUTTON_AUDIT)module.exports=framework;
else{
  const fs=require('node:fs'),path=require('node:path');
  const test=framework.test.extend({page:async({page},use,info)=>{
    const clicked=new Set(),rendered=new Set(),errors=[];
    await page.exposeBinding('__ezAuditControl',(_,id)=>clicked.add(id));
    await page.exposeBinding('__ezAuditRendered',(_,ids)=>{for(const id of ids)rendered.add(id);});
    await page.addInitScript(()=>{
      const key=b=>b.id||b.getAttributeNames().filter(n=>n.startsWith('data-')).sort().join('+')||(b.form?.method==='dialog'?'关闭弹窗':'未命名按钮');
      const seen=new Set();
      const watch=new MutationObserver(mutations=>{
        const found=[];
        for(const mutation of mutations)for(const node of mutation.addedNodes){
          if(node.nodeType!==1)continue;
          for(const b of (node.matches('button')?[node]:node.querySelectorAll('button'))){
            const id=key(b);if(!seen.has(id)){seen.add(id);found.push(id);}
          }
        }
        if(found.length)void window.__ezAuditRendered(found);
      });watch.observe(document,{childList:true,subtree:true});
      document.addEventListener('click',event=>{
        const b=event.target.closest('button');if(!b)return;
        void window.__ezAuditControl(key(b));
      },true);
    });
    page.on('pageerror',e=>errors.push(e.name+': '+e.message));
    try{await use(page);}finally{
      const folder=path.resolve(__dirname,'../../artifacts/button-audit');fs.mkdirSync(folder,{recursive:true});
      fs.writeFileSync(path.join(folder,info.testId+'-'+info.repeatEachIndex+'.json'),JSON.stringify({clicks:[...clicked].sort(),rendered:[...rendered].sort(),errorCount:errors.length}));
      framework.expect(errors,'窗口中出现未捕获的脚本异常').toEqual([]);
    }
  }});
  module.exports={...framework,test};
}
