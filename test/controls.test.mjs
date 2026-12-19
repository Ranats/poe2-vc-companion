import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {readConfig,Budget} from '../src/core.mjs';
import {Backend} from '../src/backend.mjs';
import {Memory,MicTail,PostedResults,redact} from '../src/privacy.mjs';
import {Metrics,tokenCost} from '../src/metrics.mjs';
import {Notices,detect} from '../src/watch.mjs';
import {trapFile,bowFile,spiritFile,guideFile,evaluate,researchFor} from '../src/research.mjs';
import {CaptureHub} from '../src/capture.mjs';

test('local window belongs only to the streaming owner and expires on replacement or revocation',async()=>{
  const owner='100000000000000001';
  let key='first',stream=false,reads=0;
  const hub=new CaptureHub({local:{owner,probe:async()=>key,image:async()=>{reads++;return 'bad';}},
    allowed:()=>true,streaming:()=>stream});
  await assert.rejects(hub.bind(owner));
  stream=true;
  await assert.rejects(hub.bind('100000000000000002'));
  await hub.bind(owner);
  assert.equal(await hub.frame(owner),null);
  assert.equal(reads,0);
  assert.ok(hub.confirm(owner));
  const lease=hub.lease(owner);
  key='replacement';
  assert.equal(await hub.verify(owner),false);
  assert.ok(lease.aborted);
  await hub.bind(owner);
  assert.ok(hub.confirm(owner));
  assert.equal(await hub.frame(owner),null);
  assert.equal(reads,0);
  assert.equal(hub.replay(owner,true),false);
  assert.equal(await hub.snapshot(owner),false);
  assert.equal(reads,1);
  assert.equal(hub.ready(owner),false);
});

test('preview guide and PoB example are scoped, labelled and selected by points',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'lutia-guide-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(path.dirname(path.join(root,guideFile)),{recursive:true});
  await writeFile(path.join(root,guideFile),'## 原石を使う順番\n氷罠の原石\n原石 data/private/hidden\n## その他\n原石 hidden');
  const row=points=>({points,level:25,physical:{type:'Trap'},stats:{Life:458,hidden:1},gems:[]});
  await writeFile(path.join(root,spiritFile),JSON.stringify({engine:'a'.repeat(40),
    reports:{'spirit28.txt':row(28),'spirit32.txt':row(32),'spiritprior30.txt':row(30)}}));
  const cfg={root,version:'1.0',allow:[spiritFile,guideFile]};
  const r=await researchFor(cfg,'氷罠30点の原石');
  assert.equal(r.sample.points,28);
  assert.equal(r.sample.exact,false);
  assert.equal(r.excerpts.length,1);
  assert.doesNotMatch(JSON.stringify(r),/hidden/);
  assert.equal((await researchFor(cfg,'氷罠32点')).sample.exact,true);
  assert.deepEqual((await researchFor({...cfg,version:'0.5.5'},'氷罠30点の原石')).files,[]);
  assert.deepEqual((await researchFor(cfg,'雷弓30点の原石')).files,[]);
});

test('deleting results covers pending Bot sends, leaves other users alone, and supports no posts',async()=>{
  let release;
  const tracker=new PostedResults(60000),deleted=[];
  const remove=async id=>deleted.push(id);
  const sending=tracker.publish('a',()=>new Promise(resolve=>{release=resolve;}),remove);
  await tracker.publish('b',async()=>({id:'b-post'}),remove);
  tracker.forget('a');
  release({id:'a-post'});
  await sending;
  assert.deepEqual(deleted,['a-post']);
  tracker.forget('b');tracker.forget('b');
  assert.deepEqual(deleted,['a-post','b-post']);
  await new PostedResults(0).publish('b',()=>assert.fail('disabled'),remove);
});

test('meter handles cached audio/text, writes, web calls, incomplete usage and unknown pricing',()=>{
  const usage={input_tokens:1000,output_tokens:200,input_tokens_details:{cached_tokens:300,cache_write_tokens:200}};
  assert.equal(tokenCost('gpt-6.3-astra',usage),(500*8+200*40+300*.4+200*10)/1e6);
  assert.equal(tokenCost('gpt-realtime-2.1',{input_tokens:100,output_tokens:40,
    input_token_details:{audio_tokens:90,text_tokens:10,cached_tokens:20,cached_tokens_details:{audio_tokens:19,text_tokens:1}},
    output_token_details:{audio_tokens:30,text_tokens:10}}),(71*32+9*4+20*.4+30*64+10*24)/1e6);
  const m=new Metrics();
  const mini={input_tokens:100,output_tokens:40,
    input_token_details:{audio_tokens:90,text_tokens:10,cached_tokens:20,cached_tokens_details:{audio_tokens:19,text_tokens:1}},
    output_token_details:{audio_tokens:30,text_tokens:10}};
  assert.equal(tokenCost('gpt-realtime-2.1-mini',mini),(71*10+9*.6+19*.3+.06+30*20+10*2.4)/1e6);
  assert.equal(tokenCost('gpt-realtime-2.1-mini',{...mini,input_token_details:{...mini.input_token_details,cached_tokens:30}}),null);
  m.tokens('unknown',{usage});
  m.tokens('gpt-6.2-sol',{output:[{type:'web_search_call'}],usage});
  assert.equal(m.unknown,1);
  assert.equal(m.searches,1);
  assert.ok(Math.abs(m.usd-.01353)<1e-9);
  m.time('test',300);m.time('test',100);
  assert.match(m.report(),/平均 200 ms/);
});

test('watch requires valid confidence, suppresses repeats per player and rate-limits the entire VC',()=>{
  let now=1000;
  const gate=new Notices(90000,()=>now),a={},b={};
  const e={event:'quest',message:'次の場所へ',evidence:'更新',confidence:.90};
  assert.deepEqual(detect(JSON.stringify(e),.9),e);
  for(const override of [{event:'unknown'},{confidence:'0.95'},{confidence:1.1},{confidence:.89}])
    assert.equal(detect(JSON.stringify({...e,...override}),.9),null);
  gate.mark(a,e);
  assert.equal(gate.allow(b,e),false);
  now+=31000;assert.equal(gate.allow(b,e),true);
  const other={...e,evidence:'新エリア'};
  assert.equal(gate.allow(a,other),false);
  now+=60000;assert.equal(gate.allow(a,e),false);assert.equal(gate.allow(a,other),true);
  now+=91000;assert.equal(gate.allow(a,e),true);
});

test('retention is bounded, mic samples expire, and input/output secrets are masked',async()=>{
  let now=0;
  const db=new Memory(60000,()=>now);
  db.set('a','x');now=60000;assert.equal(db.get('a'),undefined);
  const tail=new MicTail(()=>now);
  tail.add(Buffer.alloc(960,3));now+=6100;assert.equal(tail.take(),null);
  for(let i=0;i<310;i++) tail.add(Buffer.alloc(960,3));
  assert.equal(tail.take().length,288000);
  assert.equal(tail.take(),null);
  const secrets='API_KEY=verySecret7 who@example.net sk-proj-testSecret01234 123456789012345678';
  assert.doesNotMatch(redact(secrets),/verySecret7|example.net|testSecret|1234567890/);
  const config=readConfig({MEMORY_MINUTES:'0'});
  const b=new Backend({config,budget:new Budget(config.limits),hub:{ready:()=>false},allowed:()=>true,
    transport:async(_,{body})=>{
      assert.doesNotMatch(body,/verySecret7|example.net|testSecret|1234567890/);
      return {ok:true,json:async()=>({output:[{type:'message',content:[{type:'output_text',text:secrets}]}]})};
    }});
  assert.equal((await b.answer('a',secrets)).text,redact(secrets));
  assert.equal(b.history.has('a'),false);
  await assert.rejects(b.lookup('a','sk-testSecret01234'),/秘密/);
  for (const env of [{SCREEN_MASKS:'20,0,99,1'},{REPLAY_SECONDS:'60'},{WATCH_CONFIDENCE_PERCENT:'101'},{VOICE_API:'persistent'}])
    assert.throws(()=>readConfig(env));
});

test('Research only evaluates explicitly allowed, matching versions, computes constraints and score differences',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'companion-math-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const f of [trapFile,bowFile]) await mkdir(path.dirname(path.join(root,f)),{recursive:true});
  const body=['### 18点から育成順を変える4案',...[18,20,26,32].map(n=>'| 氷罠'+n+'点 | '+(n+11)+'点 | 各41 | 55% |'),'TOKEN=testPrivate'];
  await writeFile(path.join(root,trapFile),body.join('\n'));
  const row=(dps,Life)=>({map:{Life},boss:{'mixed/retain':{20:{dps}}}});
  await writeFile(path.join(root,bowFile),JSON.stringify({records:{
    'archived_offence_71--4':row(100,1200),'s1-lookahead-03':row(120,1500),'s1-lookahead-10':row(125,1400)
  }}));
  const cfg={root,version:'1.0',allow:[trapFile,bowFile]};
  const trap=await researchFor(cfg,'氷罠の防御を優先したビルドを30点から比較');
  assert.equal(trap.evaluation.result.additionalPoints,7);
  assert.equal(trap.evaluation.result.candidates.length,4);
  assert.match(trap.files[0],/1\.0 preview, [a-f0-9]{12}/);
  assert.doesNotMatch(JSON.stringify(trap),/testPrivate/);
  assert.ok((await evaluate(cfg,'雷弓 火力')).unavailable);
  assert.ok((await evaluate({...cfg,allow:[]},'氷罠 比較')).unavailable);
  const bow=await evaluate({...cfg,version:'0.5.5'},'雷弓 ライフ1450で比較');
  assert.equal(bow.result.eligible,1);
  assert.equal(bow.result.top[0].versusReferencePct,20);
  assert.deepEqual((await researchFor(cfg,'今何が起きた？')).files,[]);
});
