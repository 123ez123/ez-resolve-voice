'use strict';
// 编辑器和生成端使用同一份标签与锚点规则。原文里的两个相同词由出现次数区分。
const PerformanceScore = (() => {
  const tags={quietly:'轻声',softly:'柔声',whispers:'耳语',shouts:'喊出',nervous:'紧张',anxious:'焦虑',scared:'害怕',hopeful:'有了希望',peaceful:'平静',thoughtful:'若有所思',disbelief:'难以置信',bitter:'苦涩',crying:'哽咽',laughs:'笑',sighs:'叹气',exhales:'呼气','inhales deeply':'深吸气',gasps:'倒吸气','clears throat':'清嗓',coughs:'咳嗽',pause:'停一下',slowly:'放慢',rushed:'急促',startled:'惊到',sarcastic:'讽刺',curious:'好奇',vulnerable:'脆弱',stressed:'有压力',optimistic:'乐观',excited:'兴奋',mad:'生气','let down':'失落',hushed:'压低声音','tense, cautious':'紧绷而谨慎','whispering, fearful':'害怕地耳语','barely containing excitement':'按捺着兴奋'};
  const families={
    neutral:['','','','',''],
    fear:['','quietly','nervous','anxious','scared'],
    anger:['','quietly','bitter','mad','shouts'],
    grief:['','softly','vulnerable','let down','crying'],
    hope:['','softly','hopeful','optimistic','excited']
  };
  const names={neutral:'自然',fear:'担心',anger:'生气',grief:'难过',hope:'期待'};
  const levels=['自然承接','压在心里','略微流露','明显流露','情绪外放'];
  // 自动标注只用官方资料有英文实例的词。两项原有的手选动作继续作为自然语言提示。
  const officialTags=Object.keys(tags).filter(tag=>!['coughs','inhales deeply'].includes(tag));
  const legacyCues={hesitates:'nervous',calmly:'peaceful',angrily:'mad',relieved:'peaceful'};
  function canonical(value){
    if(Object.hasOwn(tags,value))return value;
    if(Object.hasOwn(legacyCues,value))return legacyCues[value];
    return Object.keys(tags).find(key=>tags[key]===value);
  }
  function checkWire(text){
    // 导演笔记可能是中文，台词也是中文。只检查括号指令，绝不翻译对白。
    if(/[［］]/u.test(text))throw Error('台词含全角表演括号，请在「调情绪」选择标签');
    const stripped=text.replace(/\[([^\[\]]*)\]/g,(_,tag)=>{
      if(!Object.hasOwn(tags,tag))throw Error('台词中含未识别的表演标签，请在「调情绪」选择标签，或把指导写进手写演法');
      return '';
    });
    if(/[\[\]]/.test(stripped))throw Error('台词中的表演标签括号不完整');
    return text;
  }
  function empty(){return {family:'neutral',level:0,before:'',trigger:'',state:'',marks:[]};}
  function position(text,word,n=1){
    if(!word||!Number.isInteger(n)||n<1)return -1;
    let start=-word.length;
    for(let i=0;i<n;i++){start=text.indexOf(word,start+word.length);if(start<0)return -1;}
    return start;
  }
  function normalize(raw,text){
    if(!raw||!Object.hasOwn(families,raw.family)||!Number.isInteger(raw.level)||!levels[raw.level])throw Error('请检查本句的情绪与强度');
    const out={family:raw.family,level:raw.family==='neutral'?0:raw.level};
    if(raw.opening!==undefined){
      if(raw.opening!==''&&!Object.hasOwn(tags,raw.opening))throw Error('起句演法无效');
      out.opening=raw.opening;
    }
    if(typeof raw.appliedNote==='string')out.appliedNote=raw.appliedNote.slice(0,240);
    for(const k of ['before','trigger','state']){
      if(typeof raw[k]!=='string'||raw[k].length>160)throw Error('角色的情绪记录无效');
      out[k]=raw[k].trim();
    }
    if(!Array.isArray(raw.marks)||raw.marks.length>12)throw Error('每句最多保留 12 个表演标记');
    const unique=new Set();out.marks=[];
    for(const m of raw.marks){
      if(!m||typeof m.word!=='string'||m.word.length>64||typeof m.tag!=='string'||(m.tag!==''&&!Object.hasOwn(tags,m.tag)))throw Error('表演标记无效，请重新选择');
      const n=m.n??1,at=position(text,m.word,n);
      if(at<0)throw Error('台词中找不到标记「'+m.word+'」，请在调情绪中移动或移除它');
      const key=JSON.stringify([at,m.word,m.tag]);
      if(!unique.has(key)){unique.add(key);out.marks.push({word:m.word,n,tag:m.tag});}
    }
    return out;
  }
  function delivery(text,score,cue='',direction=''){
    const s=normalize(score,text);
    const starts=new Map();
    function add(at,tag){if(!tag)return;const list=starts.get(at)||[];if(!list.includes(tag))list.push(tag);starts.set(at,list);}
    // 新分析由导演明确选起句或自然承接。旧草稿沿用原强度设置，手动拖动时才改起句。
    if(direction&&direction!==s.appliedNote){
      const chosen=canonical(direction.trim());
      if(!chosen)throw Error('请在「调情绪」点击「另拟本句演法」，把手写指导转为英文标签后采用');
      if(cue&&canonical(cue)!==chosen)throw Error('句首选了两种演法，请在演法菜单选「按指导」或清空手写指导');
      add(0,chosen);
    }else add(0,cue?(canonical(cue)||cue):(s.opening??families[s.family][s.level]));
    for(const m of s.marks)add(position(text,m.word,m.n),m.tag);
    let result='',cursor=0;
    for(const at of [...starts.keys()].sort((a,b)=>a-b)){
      result+=text.slice(cursor,at)+starts.get(at).map(t=>'['+t+'] ').join('');cursor=at;
    }
    return checkWire(result+text.slice(cursor));
  }
  function soundKey(row){
    // 单纯记录关键词、转折依据或锁定状态时，已有录音仍可用。
    const score=row.score;
    try{return delivery(row.text,score||empty(),row.cue,row.direction);}
    catch{return JSON.stringify([row.text,row.cue,row.direction,score]);}
  }
  const formats={mp3_44100_128:'MP3 · 44.1 kHz / 128 kbps',mp3_44100_192:'MP3 · 44.1 kHz / 192 kbps',wav_44100:'无损 WAV · 44.1 kHz',wav_48000:'无损 WAV · 48 kHz'};
  function format(value){if(!Object.hasOwn(formats,value))throw Error('未知云端音质');return value;}
  return {formats,format,soundKey,tags,officialTags,checkWire,families,names,levels,empty,position,normalize,delivery};
})();
if(typeof module!=='undefined')module.exports=PerformanceScore;
