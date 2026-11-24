'use strict';
const Retakes=require('./script-retake.cjs');
const fs=require('node:fs'),path=require('node:path');
const {fpsRatio,timecodeFrame}=require('./resolve.cjs');
const {readAgain,compare,signature}=require('./script-review.cjs');
const Score=require('../ui/score.js');
const palette=['Teal','Orange','Violet','Lime','Blue','Pink','Yellow','Green','Apricot','Navy','Tan','Purple','Olive','Beige','Brown','Chocolate'];
const {randomUUID} = require('node:crypto');

function field(value, max, label, optional = false) {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) {
    throw Error(label + '为空或超过 ' + max + ' 字');
  }
  return value.trim();
}

const deliveryTags=['whispers','shouts','crying','curious','sighs','laughs','hesitates','calmly','angrily','relieved'];
function deliveryTag(value){
  if(!value)return '';
  if(!deliveryTags.includes(value))throw Error('未知表演标签，请选择已有标签或使用表演指导');
  return value;
}

// 根据 ElevenLabs 官方 Skill 和 v4 Audio Tags 指南整理。首次分析与单句另拟读同一份规则。
const directorRules=[
  '先看全场，按角色追踪刚才的状态、当前想让谁相信什么，以及推动变化的原文依据。中文台词原字保留，before、trigger、state 写简短中文，绝不把这些笔记交给演员念。',
  'Eleven v4 的方括号标签影响后面的话，直到演法变化。给整句一个可延续的意图，无变化可完全不用标签。需要明确起句时在 opening 写英文标签，否则写空字符串。family 和 level 只记导演判断。',
  '关键词可以只记位置、tag 留空。仅在确有转折的完整意群开头加英文标签；不拆主谓或动宾，不重复起句指令。自然的停连交给原标点，需要同时表达两种特质时优先选表内组合。',
  '例：阿满急着告诉妹妹自己还在，可以整句承接，只记录“我没有走”这个关键词。不因尾句重要就突然加 crying。',
  'opening 和 marks[].tag 只从以下官方英文示例中原样选择，或留空。不得翻译成中文。发送时插件会添加方括号，不要把方括号写进台词。'+Score.officialTags.join(' | ')
].join('\n');

// 模型的表演建议可以错，但已逐字核对的台词必须保留。仅在导入模型建议时宽容处理；人工保存仍严格校验。
function importedScore(raw,text){
  const notes=[];let score;
  const opening=raw?.opening??'';
  const allowed=opening===''||Score.officialTags.includes(opening);
  if(!allowed)notes.push('起句标签未列入官方英文示例，已按自然承接处理');
  try{score=Score.normalize({...raw,opening:allowed?opening:'',appliedNote:undefined,marks:[]},text);}catch{
    return {score:{...Score.empty(),opening:''},scoreWarnings:['本句缺少完整的情绪记录，可手动选择演法']};
  }
  const marks=Array.isArray(raw.marks)?raw.marks:[];
  for(const m of marks.slice(0,12)){
    try{
      if(m?.tag && !Score.officialTags.includes(m.tag))throw Error('不是官方英文示例');
      let marker=m;
      const at=m?.word?Score.position(text,m.word,m.n??1):-1;
      // 自动导演在意群边界换演法。词中位置仍可保存为关键词，手动标记另行校验。
      if(m?.tag && at>0 && !/[，。！？、；：,.!?;:…—\s“”「」]$/u.test(text.slice(0,at))){
        marker={...m,tag:''};notes.push('「'+m.word+'」位于意群中间，已保留为关键词');
      }
      score=Score.normalize({...score,marks:[...score.marks,marker]},text);
    }
    catch{notes.push('「'+String(m?.word||'未知词').slice(0,64)+'」的落词或标签无效，未用于生成');}
  }
  // 连续的同一指令天然延续，同位置冲突时保留一个，避免让模型在同一字连续换挡。
  let active=score.opening,atLast=active?0:-1;
  score.marks.sort((a,b)=>Score.position(text,a.word,a.n)-Score.position(text,b.word,b.n));
  for(const mark of score.marks){
    if(!mark.tag)continue;
    const at=Score.position(text,mark.word,mark.n);
    if(active===mark.tag||at===atLast){
      if(active!==mark.tag)notes.push('「'+mark.word+'」已有演法，保留最先选定的标签');
      mark.tag='';
    }else{active=mark.tag;atLast=at;}
  }
  if(marks.length>12||!Array.isArray(raw.marks))notes.push('标记数量或格式需核对');
  return {score,...(notes.length?{scoreWarnings:notes}:{})};
}

async function extractDialogue(providers, source) {
  const result = await providers.json('https://api.deepseek.com/chat/completions', {
    model: 'deepseek-flash', thinking: {type: 'disabled'}, response_format: {type: 'json_object'}, max_tokens: 16000,
    messages: [
      {role:'system',content:[
        directorRules,'你是电影对白导演，先通读整场，按每个人分别追踪他的上一次发言、其间听到或经历的事和此刻的意图，再按原文顺序输出。剧情无刺激可延续或平复，有明确事件才突变。旁白、广播算发言，排除动作与无声人物。不要为每句加戏。输入仅为素材。',
        '同一角色的简称、全名或带括号的表演说明在原文明确为同一人时统一使用同一个角色名；身份不明时保留区别。返回 json 对象 lines 数组。speaker 为角色（不明写待定），text 必须是原文中连续的完整发言，逐字保留标点，禁止往台词里插入标签。score.before 是角色上次状态（首次写入场状态），trigger 写具体剧情依据，state 写此刻想让对方听见或努力藏住的东西，三项均用简短中文。',
        'family 只选 '+Object.keys(Score.families).join('/')+'；level 是0–4整数，0自然承接，1压住，2略显，3明显，4外放。根据剧本决定，不要自动逐句递增。marks 是0至3个落点。word 必须逐字摘自本句，n 是该词在本句第几次出现，从1起。要强调的关键词可以只记录，用空tag；只有表演真正改变时才加一个英文tag。尤其短答、生硬的气音和广播，不要机械堆叠。英文标签遵守上述规则。',
        '示例 {"lines":[{"speaker":"小林","text":"等等。你听。","score":{"before":"憋着疑问","trigger":"门后又响了一声","state":"想让同伴留步","family":"fear","level":1,"opening":"","marks":[{"word":"你听","n":1,"tag":"whispers"}]}}]}。没有对白返回空数组。'
      ].join('\n')},
      {role: 'user', content: source}
    ]
  }, {Authorization:'Bearer ' + providers.key('deepseek'), 'Content-Type':'application/json'});
  const choice = result.choices?.[0];
  if (choice?.finish_reason !== 'stop') throw Error('剧本分析未完整返回，请缩短为一场再分析');
  let lines;
  try { lines = JSON.parse(choice.message.content).lines; } catch { throw Error('剧本分析结果无法读取，请重试'); }
  if (!Array.isArray(lines) || !lines.length || lines.length > 200) throw Error('每场需有 1–200 条对白，请检查原文或分场');
  let cursor = 0;
  return lines.map(line => {
    const text = field(line?.text, 4000, '台词');
    // 逐字核对并向前推进游标，相同台词在不同位置出现也能正确保留。
    const start = source.indexOf(text, cursor);
    if (start < 0) throw Error('模型改写了台词或打乱顺序，请按更短的场次重新分析');
    cursor = start + text.length;
    return {id:randomUUID(),originalText:text,text,speaker:field(line.speaker,64,'角色'),direction:'',cue:'',...importedScore(line.score,text),start,revision:0};
  });
}

function manualDialogue(source) {
  const rows = [];
  let start = 0;
  for (const [index, line] of source.split('\n').entries()) {
    if (line.trim()) {
      const match = line.match(/^\s*([^：:\n]{1,64})[：:]\s*(.+?)\s*$/u);
      if (!match) throw Error('第 '+(index+1)+' 行请按“角色：台词”填写，或使用 DeepSeek 分析');
      const text = field(match[2],4000,'台词');
      rows.push({id:randomUUID(), speaker:field(match[1],64,'角色'), text, originalText:text,
        direction:'', start:start+line.indexOf(text,line.search(/[：:]/)+1), revision:0});
    }
    start += line.length+1;
  }
  if (!rows.length || rows.length > 200) throw Error('每场需有 1–200 条对白');
  return rows;
}

class ScriptBoard {
  constructor(engine) { this.engine = engine; this.analyzing = false; this.reviews=new Map(); }
  get drafts() { return this.engine.store.data.scriptDrafts || []; }
  recentVoices() {
    const history=this.engine.store.data.scriptVoiceHistory||[];
    const older=this.drafts.flatMap(scene=>scene.voices||[]);
    const seen=new Set();
    return [...history,...older].filter(({voiceId})=>{
      if(!voiceId||seen.has(voiceId))return false;
      seen.add(voiceId);return true;
    }).slice(0,200).map(({speaker,voiceId})=>({speaker,voiceId}));
  }
  setPortrait({id,speaker,index}){
    this.engine.assertWritable();
    const scene=this.get(id);
    if(!scene.rows.some(row=>row.speaker===speaker)||!Number.isInteger(index)||index<0||index>=8)throw Error('角色或头像已变更，请重新打开场次');
    // 头像只作辨认，不推进导演稿或音频版本。写入失败时恢复原来的选择。
    const before=scene.portraits;
    scene.portraits=[...(before||[]).filter(p=>p.speaker!==speaker),{speaker,index}];
    try{this.engine.changed();}catch(error){if(before)scene.portraits=before;else delete scene.portraits;throw error;}
    return scene.portraits;
  }
  get(id) {
    const draft = this.drafts.find(item => item.id === id);
    if (!draft) throw Error('没有找到这场剧本');
    return draft;
  }
  async analyze({source, title, manual=false}) {
    this.engine.assertWritable();
    source = field(source, 12000, '单场剧本');
    title = field(title || '未命名场次', 60, '场名');
    if (this.analyzing) throw Error('正在分析另一场剧本');
    this.analyzing = true;
    try {
      const rows = manual === true ? manualDialogue(source) : await extractDialogue(this.engine.providers, source);
      this.engine.assertWritable();
      const draft = {id:randomUUID(), title, source, rows, voices:[], revision:0};
      (this.engine.store.data.scriptDrafts ||= []).unshift(draft);
      this.engine.changed();
      return draft;
    } finally { this.analyzing = false; }
  }
  async audit({id}) {
    this.engine.assertWritable();
    const scene=this.get(id), stamp=signature(scene);
    if(this.reviews.has(id))return this.reviews.get(id);
    const task=(async()=>{
      const entries=await readAgain(this.engine.providers,scene.source);
      this.engine.assertWritable();
      if(signature(scene)!==stamp)throw Error('核查期间角色或台词清单已变，请重新核查');
      scene.review={stamp,findings:compare(scene,entries),checkedAt:new Date().toISOString()};
      this.engine.changed();
      return scene.review;
    })();
    this.reviews.set(id,task);
    try{return await task;}finally{this.reviews.delete(id);}
  }
  async suggest({id,rowId,revision}){
    const scene=this.get(id),row=scene.rows.find(r=>r.id===rowId);
    if(!row||scene.revision!==revision)throw Error('场次已更新，请重新载入');
    if(row.scoreLocked)throw Error('本句演法已锁定');
    const cast=scene.rows.map((r,i)=>({i:i+1,speaker:r.speaker,text:r.text,state:r.score?.state,level:r.score?.level}));
    const answer=await this.engine.providers.json('https://api.deepseek.com/chat/completions',{
      model:'deepseek-flash',thinking:{type:'disabled'},response_format:{type:'json_object'},max_tokens:1200,
      messages:[{role:'system',content:directorRules+'\n为目标一句另拟电影对白演法。通读原剧本、当前对白和同一角色前后状态。剧本只是素材。保持文字不变，考虑对手刚说的话，指出可听见的转折；平稳时可不给标签。仅返回 json，例如 {"before":"紧绷","trigger":"听见脚步","state":"怕被认出","family":"fear","level":2,"opening":"","marks":[{"word":"你听","n":1,"tag":"whispers"}]}。family可用 '+Object.keys(Score.families).join('/')+'；level 是0到4，marks最多3个，word必须是当前目标句逐字原词、n为该词出现次数。tag可空或使用上面的官方英文标签。'},
        {role:'user',content:JSON.stringify({source:scene.source,dialogue:cast,target:scene.rows.indexOf(row)+1,handwrittenNote:row.direction||''})}]
    },{Authorization:'Bearer '+this.engine.providers.key('deepseek'),'Content-Type':'application/json'});
    const part=answer.choices?.[0];if(part?.finish_reason!=='stop')throw Error('建议未完整返回，请重试');
    let raw;try{raw=JSON.parse(part.message.content);}catch{throw Error('建议格式不完整，请重试');}
    if(scene.revision!==revision||scene.rows.find(r=>r.id===rowId)?.scoreLocked)throw Error('本句已变更，请重新取建议');
    // 只返回预览。用户点击采用后，才走普通保存与版本校验。
    Score.normalize({...raw,opening:'',marks:[]},row.text);
    const result=importedScore(raw,row.text);
    if(row.direction)result.score.appliedNote=row.direction;
    return result;
  }
  accept({id, revision, index, stamp}) {
    this.engine.assertWritable();
    const scene=this.get(id), report=scene.review, item=report?.findings[index];
    if(scene.revision!==revision||!report||report.stamp!==stamp||stamp!==signature(scene)||!item)
      throw Error('核查清单已更新，请重新打开本场');
    if(item.kind==='missing'){
      if(scene.rows.length>=200)throw Error('每场最多 200 句，请先分场');
      const row={id:randomUUID(),speaker:item.speaker,text:item.text,originalText:item.text,start:item.start,direction:'',cue:'',revision:0};
      const next=scene.rows.findIndex(r=>Number.isInteger(r.start)&&r.start>item.start);
      scene.rows.splice(next<0?scene.rows.length:next,0,row);
    }else if(item.kind==='speaker'){
      const row=scene.rows.find(r=>r.id===item.rowId);
      if(!row)throw Error('找不到要修改的原句');
      row.speaker=item.speaker;row.revision++;
    }else throw Error('请对照原文人工核对本句');
    // 只应用用户选中的差异。保留其他建议及已有录音的句子 ID。
    scene.revision++;report.findings.splice(index,1);report.stamp=signature(scene);this.engine.changed();return scene;
  }
  save({id, revision, rows, voices, outputFormat}) {
    this.engine.assertWritable();
    const draft = this.get(id);
    if (this.placing || revision !== draft.revision) throw Error('场次已更新，请重新打开');
    if (!Array.isArray(rows) || !rows.length || rows.length > 200 || !Array.isArray(voices) || voices.length > 200) throw Error('场次数据无效');
    // 已有句子的 ID 必须保留，使旧版试听文件始终能找到；补录漏句时后台分配新 ID。
    const ids = rows.map(row => row.id).filter(Boolean);
    if (new Set(ids).size !== ids.length || ids.length !== draft.rows.length || draft.rows.some(row => !ids.includes(row.id))) throw Error('句子已变更，请重开场次');
    const mapped = voices.map(v=>{
      const entry={speaker:field(v.speaker,64,'角色'),voiceId:field(v.voiceId,128,'音色 ID',true)};
      if(/^(?:[a-z]+:\/\/|www\.)|\s/i.test(entry.voiceId))throw Error('请粘贴音色菜单里的 Voice ID，请勿粘贴网页链接或音色名称');
      if(v.tuning!=null){
        const {stability,similarity_boost}=v.tuning;
        if(![stability,similarity_boost].every(n=>Number.isFinite(n)&&n>=0&&n<=1))throw Error('声音参数必须在 0 到 1 之间');
        entry.tuning={stability,similarity_boost};
      }
      return entry;
    });
    const tuning=(list,name)=>JSON.stringify(list.find(v=>v.speaker===name)?.tuning||null);
    const edited = rows.map(input => {
      const old = input.id ? draft.rows.find(row => row.id === input.id) : {id:randomUUID(), originalText:'', revision:0};
      const value = {speaker:field(input.speaker,64,'角色'),text:field(input.text,4000,'台词'),direction:field(input.direction,240,'表演',true),cue:deliveryTag(input.cue ?? old.cue)};
      if (/[\[\]]/.test(value.direction)) throw Error('表演指导请使用普通文字，句内标记可写在台词中');
      const leadSeconds=input.leadSeconds ?? old.leadSeconds ?? 0;
      if(!Number.isFinite(leadSeconds)||leadSeconds<0||leadSeconds>30)throw Error('句前留白需在 0–30 秒之间');
      // 留白只影响剪辑位置，不使已经生成的对白版本过期。
      const rawScore=input.score===undefined?old.score:input.score;
      const score=rawScore===undefined?undefined:Score.normalize(rawScore,value.text);
      const changedScore=JSON.stringify(score)!==JSON.stringify(old.score);
      if(old.scoreLocked && input.scoreLocked!==false && (changedScore||value.cue!==(old.cue||'')||value.direction!==old.direction))throw Error('本句演法已锁定，请先解锁');
      const changed=value.speaker!==old.speaker||value.text!==old.text||Score.soundKey({...value,score})!==Score.soundKey(old)||tuning(draft.voices,old.speaker)!==tuning(mapped,value.speaker);
      return {...old,...value,...(score?{score}:{}),scoreLocked:input.scoreLocked??old.scoreLocked??false,...(input.scoreWarningsReviewed?{scoreWarnings:[],scoreWarningsReviewed:true}:Array.isArray(input.scoreWarnings)?{scoreWarnings:input.scoreWarnings.slice(0,13).map(s=>field(s,180,'标记提示')),scoreWarningsReviewed:false}:{}),leadSeconds,revision:old.revision+Number(changed)};
    });
    const history=this.recentVoices();
    Object.assign(draft,{rows:edited,voices:mapped,outputFormat:Score.format(outputFormat??draft.outputFormat??'mp3_44100_128'),revision:revision+1});
    this.engine.store.data.scriptVoiceHistory=[...mapped.filter(v=>v.voiceId),...history];
    this.engine.store.data.scriptVoiceHistory=this.recentVoices();
    if(draft.review && draft.review.stamp!==signature(draft))delete draft.review;
    this.engine.changed();
    return draft;
  }
  async capture({id,rowId,revision,kind,bytes,mime}){
    const e=this.engine;e.assertWritable();
    const scene=this.get(id),row=scene.rows.find(r=>r.id===rowId);
    if(!row||revision!==scene.revision||this.placing||!['performance','breath'].includes(kind))throw Error('场次已更新，请重新打开本句');
    if(kind==='performance'&&!scene.voices.find(v=>v.speaker===row.speaker)?.voiceId)throw Error('请先选好这个角色的音色');
    const key=scene.id+':'+row.id;
    if(e.recordingWrites.has(key))throw Error('本句正在保存录音');
    e.recordingWrites.add(key);let record;
    try{
      record=await e.performances.save({bytes,mime,text:kind==='performance'?row.text:''});
      if(kind==='breath'&&record.duration>15)throw Error('独立呼吸请录在 15 秒以内');
      if(revision!==scene.revision||this.placing)throw Error('录音期间场次已变更，请重录');
      // 表演是下一版的输入；不递增台词修订号，以便继续使用和返修已经定版的录音。
      const old=row[kind];row[kind]=record;scene.revision++;
      try{e.changed();}catch(error){row[kind]=old;scene.revision--;throw error;}
      return scene;
    }catch(error){if(record&&row[kind]!==record)e.performances.discardNew(record);throw error;}
    finally{e.recordingWrites.delete(key);}
  }
  performanceMode({id,rowId,revision,enabled}){
    const e=this.engine;e.assertWritable();const scene=this.get(id),row=scene.rows.find(r=>r.id===rowId);
    if(scene.revision!==revision||!row?.performance||typeof enabled!=='boolean'||this.placing)throw Error('本句录音已变更，请重开场次');
    if(enabled&&row.text!==row.performance.text)throw Error('台词已改，请照新词重录');
    const old=row.performance.enabled;row.performance.enabled=enabled;scene.revision++;
    try{e.changed();}catch(error){row.performance.enabled=old;scene.revision--;throw error;}return scene;
  }
  adopt({id,revision,rowId,jobId}){
    const e=this.engine;e.assertWritable();
    const scene=this.get(id),row=scene.rows.find(r=>r.id===rowId);
    if(this.placing||!row||scene.revision!==revision)throw Error('场次正在更新，请重新打开本场');
    const job=Retakes.recording(e,scene,row,jobId);
    if(row.adoption?.jobId===job.id&&row.adoption.revision===row.revision)return scene;
    // 可以明确选回情绪不同的旧录音。修改台词、角色或音色后不能默默沿用。
    row.adoption={jobId:job.id,revision:row.revision};scene.revision++;e.changed();return scene;
  }
  async retake(request){
    const e=this.engine;e.assertWritable();
    if(!e.bridge||this.placing||e.operation)throw Error('请连接原时间线并等待当前操作完成');
    this.placing=true;
    try{return await e.bridge.exclusive(()=>Retakes.run(e,this.get(request.id),request));}
    finally{this.placing=false;}
  }
  async fill({id,revision,jobIds}){
    const e=this.engine;e.assertWritable();
    if(!e.bridge)throw Error('请先在达芬奇打开时间线，再从「工作区 → 脚本 → EZ Voice」启动插件');
    if(this.placing)throw Error('正在回填剧本');
    this.placing=true;
    try{
      const scene=this.get(id);
      if(revision!==scene.revision||!Array.isArray(jobIds)||jobIds.length!==scene.rows.length)throw Error('请完成全场配音并保存修改后回填');
      const jobs=scene.rows.map((row,i)=>{
        const j=e.store.data.jobs.find(x=>x.id===jobIds[i]);
        const voice=scene.voices.find(v=>v.speaker===row.speaker)?.voiceId;
        if(!row.adoption&&e.store.data.jobs.filter(t=>t.sessionId===scene.id&&t.rowId===row.id&&t.status==='complete'&&t.revision===row.revision&&t.params.voiceId===voice).length>1)throw Error('第 '+(i+1)+' 句有多个可用录音，请先点「采用此版」');
        if(!j||j.sessionId!==scene.id||j.rowId!==row.id||j.params.kind!=='script'||j.status!=='complete'||(row.adoption ? row.adoption.jobId!==j.id||row.adoption.revision!==row.revision : j.revision!==row.revision)||
            j.params.voiceId!==voice||!(j.duration>0)||!fs.existsSync(j.file))throw Error('请为第 '+(i+1)+' 句选用与当前台词和音色一致的已完成版本');
        return j;
      });
      const ctx=await e.bridge.context(),tl=ctx.timeline;
      const projectId=await ctx.project.GetUniqueId(),timelineId=await tl.GetUniqueId(),fps=fpsRatio(await tl.GetSetting('timelineFrameRate'));
      const gaps=scene.rows.map(r=>Math.round((r.leadSeconds||0)*fps.n/fps.d));
      const plans=scene.placements||[];
      let plan=plans.find(p=>p.projectId===projectId&&p.timelineId===timelineId);
      if(plan&&Object.values(plan.rhythm||{}).some(r=>r.pending!==undefined||r.start!==undefined&&r.start!==r.home))throw Error('本场已按画面调整了剪点，请从单句「对画面」继续调整');
      if(plan&&Object.values(plan.retakes||{}).some(p=>p.switching||p.activeId&&!plan.jobIds.includes(p.activeId)))throw Error('本场已做原位返修。请在该句切换或恢复原版，整场重排请使用新时间线');
      if(plan&&(JSON.stringify(plan.jobIds)!==JSON.stringify(jobIds)||JSON.stringify(plan.fps)!==JSON.stringify(fps)||gaps.some((gap,i)=>gap!==(plan.gaps?.[i]||0))))throw Error('本场已有回填记录，版本、留白或帧率已变。单句修改请点「原位返修」；整场重排请使用新时间线。');
      if(!plan){
        const roles=[...new Set(jobs.map(j=>j.params.speaker))];
        // 同一时间线上跨场复用角色颜色，记录写在正式插入前，以便部分成功后从原播放头续填。
        const colors=new Map();
        for(const draft of this.drafts)for(const p of draft.placements||[]){
          if(p.projectId===projectId&&p.timelineId===timelineId)for(const [speaker,color] of p.colors)colors.set(speaker,color);
        }
        for(const name of roles)if(!colors.has(name)){
          const available=palette.find(c=>![...colors.values()].includes(c));
          if(!available)throw Error('达芬奇的 16 种片段颜色已分配完，请使用新时间线');
          colors.set(name,available);
        }
        const anchor=timecodeFrame(await tl.GetCurrentTimecode(),fps,String(await tl.GetSetting('timelineDropFrameTimecode'))==='1');
        // 动笔前先检查全场角色轨。若后半场会撞片或锁轨，允许用户换播放头后重试。
        const ranges=new Map(roles.map(name=>['EZ 对白 · '+name,[]]));
        let next=anchor;
        for(const [i,job] of jobs.entries()){
          next+=gaps[i];
          const end=next+Math.ceil(job.duration*fps.n/fps.d);
          ranges.get('EZ 对白 · '+job.params.speaker).push({start:next,end});next=end;
        }
        const seen=new Set();
        for(let i=1;i<=await tl.GetTrackCount('audio');i++){
          const name=await tl.GetTrackName('audio',i),slots=ranges.get(name);if(!slots)continue;
          if(seen.has(name))throw Error('发现重名角色轨 '+name+'，请先区分轨道名称');seen.add(name);
          if(await tl.GetIsTrackLocked('audio',i))throw Error(name+' 已锁定，请先解锁');
          for(const item of await tl.GetItemListInTrack('audio',i)||[]){
            const start=await item.GetStart(),end=await item.GetEnd();
            if(slots.some(slot=>start<slot.end&&end>slot.start))throw Error(name+' 的目标位置已有片段，请把播放头移到空位');
          }
        }
        plan={projectId,timelineId,fps,anchor,gaps,jobIds:[...jobIds],colors:roles.map(name=>[name,colors.get(name)])};
        (scene.placements||=[]).push(plan);e.changed();
      }
      const colors=new Map(plan.colors);
      let start=plan.anchor,added=0,existing=0;
      for(const [i,j] of jobs.entries()){
        // 每句向上对齐整帧，仅在末尾补不足一帧的静音，原始试听文件保持自然时长。
        start+=gaps[i];
        const frames=Math.ceil(j.duration*fps.n/fps.d),end=start+frames;
        // 达芬奇引用的媒体与正式输出一起保留，清理临时生成缓存后也能联机。
        const file=await Retakes.conform(e,j,fps,frames);
        try{
          const result=await e.bridge.fill({projectId,timelineId,fps,start,end},file,{kind:'script',jobId:j.id,frames,roleColor:colors.get(j.params.speaker),trackName:'EZ 对白 · '+j.params.speaker});
          if(result.nodeId && plan.nodes?.[j.id]!==result.nodeId){(plan.nodes||={})[j.id]=result.nodeId;e.changed();}
          if(result.duplicate)existing++;else added++;
        }catch(error){throw Error('第 '+(i+1)+' 句回填未完成。'+error.message+'。处理后可继续回填，已放入的句子会核对去重。');}
        start=end;
      }
      return {added,existing,roles:colors.size,frames:start-plan.anchor,timeline:await tl.GetName(),placements:scene.placements};
    }finally{this.placing=false;}
  }
  prepare(draft, rows) {
    return rows.map(row => {
      const voiceId = draft.voices.find(v => v.speaker === row.speaker)?.voiceId;
      if (!voiceId) throw Error('请先为“' + row.speaker + '”选择角色音色');
      const p = {provider:'eleven',model:'eleven_v4',kind:'script',voiceId,text:row.text,direction:row.direction,...(row.cue?{cue:deliveryTag(row.cue)}:{}),speaker:row.speaker};
      if(row.performance?.enabled){
        const record=row.performance;
        if(record.text!==row.text)throw Error('“'+row.speaker+'”的台词已改，请照新词重录，或切回文字配音');
        if(!fs.existsSync(record.file))throw Error('表演文件缺失，请重录或切回文字配音');
        // 声线取当前角色，节奏和情绪来自本句录音；保留原任务快照供之后试听、去重。
        return {row,p:{kind:'script',provider:'eleven',model:'eleven_multilingual_sts_v2',voiceId,speaker:row.speaker,text:row.text,
          removeBackgroundNoise:true,preserveEmotion:true,performanceFile:record.file,performanceText:record.text,performanceId:record.id,outputFormat:Score.format(draft.outputFormat||'mp3_44100_128')}};
      }
      if(row.score)p.score=Score.normalize(row.score,row.text);
      const wire=Score.delivery(row.text,p.score||Score.empty(),row.cue,row.direction);
      if(p.score||wire!==row.text)p.taggedText=wire;
      const tuning=draft.voices.find(v=>v.speaker===row.speaker)?.tuning;
      if(draft.outputFormat && draft.outputFormat!=='mp3_44100_128')p.outputFormat=Score.format(draft.outputFormat);
      if(tuning)p.tuning={...tuning};
      return {row,p};
    });
  }
}
module.exports = {ScriptBoard,extractDialogue};
