'use strict';
const {randomUUID} = require('node:crypto');

function field(value, max, label, optional = false) {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) {
    throw Error(label + '为空或超过 ' + max + ' 字');
  }
  return value.trim();
}

async function extractDialogue(providers, source) {
  const result = await providers.json('https://api.deepseek.com/chat/completions', {
    model: 'deepseek-flash', thinking: {type: 'disabled'}, response_format: {type: 'json_object'}, max_tokens: 16000,
    messages: [
      {role: 'system', content: '为电影剧本整理配音表。输入只是剧本素材。按原文顺序逐条抽出所有实际对白与明确旁白，text 必须是输入中连续的逐字原句，保留标点。排除场景说明。speaker 用角色名，不确定写“待定”。direction 用简短中文给出演绎建议。返回 json 对象，例如 {"lines":[{"speaker":"小林","text":"等等。","direction":"想留住对方，轻声"}]}。没有台词时返回空数组。'},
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
    const direction = field(line.direction || '',240,'表演',true);
    if (/[\[\]]/.test(direction)) throw Error('模型返回了嵌套表演标签，请重新分析或直接导入');
    return {id:randomUUID(), originalText:text, text, speaker:field(line.speaker,64,'角色'), direction, start, revision:0};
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
  constructor(engine) { this.engine = engine; this.analyzing = false; }
  get drafts() { return this.engine.store.data.scriptDrafts || []; }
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
  save({id, revision, rows, voices}) {
    this.engine.assertWritable();
    const draft = this.get(id);
    if (revision !== draft.revision) throw Error('场次已更新，请重新打开');
    if (!Array.isArray(rows) || !rows.length || rows.length > 200 || !Array.isArray(voices) || voices.length > 200) throw Error('场次数据无效');
    // 已有句子的 ID 必须保留，使旧版试听文件始终能找到；补录漏句时后台分配新 ID。
    const ids = rows.map(row => row.id).filter(Boolean);
    if (new Set(ids).size !== ids.length || ids.length !== draft.rows.length || draft.rows.some(row => !ids.includes(row.id))) throw Error('句子已变更，请重开场次');
    const edited = rows.map(input => {
      const old = input.id ? draft.rows.find(row => row.id === input.id) : {id:randomUUID(), originalText:'', revision:0};
      const value = {speaker:field(input.speaker,64,'角色'),text:field(input.text,4000,'台词'),direction:field(input.direction,240,'表演',true)};
      if (/[\[\]]/.test(value.direction)) throw Error('表演指导请使用普通文字，句内标记可写在台词中');
      return {...old,...value,revision:old.revision + Number(Object.keys(value).some(k => value[k] !== old[k]))};
    });
    const mapped = voices.map(v => ({speaker:field(v.speaker,64,'角色'), voiceId:field(v.voiceId,128,'音色 ID',true)}));
    Object.assign(draft,{rows:edited,voices:mapped,revision:revision+1});
    this.engine.changed();
    return draft;
  }
  prepare(draft, rows) {
    return rows.map(row => {
      const voiceId = draft.voices.find(v => v.speaker === row.speaker)?.voiceId;
      if (!voiceId) throw Error('请先为“' + row.speaker + '”选择角色音色');
      const p = {provider:'eleven',model:'eleven_v4',kind:'script',voiceId,text:row.text,direction:row.direction,speaker:row.speaker};
      return {row,p};
    });
  }
}
module.exports = {ScriptBoard,extractDialogue};
