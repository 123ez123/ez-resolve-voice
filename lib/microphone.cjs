// 只允许本窗口、顶层本地页面、用户点击后的一次短期麦克风请求。
// 摄像头、其他窗口、外部页面及后台自动请求一律不授权。
class MicrophoneGate{
  constructor(contents,url,now=Date.now){this.contents=contents;this.url=url;this.now=now;this.expires=0;}
  arm(){this.expires=this.now()+30000;}
  clear(){this.expires=0;}
  trusted(contents,url){return contents===this.contents&&contents?.getURL()===this.url&&url===this.url&&this.now()<this.expires;}
  check(contents,permission,details={}){return permission==='media'&&details.isMainFrame===true&&details.mediaType==='audio'&&this.trusted(contents,details.requestingUrl||details.embeddingOrigin);}
  request(contents,permission,details={}){return permission==='media'&&details.isMainFrame===true&&Array.isArray(details.mediaTypes)&&details.mediaTypes.length===1&&details.mediaTypes[0]==='audio'&&this.trusted(contents,details.requestingUrl);}
}
module.exports={MicrophoneGate};
