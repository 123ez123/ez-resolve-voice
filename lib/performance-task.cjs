// 这些标签只用于组织表演，不是模型提示词，也不能替代真实录音。
const EVENTS={whole:'整段表演',breath:'呼吸／喘息',cough:'咳嗽',effort:'哭笑／用力声'};
const MAX_SECONDS=120; // 本产品本轮的保守上限，不宣称是所有模型的官方限制。
function validateEvent(value){if(!Object.hasOwn(EVENTS,value))throw Error('请选择有效的表演类型');return value;}
function assertConversion(p){
  if(p.kind!=='performance')return;
  if(!(p.provider==='runninghub'&&p.model==='convert'||p.provider==='eleven'&&p.preserveEmotion))throw Error('整段表演请使用 RunningHub「音色转换」或 ElevenLabs「参考原声情绪」，不能按文字合成');
  if(p.text?.trim())throw Error('整段换声以录音为准；改台词请使用分句配音');
  if(p.provider==='runninghub'&&p.voiceMode!=='reference')throw Error('整段换声请先拾取角色参考音色；呼吸、咳嗽仅作为表演输入');
  if(p.speed&&p.speed!==1)throw Error('整段换声请保持 1 倍语速，先试听原有表演节奏');
}
function assertExclusive(rows){
  // 相同源片段的整段与分句不能同批处理，否则会重复计费并叠加回填。
  const groups=new Map();
  for(const r of rows){const b=r.binding,key=JSON.stringify([b.projectId,b.timelineId,b.id||r.clipId]);const prior=groups.get(key)||[];
    if(prior.length&&(r.kind==='performance'||prior.some(x=>x.kind==='performance')))throw Error('同一片段同时选中了整段与分句或多个整段版本，请只保留一种');
    prior.push(r);groups.set(key,prior);
  }
}
module.exports={EVENTS,MAX_SECONDS,validateEvent,assertConversion,assertExclusive};
