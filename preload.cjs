const {contextBridge,ipcRenderer,webUtils}=require('electron');
contextBridge.exposeInMainWorld('ez',{
  request:async(method,payload)=>{const result=await ipcRenderer.invoke('ez:request',method,payload);if(!result.ok)throw Error(result.error);return result.value;},
  onState:callback=>{const listener=(_event,state)=>callback(state);ipcRenderer.on('ez:state',listener);return ()=>ipcRenderer.removeListener('ez:state',listener);},
  filePath:file=>webUtils.getPathForFile(file)
});
