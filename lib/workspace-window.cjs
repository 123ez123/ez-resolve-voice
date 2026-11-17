// 原生窗口收放独立于配音数据；分别记住用户调整的窄窗/宽窗尺寸。
class WorkspaceWindow {
  constructor(window,screen){this.window=window;this.screen=screen;this.expanded=false;this.sizes={compact:{width:420,height:780},expanded:{width:1380,height:880}};this.busy=false;}
  async setExpanded(expanded){
    if(typeof expanded!=='boolean')throw Error('窗口展开状态无效');
    if(this.busy)throw Error('窗口正在调整，请稍候');
    const w=this.window;if(w.isDestroyed())throw Error('配音窗口已关闭');
    if(expanded===this.expanded)return {expanded,bounds:w.getBounds()};
    this.busy=true;
    try{
      if(w.isFullScreen())await new Promise((resolve,reject)=>{
        const done=()=>{clearTimeout(timer);resolve();};
        const timer=setTimeout(()=>{w.removeListener('leave-full-screen',done);reject(Error('退出全屏未完成，请重试展开/收起'));},5000);
        w.once('leave-full-screen',done);w.setFullScreen(false);
      });
      if(w.isMaximized())w.unmaximize();
      const current=w.getNormalBounds(),area=this.screen.getDisplayMatching(current).workArea;
      this.sizes[this.expanded?'expanded':'compact']={width:current.width,height:current.height};
      const desired=this.sizes[expanded?'expanded':'compact'];
      const minWidth=Math.min(expanded?900:360,area.width),minHeight=Math.min(expanded?640:560,area.height);
      const width=Math.min(area.width,Math.max(minWidth,desired.width)),height=Math.min(area.height,Math.max(minHeight,desired.height));
      // 扩展到屏幕边缘时只挪动必要距离，避免窗口伸出当前显示器。
      const x=Math.min(Math.max(area.x,current.x),area.x+area.width-width),y=Math.min(Math.max(area.y,current.y),area.y+area.height-height);
      w.setMinimumSize(minWidth,minHeight);w.setBounds({x,y,width,height},false);this.expanded=expanded;
      return {expanded,bounds:w.getBounds()};
    }finally{this.busy=false;}
  }
}
module.exports={WorkspaceWindow};
