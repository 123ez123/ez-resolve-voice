'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {readAgain,compare,signature}=require('../lib/script-review.cjs');
const {ScriptBoard}=require('../lib/script-board.cjs');
const source='夜。\n甲：我在。\n乙：我在。\n广播：请等一下。';
const entries=[{line:2,speaker:'甲',text:'我在。'},{line:3,speaker:'乙',text:'我在。'},{line:4,speaker:'广播',text:'请等一下。'}];
const api=lines=>({key:()=>'',json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({lines})}}]})});
async function draft(){const all=await readAgain(api(entries),source);return {id:'s',revision:0,source,voices:[],rows:all.map((e,i)=>({...e,id:String(i),originalText:e.text,revision:0})),all};}
test('独立核查重复台词、短角色、错归与导演改词；只采纳选中的差异',async()=>{
 const s=await draft();s.rows[0].text='导演改的词';s.rows[1].speaker='甲';s.rows.pop();
 const b=new ScriptBoard({providers:api(entries),store:{data:{scriptDrafts:[s]}},changed(){},assertWritable(){}});
 const a=await b.audit({id:s.id});assert.deepEqual(a.findings.map(f=>f.kind),['speaker','missing']);
 b.accept({id:s.id,revision:0,index:1,stamp:a.stamp});assert.equal(s.rows[2].speaker,'广播');
 assert.throws(()=>b.accept({id:s.id,revision:0,index:1,stamp:a.stamp}));
 b.accept({id:s.id,revision:1,index:0,stamp:a.stamp});assert.deepEqual(s.rows.map(r=>r.speaker),['甲','乙','广播']);assert.equal(s.rows[0].text,'导演改的词');
 assert.equal(a.findings.length,0);assert.deepEqual(compare(s,s.all),[]);
});
test('无效证据、乱序、空结果和半句不可报核查一致',async()=>{
 for(const invalid of [[],[entries[2],entries[0]],[{...entries[0],line:1}],[{...entries[0],text:'虚构'}]])await assert.rejects(readAgain(api(invalid),source));
 const s=await draft();const partial=s.all.map((e,i)=>i!==2?e:{...e,text:'请等'});assert.equal(compare(s,partial)[0].kind,'check');
 const initial=signature(s);s.rows[0].direction='压低声音';s.rows[0].text='新台词';assert.equal(signature(s),initial);s.rows[0].speaker='乙';assert.notEqual(signature(s),initial);
});
test('同一场并发复核只发一个请求，过期的结果不会覆盖新角色',async()=>{
 const s=await draft(), p=api(entries),send=p.json;let release,count=0;
 p.json=async()=>{count++;await new Promise(r=>release=r);return send();};
 const b=new ScriptBoard({providers:p,store:{data:{scriptDrafts:[s]}},assertWritable(){},changed(){}});
 const tasks=[b.audit({id:'s'}),b.audit({id:'s'})];s.rows[0].speaker='另一个角色';release();const out=await Promise.allSettled(tasks);
 assert.equal(count,1);assert.ok(out.every(x=>x.status==='rejected'));assert.equal(s.review,undefined);
});
