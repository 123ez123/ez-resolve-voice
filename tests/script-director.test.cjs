'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const Score=require('../ui/score.js'),{ScriptBoard,extractDialogue}=require('../lib/script-board.cjs'),{Providers}=require('../lib/providers.cjs');
const source='甲：我在。我在。';
const performance=()=>({...Score.empty(),family:'fear',level:2,state:'想让同伴放心',marks:[{word:'我在',n:2,tag:'whispers'}]});
test('同词二次出现、两处落点、空标签和不在原文的锚点',()=>{
 const s=performance();s.marks.push({word:'我在',n:1,tag:''});
 assert.equal(Score.delivery('我在。我在。',s),'[nervous] 我在。[whispers] 我在。');
 assert.throws(()=>Score.delivery('我在。',s),/找不到/);
 assert.throws(()=>Score.normalize({...s,marks:[{word:'我',tag:'任意标签'}]},source),/标记/);
 for(const v of [-1,5,1.2])assert.throws(()=>Score.normalize({...s,level:v},source));
});
test('模型猜错关键词保留可用对白、提示未用项，人工保存拒绝错位',async()=>{
 const s=performance();s.marks.push({word:'乱写',n:1,tag:'exhales'});
 const providers={key:()=>'',json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({lines:[{speaker:'甲',text:'我在。我在。',score:s}]})}}]})};
 const [r]=await extractDialogue(providers,source);assert.equal(r.score.marks.length,1);assert.equal(r.scoreWarnings.length,1);assert.ok(!Score.delivery(r.text,r.score).includes('乱写'));
 const scene={id:'a',revision:0,rows:[r],voices:[]};const b=new ScriptBoard({store:{data:{scriptDrafts:[scene]}},assertWritable(){},changed(){}});
 assert.throws(()=>b.save({...scene,rows:[{...r,score:s}]}),/找不到/);
 b.save({...scene,rows:[{...r,scoreLocked:true}]});assert.equal(scene.rows[0].revision,0);
 assert.throws(()=>b.save({...scene,rows:[{...scene.rows[0],score:{...r.score,level:3,opening:'anxious'}}]}),/锁定/);
 b.save({...scene,rows:[{...scene.rows[0],scoreLocked:false,score:{...r.score,level:3,opening:'anxious'}}]});assert.equal(scene.rows[0].revision,1);
});
test('旧草稿可沿用默认音质；改源音不使已剪好的版本失效；角色声音精调按角色生效',()=>{
 const rows=['甲','乙'].map((speaker,i)=>({id:String(i),speaker,revision:0,direction:'',text:'我在。'}));
 const scene={id:'a',rows,voices:[],revision:0},b=new ScriptBoard({store:{data:{scriptDrafts:[scene]}},assertWritable(){},changed(){}});
 const voices=rows.map(r=>({speaker:r.speaker,voiceId:'test'}));
 b.save({...scene,voices,outputFormat:'wav_48000'});assert.equal(scene.rows[0].revision,0);
 voices[0].tuning={stability:0.5,similarity_boost:0.71};b.save({...scene,voices});assert.deepEqual(scene.rows.map(r=>r.revision),[1,0]);
 const prepared=b.prepare(scene,scene.rows);assert.equal(prepared[0].p.outputFormat,'wav_48000');assert.equal(prepared[0].p.tuning.similarity_boost,0.71);assert.equal(prepared[1].p.tuning,undefined);
 assert.throws(()=>b.save({...scene,outputFormat:'other'}),/音质/);
});
test('生成请求使用真实选择的编码，权限拒绝可识别，不自动降档重发',async()=>{
 let calls=0;const p=new Providers({get:()=>'test',redact:String},{fetchImpl:async(url,opts)=>{
  calls++;assert.match(url,/output_format=wav_48000/);const body=JSON.parse(opts.body);assert.equal(body.text,'[whispers] 我在。');assert.deepEqual(body.voice_settings,{stability:0.5,similarity_boost:0.7});
  return Response.json({detail:{message:'output format requires a higher subscription tier'}},{status:403});
 }});
 await assert.rejects(p.synthesize({provider:'eleven',kind:'script',text:'我在。',taggedText:'[whispers] 我在。',voiceId:'test',outputFormat:'wav_48000',tuning:{stability:0.5,similarity_boost:0.7}}),e=>e.formatDenied&&e.definitelyRejected);assert.equal(calls,1);
});
test('单句另拟通读全场，预览无写入；锁定或等待期间版本变更时拒绝',async()=>{
 const row={id:'r',text:'我在。我在。',speaker:'甲',score:performance(),revision:0};
 const scene={id:'s',source,revision:0,rows:[{id:'b',speaker:'乙',text:'听得到吗？'},row],voices:[]};
 let calls=0,release;
 const providers={key:()=>'test',json:async(url,body)=>{
   calls++;const input=JSON.parse(body.messages[1].content);assert.equal(input.dialogue.length,2);assert.equal(input.target,2);
   if(calls===2)await new Promise(resolve=>release=resolve);
   return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({...performance(),level:3,marks:[...performance().marks,{word:"听得到吗",n:1,tag:"softly"}]})}}]};
 }};
 const b=new ScriptBoard({store:{data:{scriptDrafts:[scene]}},providers});
 const req={id:'s',rowId:'r',revision:0};
 const preview=await b.suggest(req);assert.equal(preview.score.level,3);assert.equal(preview.score.marks.length,1);assert.equal(preview.scoreWarnings.length,1);assert.equal(row.score.level,2);assert.equal(row.revision,0);
 row.scoreLocked=true;await assert.rejects(b.suggest(req),/锁定/);assert.equal(calls,1);row.scoreLocked=false;
 const pending=b.suggest(req);scene.revision++;release();await assert.rejects(pending,/变更/);
});
test('纯笔记、锁定和无声关键词保留旧录音修订号，加耳语才需重配',()=>{
 const row={id:'r',speaker:'甲',text:'我在。',revision:7,direction:''};
 const scene={id:'s',revision:0,rows:[row],voices:[]};
 const b=new ScriptBoard({store:{data:{scriptDrafts:[scene]}},assertWritable(){},changed(){}});
 const score={...Score.empty(),state:'等一个回答',marks:[{word:'我在',n:1,tag:''}]};
 b.save({...scene,rows:[{...row,score}]});assert.equal(scene.rows[0].revision,7);
 score.marks[0].tag='whispers';b.save({...scene,rows:[{...scene.rows[0],score}]});assert.equal(scene.rows[0].revision,8);
});

test('社区声音无权时指向音色设置，并允许同场其他角色继续使用无损档位',async()=>{
 const p=new Providers({get:()=>'test',redact:String},{fetchImpl:async()=>Response.json({detail:{message:'Free tier cannot use Voice Library voices through the API'}},{status:403})});
 await assert.rejects(p.synthesize({provider:'eleven',kind:'script',voiceId:'abc',text:'我在。',outputFormat:'wav_48000'}),e=>!e.formatDenied&&e.message.includes('音色使用权限'));
});
test('两次 DeepSeek 分析共读英文标签规则，中文笔记不送合成，意群内保留关键词',async()=>{
 const example='阿满：叔叔，我不敢敲窗。';
 const raw={...Score.empty(),family:'grief',level:4,opening:'',marks:[{word:'不敢',tag:'crying'},{word:'叔叔',tag:'whispers'},{word:'我不敢',tag:'耳语'}]};
 const prompts=[];
 const providers={key:()=>'key',json:async(_,body)=>{
   prompts.push(body.messages[0].content);const single=prompts.length>1;
   if(single)assert.equal(JSON.parse(body.messages[1].content).handwrittenNote,'让对方安心');
   const result=single?raw:{lines:[{speaker:'阿满',text:'叔叔，我不敢敲窗。',direction:'哭喊',score:raw}]};
   return {choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]};
 }};
 const [row]=await extractDialogue(providers,example);const spoken='[whispers] 叔叔，我不敢敲窗。';
 assert.equal(Score.delivery(row.text,row.score),spoken);assert.ok(row.scoreWarnings.length);row.direction='让对方安心';
 const scene={id:'s',revision:0,source:example,rows:[row],voices:[{speaker:'阿满',voiceId:'A'}]};
 const b=new ScriptBoard({store:{data:{scriptDrafts:[scene]}},providers});
 assert.throws(()=>b.prepare(scene,[row]),/另拟/);
 const preview=await b.suggest({id:'s',rowId:row.id,revision:0});row.score=preview.score;
 assert.equal(b.prepare(scene,[row])[0].p.taggedText,spoken);
 for(const prompt of prompts){assert.ok(prompt.includes('直到演法变化'));assert.ok(prompt.includes('whispers'));assert.ok(prompt.includes('不得翻译成中文'));}
 assert.throws(()=>Score.checkWire('[耳语] 别走。'),/未识别/);assert.throws(()=>Score.checkWire('[whispers 别走。'),/括号/);
 assert.equal(Score.delivery('别走。',Score.empty(),'','耳语'),'[whispers] 别走。');
});
