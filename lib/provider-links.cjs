// 集中维护官方密钥入口。渲染层只传厂商和地区，不能把任意 URL 交给系统执行。
const LINKS=Object.freeze({
  asr:'https://console.volcengine.com/speech/new/setting/apikeys',
  volc:'https://console.volcengine.com/speech/new/setting/apikeys',
  translation:'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
  fish:'https://fish.audio/app/developers/get-started/',
  deepseek:'https://platform.deepseek.com/api_keys',
  eleven:'https://elevenlabs.io/app/developers/api-keys',
});
function providerLink({provider,region,site}={}){
  if(provider==='minimax'){
    if(!['cn','global'].includes(region))throw Error('请选择 MiniMax 地区');
    return region==='cn'?'https://platform.minimax.cn/console/keys':'https://platform.minimax.io/console/keys';
  }
  if(provider==='runninghub'){
    if(!['cn','international'].includes(site))throw Error('请选择 RunningHub 站点');
    return (site==='cn'?'https://www.runninghub.cn':'https://www.runninghub.ai')+'/enterprise-api/consumerApi';
  }
  if(!Object.hasOwn(LINKS,provider))throw Error('没有此厂商的密钥入口');
  return LINKS[provider];
}
module.exports={providerLink};
