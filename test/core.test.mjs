import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {wake,wakeQuestion,needsScreen,everyoneConsented,Budget,wav,mono24ToStereo48,stereo48ToMono24,searchResearch} from '../src/core.mjs';
import {Backend} from '../src/backend.mjs';
test('Lutia accepts explicit aliases and keeps game terms distinct from the addressee',()=>{
  for (const name of ['ルティア','ねえ、ルティア','るてぃあ','Lutia','ミミック','ねぇミミック','みみっく','Mimic','ＧＰＴ','G P T','ジーピーティー','チャットGPT']) {
    assert.equal(wakeQuestion(name+'、今の装備は何ティア？'),'今の装備は何ティア?',name);
  }
  assert.equal(wakeQuestion('ミミックこれ見て'),'これ見て');
  assert.equal(wakeQuestion('ルティア？'),'ルティア');
  for (const s of ['ティア15だよ','mimi、これ見て','ミミ、これ拾う？','ミミックの倒し方','ルティアって名前','GPTが言ってた','Mimicry','LutiaBot','さっきルティアが']) {
    assert.equal(wake(s),false,s);
  }
});
test('wake: deliberate address, not incidental mention',()=>{assert.equal(wake('GPT、この装備どう？'),true);assert.equal(wake('ねえ、ジーピーティー これ何'),true);assert.equal(wake('AIさん、教えて'),true);assert.equal(wake('さっきGPTが話してた'),false);assert.equal(wake('GPTsの話'),false);assert.equal(wake('こんにちは'),false);});
test('screen reference heuristic',()=>{assert.equal(needsScreen('この装備どう？'),true);assert.equal(needsScreen('拾ったユニーク'),true);assert.equal(needsScreen('トラップの基本仕様は？'),false);});
test('a voice state without a cached member still requires consent',()=>{
  const states=[{id:'bot',channelId:'vc'},{id:'a',channelId:'vc'},{id:'b',channelId:'vc'}];
  assert.equal(everyoneConsented(states,'vc','bot',new Set(['a'])),false);
  assert.equal(everyoneConsented(states,'vc','bot',new Set(['a','b'])),true);
  assert.equal(everyoneConsented(states.slice(1),'vc','bot',new Set(['a','b'])),false);
  assert.equal(everyoneConsented(states.slice(0,1),'vc','bot',new Set(['a','b'])),false);
});
test('24 kHz mono to Discord 48 kHz stereo round trip',()=>{const b=Buffer.alloc(960);for(let i=0;i<480;i++)b.writeInt16LE(i*31-7000,i*2);assert.equal(mono24ToStereo48(b).length,3840);assert.deepEqual(stereo48ToMono24(mono24ToStereo48(b)),b);});
test('WAV header is consistent',()=>{const b=wav(Buffer.alloc(960));assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.readUInt32LE(4),b.length-8);assert.equal(b.readUInt32LE(24),24000);assert.equal(b.readUInt32LE(40),960);});
test('budget cannot overspend',()=>{const b=new Budget({live:60});assert.equal(b.take('live',60),true);assert.equal(b.take('live'),false);assert.equal(b.take('live',-1),false);assert.equal(b.remaining('live'),0);assert.equal(b.take('other'),false);});
test('research uses only the allowlist, blocks sensitive paths and does not follow a junction or symlink',async t=>{
  const base=await mkdtemp(path.join(tmpdir(),'poe2test-'));
  t.after(()=>rm(base,{recursive:true,force:true}));
  const root=path.join(base,'research'), docs=path.join(root,'docs'), outside=path.join(base,'outside');
  await mkdir(docs,{recursive:true});
  await mkdir(outside);
  await writeFile(path.join(docs,'public.md'),'冷気トラップの起爆。 trap chill');
  await writeFile(path.join(docs,'attack.py'),'trap code');
  await writeFile(path.join(docs,'.env'),'trap SECRET');
  await writeFile(path.join(root,'private.md'),'trap PRIVATE');
  await writeFile(path.join(outside,'escape.md'),'trap OUTSIDE');
  const find = list=>searchResearch(root,list,'冷気 trap');
  const hits = await find(['docs','../outside/escape.md']);
  assert.deepEqual(hits.map(x=>x.path),['docs/public.md']);
  assert.match(hits[0].excerpt,/冷気/);
  assert.deepEqual((await find(['docs/attack.py'])).map(x=>x.path),['docs/attack.py']);
  assert.deepEqual(await find([]),[]);
  await t.test('root escape through a filesystem link',async sub=>{
    try { await symlink(outside,path.join(docs,'escape'),process.platform==='win32'?'junction':'dir'); }
    catch (e) {
      if (!['EPERM','EACCES','ENOSYS'].includes(e.code)) throw e;
      sub.skip('The environment blocks creation of links.');
      return;
    }
    assert.deepEqual((await find(['docs','docs/escape/escape.md'])).map(x=>x.path),['docs/public.md']);
  });
});
function fakeResponse(text){return {output:[{type:'message',content:[{type:'output_text',text}]}]};}
function backend(web=false){const got=[],requests=[];const b=new Backend({config:{version:'1.0',model:'gpt-6.2-sol',root:'',allow:[],web},budget:new Budget({backend:20,stt:20,web:1}),hub:{frame:async id=>{got.push(id);return 'data:image/jpeg;base64,AA==';},verify:async()=>true},allowed:id=>id==='a'||id==='b'});b.responses=async(id,input,opts)=>{requests.push({id,input,opts});return fakeResponse('確認結果');};return {b,got,requests};}
test('screen request is bound to actual Discord speaker even when request mentions another',async()=>{const {b,got,requests}=backend();await b.answer('a','GPT、Bさんではなくこの装備を見て');await b.answer('b','GPT、これ見て');assert.deepEqual(got,['a','b']);assert.equal(requests[0].id,'a');assert.equal(requests[1].id,'b');assert.equal(requests[0].input[0].content[1].type,'input_image');assert.doesNotMatch(requests[1].input[0].content[0].text,/Bさんではなく/);});
test('model-requested screen also uses trusted speaker ID',async()=>{const {b,got}=backend();let calls=0;b.responses=async(id,input)=>{calls++;if(calls===1)return {output:[{type:'function_call',name:'get_screen',call_id:'c1',arguments:'{"user_id":"b"}'}]};assert.equal(id,'a');assert.equal(input.at(-1).output[0].type,'input_image');return fakeResponse('ok');};await b.answer('a','GPT、装備比較');assert.deepEqual(got,['a']);});
test('no access when consent absent',async()=>{const {b,got}=backend();await assert.rejects(b.answer('x','これ'));assert.deepEqual(got,[]);});
test('only explicit lookup sends public terms to web search, and its quota and citations are checked',async()=>{
  const {b,requests}=backend(true);
  b.builds.set('a','秘密のビルド');
  await b.answer('a','GPT、この拾ったアイテム、秘密の研究について');
  assert.ok(!requests[0].opts.tools?.some(t=>t.type==='web_search'));
  assert.match(JSON.stringify(requests[0].input),/秘密のビルド/);
  b.responses=async(id,input,opts)=>{
    requests.push({id,input,opts});
    return {output:[
      {type:'web_search_call',status:'completed'},
      {type:'message',content:[{type:'output_text',text:'公開結果',annotations:[
        {type:'url_citation',url:'https://poe2db.tw/jp/Traps'},
        {type:'url_citation',url:'https://poe2db.tw.invalid/Traps'}
      ]}]}
    ]};
  };
  const result=await b.lookup('a','Freezing Trap');
  assert.equal(result.text,'公開結果');
  assert.deepEqual(result.links,['https://poe2db.tw/jp/Traps']);
  assert.match(JSON.stringify(requests[1].input),/Freezing Trap/);
  assert.doesNotMatch(JSON.stringify(requests[1].input),/秘密|image_url/);
  await assert.rejects(b.lookup('a','Freezing Trap'),/利用枠/);
  b.revoke('a');
  assert.equal(b.builds.has('a'),false);
  assert.equal(b.publicFacts.has('a'),false);
});
test('aborted image acquisition never starts the model request',async()=>{
  const {b,requests}=backend();
  const controller=new AbortController();
  b.hub.frame=async()=>{controller.abort();return 'data:image/jpeg;base64,AA==';};
  await assert.rejects(b.answer('a','これ見て',controller.signal));
  assert.deepEqual(requests,[]);
});
test('observe: silence when no meaningful event',async()=>{const {b}=backend();b.responses=async()=>fakeResponse('NONE');assert.equal(await b.observe('a','data:image/jpeg;base64,AA=='),null);});
