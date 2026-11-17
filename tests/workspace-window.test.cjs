const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {WorkspaceWindow}=require('../lib/workspace-window.cjs');
function fixture(area={x:0,y:28,width:1512,height:930}){
 const w=new EventEmitter();Object.assign(w,{bounds:{x:900,y:80,width:420,height:780},isDestroyed:()=>false,isMaximized:()=>false,isFullScreen:()=>false,getBounds:()=>({...w.bounds}),getNormalBounds:()=>({...w.bounds}),setMinimumSize:(width,height)=>{w.minimum=[width,height];},setBounds:b=>{w.bounds={...b};}});
 return {w,layout:new WorkspaceWindow(w,{getDisplayMatching:()=>({workArea:area})})};
}
test('真实尺寸规划：420 窄窗展开宽窗，再收起，并记住用户手动调整的尺寸',async()=>{
 const {w,layout}=fixture();await layout.setExpanded(true);assert.equal(w.bounds.width,1380);assert.deepEqual(w.minimum,[900,640]);assert.ok(w.bounds.x+w.bounds.width<=1512);
 w.bounds.width=1100;w.bounds.height=700;await layout.setExpanded(false);assert.equal(w.bounds.width,420);assert.deepEqual(w.minimum,[360,560]);
 await layout.setExpanded(true);assert.equal(w.bounds.width,1100);assert.equal(w.bounds.height,700);
});
test('小屏和负坐标副屏不越界；重复请求不改变已经调整好的宽度',async()=>{
 const area={x:-1280,y:0,width:1280,height:720},{w,layout}=fixture(area);w.bounds.x=-400;await layout.setExpanded(true);
 assert.equal(w.bounds.x,-1280);assert.equal(w.bounds.width,1280);assert.equal(w.bounds.height,720);
 w.bounds.width=1000;await layout.setExpanded(true);assert.equal(w.bounds.width,1000);
});
test('退出全屏后才收起；非法状态不改变窗口',async()=>{
 const {w,layout}=fixture();await layout.setExpanded(true);let full=true;w.isFullScreen=()=>full;w.setFullScreen=value=>{full=value;w.emit('leave-full-screen');};
 await layout.setExpanded(false);assert.equal(full,false);assert.equal(w.bounds.width,420);
 const before=w.getBounds();await assert.rejects(layout.setExpanded('false'),/无效/);assert.deepEqual(w.getBounds(),before);
});
