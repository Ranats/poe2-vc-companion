import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import {PassThrough} from 'node:stream';
import {setTimeout as wait} from 'node:timers/promises';
import Opus from 'opusscript';
import {subscribeSpeaker,command} from '../src/discord.mjs';
import {RealtimeTurn} from '../src/realtime.mjs';
import {LiveTurn} from '../src/live.mjs';
import {readConfig,Budget} from '../src/core.mjs';
import {Metrics} from '../src/metrics.mjs';
import {keyAction,localName,mono16} from '../src/local.mjs';

test('local wake and owner toggle distinguish aliases, mentions, pending consent and other speakers',()=>{
  for(const s of ['ルティア','ミミック','ジーピーティー']) assert.equal(localName(s+'聞こえる'),s);
  for(const s of ['ティア','ミミ','ミミックの倒し方','あのルティア','error']) assert.equal(localName(s),null);
  assert.equal(mono16(Buffer.alloc(960)).length,640);
  assert.equal(keyAction({ready:true}),'start');
  assert.equal(keyAction({active:true,owner:true,busy:true}),'stop');
  for(const state of [{ready:false},{ready:true,blocked:true},{ready:true,active:true,owner:false,busy:true}])
    assert.equal(keyAction(state),'busy');
});

test('a locally matched utterance enters Realtime as original audio once, without a guessed transcript',async t=>{
  const {run,start,ws,controller}=setup(t);
  const pcm=Buffer.alloc(48000,4);
  const task=run({pcm});
  start();
  const messages=ws.sent.filter(e=>e.type==='conversation.item.create');
  assert.equal(messages.length,1);
  assert.deepEqual(messages[0].item.content,[{type:'input_audio',audio:pcm.toString('base64')}]);
  assert.equal(ws.sent.filter(e=>e.type==='response.create').length,1);
  controller.abort();
  await task;
});

class Socket extends EventEmitter {
  readyState=1; bufferedAmount=0; sent=[];
  send(raw){const e=JSON.parse(raw);this.sent.push(e);this.emit(e.type,e);}
  inject(type,args={}){this.emit('message',JSON.stringify({type,...args}));}
  close(){this.terminate();}
  terminate(){if(this.readyState!==3){this.readyState=3; this.emit('close');}}
}
const A='111111111111111111',B='222222222222222222';
function setup(t,Voice=RealtimeTurn,trace) {
  const metrics=new Metrics();
  const ws=new Socket(),config=readConfig({}),budget=new Budget(config.limits);
  const played=[];
  const player={play(r){played.push(r);r.playStream.resume();},stop(){this.stopped=true;}};
  const allowed=id=>id===A;
  const turn=new Voice({metrics,config,budget,player,allowed,trace,connect(url,opts) {
    assert.match(opts.headers['OpenAI-Safety-Identifier'],/^[\da-f]{64}$/);
    if (Voice===RealtimeTurn) assert.equal(url,'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1');
    return ws;
  }});
  const controller=new AbortController();
  t.after(()=>controller.abort());
  const run=opts=>turn.run({id:A,signal:controller.signal,onReady:()=>()=>{},...opts});
  const start=()=>{ws.inject('session.created');ws.inject('session.updated');};
  const done=(id,output=[])=>ws.inject('response.done',{response:{id,status:'completed',output,usage:{
    input_tokens:10,output_tokens:2,input_token_details:{audio_tokens:10},output_token_details:{audio_tokens:2}}}});
  const call={type:'function_call',name:'ask_poe',arguments:'{"question":"今の音は？","user_id":"other"}',call_id:'c1'};
  return {ws,metrics,player,controller,run,played,start,done,call,budget};
}

test('Discord commands serialize and both user-specific Opus streams decode separately, revocation stops one',async t=>{
  const defs=command.toJSON().options;
  assert.ok(defs.length<=25 && defs.some(s=>s.name==='replay'));
  const streams=new Map(),heard=[],consent=new Set([A,B]);
  const receiver={subscribe(id){const s=new PassThrough({objectMode:true});streams.set(id,s);return s;}};
  const codec=new Opus(48000,2,2049);
  t.after(()=>codec.delete());
  for (const id of [A,B]) {
    const c=new AbortController();
    t.after(()=>c.abort());
    subscribeSpeaker(receiver,id,key=>consent.has(key),{signal:c.signal,continuous:true,
      onPcm:b=>heard.push([id,b.length]),onEnd(){}});
  }
  const frame=codec.encode(Buffer.alloc(3840,2),960);
  streams.get(B).write(frame);
  streams.get(A).write(frame);
  consent.delete(A);
  streams.get(A).write(frame);
  streams.get(B).write(frame);
  await wait(10);
  assert.deepEqual(heard,[[B,960],[A,960],[B,960]]);
  assert.equal(streams.get(A).destroyed,true);
});

test('wake starts one Realtime conversation and a follow-up delegates the new question',async t=>{
  const {run,ws,start,done,controller,call}=setup(t);
  const asked=[];
  let mic;
  const task=run({question:'聞こえてる？',onReady:fn=>{mic=fn;},
    delegate:async q=>{asked.push(q);return {text:'確認しました'};}});
  start();
  assert.equal(ws.sent.filter(e=>e.type==='response.create').length,1);
  assert.equal(ws.sent.find(e=>e.type==='conversation.item.create').item.content[0].text,'聞こえてる？');
  done('hello');
  mic(Buffer.alloc(960,1));
  ws.inject('input_audio_buffer.speech_started');
  ws.inject('input_audio_buffer.speech_stopped');
  done('second',[{...call,arguments:JSON.stringify({question:'この指輪を評価して'})}]);
  await wait(5);
  assert.deepEqual(asked,['この指輪を評価して']);
  assert.equal(ws.sent.filter(e=>e.type==='response.create').length,2);
  controller.abort();
  await task;
});

test('only an idle follow-up window can pass to another speaker',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:1000});
  let now=1000,sendMic,canYield,answer;
  t.mock.method(performance,'now',()=>now);
  const {run,ws,start,player,played,done,call,controller}=setup(t);
  const task=run({
    onReady:(capture,idle)=>{sendMic=capture;canYield=idle;},
    delegate:()=>new Promise(resolve=>{answer=resolve;})
  });
  start();
  const tick=ms=>{now+=ms;t.mock.timers.tick(ms);};
  assert.equal(canYield(),false,'first question has not been answered');
  const speak=id=>{
    ws.inject('response.created',{response:{id}});
    const chunk={response_id:id,item_id:id,delta:Buffer.alloc(960).toString('base64')};
    ws.inject('response.output_audio.delta',chunk);
    player.state={resource:played.at(-1)};
    ws.inject('response.output_audio.done',chunk);
    done(id);
    tick(100);
    assert.equal(canYield(),false,'Discord is still playing');
    player.state={status:'idle'};
    tick(20);
    assert.equal(canYield(),true);
  };
  speak('first');
  sendMic(Buffer.alloc(960,1));
  tick(500);
  assert.equal(canYield(),false,'new packets precede server speech detection');
  ws.inject('input_audio_buffer.speech_started');
  tick(1000);
  assert.equal(canYield(),false,'active speech');
  ws.inject('input_audio_buffer.speech_stopped');
  tick(20);
  assert.equal(canYield(),false,'reply pending');
  done('lookup',[call]);
  tick(2000);
  assert.equal(canYield(),false,'research pending');
  answer({text:'確認しました'});
  await Promise.resolve();
  assert.equal(canYield(),false,'waiting for synthesized answer');
  speak('second');
  controller.abort();
  assert.equal(canYield(),false);
  await task;
});

test('Realtime waits a fresh 45s after research and each Discord playback, charging only elapsed extension',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:1000});
  const {run,ws,start,player,played,done,call,budget}=setup(t);
  let answer;
  const task=run({question:'相場は？',delegate:()=>new Promise(resolve=>{answer=resolve;})});
  start();
  done('lookup',[call]);
  const tick=ms=>t.mock.timers.tick(ms);
  tick(50000);
  assert.equal(ws.readyState,1);
  answer({text:'調べました'});
  await Promise.resolve();
  for (const id of ['first','second']) {
    ws.inject('response.created',{response:{id}});
    const chunk={response_id:id,item_id:id,delta:Buffer.alloc(960).toString('base64')};
    ws.inject('response.output_audio.delta',chunk);
    player.state={resource:played.at(-1)};
    ws.inject('response.output_audio.done',chunk);
    done(id);
    tick(12000);
    player.state={status:'idle'};
    tick(20);
    tick(44900);
    assert.equal(ws.readyState,1);
    if (id==='first') {
      ws.inject('input_audio_buffer.speech_started');
      tick(3000);
      assert.equal(ws.readyState,1);
      ws.inject('input_audio_buffer.speech_stopped');
    }
  }
  tick(120);
  assert.equal(ws.readyState,3);
  assert.deepEqual(await task,{heard:true});
  assert.ok([282,283].includes(budget.remaining('live')));
});

for (const scenario of ['completed','incomplete','revoked','generating']) {
  test('Realtime drains Discord after input deadline: '+scenario,async t=>{
    t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:1000});
    const log=[];
    const {run,ws,start,player,played,controller,done,budget}=setup(t,RealtimeTurn,(...args)=>log.push(args));
    assert.ok(budget.take('live',405)); // Hard process limit still ends input mid-playback.
    let stopped=0,mic;
    const task=run({onReady:fn=>{mic=fn;return ()=>stopped++;}});
    start();
    t.mock.timers.tick(40000);
    ws.inject('response.created',{response:{id:'r'}});
    const chunk={response_id:'r',item_id:'i',delta:Buffer.alloc(9600).toString('base64')};
    ws.inject('response.output_audio.delta',chunk);
    player.state={resource:played[0]};
    if (scenario==='incomplete') {
      ws.inject('response.done',{response:{id:'r',status:'incomplete',status_details:{reason:'max_output_tokens'}}});
      assert.match(JSON.stringify(log),/max_output_tokens/);
    } else if (scenario!=='generating') {
      ws.inject('response.output_audio.done',chunk);
      done('r');
    }
    t.mock.timers.tick(5000);
    assert.equal(stopped,1);
    const count=ws.sent.length;
    mic(Buffer.alloc(960));
    assert.equal(ws.sent.length,count);
    assert.equal(ws.readyState,1);
    assert.ok(!player.stopped);
    if (scenario==='revoked') controller.abort();
    else {
      if (scenario==='generating') {
        ws.inject('response.output_audio.delta',chunk);
        ws.inject('response.output_audio.done',chunk);
        done('r');
        assert.match(JSON.stringify(log),/受信 400 ms/);
      }
      t.mock.timers.tick(1000);
      assert.ok(!player.stopped);
      player.state={status:'idle'};
      t.mock.timers.tick(40);
    }
    assert.equal(ws.readyState,3);
    assert.deepEqual(await task,{heard:true});
    assert.equal(stopped,1);
  });
}

test('Realtime adds only a short VAD tail and does not send silence throughout idle time',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const {run,ws,start,controller}=setup(t);
  let mic,now=100;
  t.mock.method(performance,'now',()=>now);
  const task=run({onReady:fn=>{mic=fn;}});
  start();
  const sent=()=>ws.sent.filter(e=>e.type==='input_audio_buffer.append').length;
  t.mock.timers.tick(5000);
  assert.equal(sent(),0);
  mic(Buffer.alloc(960,3));
  now+=100;
  t.mock.timers.tick(3000);
  assert.equal(sent(),46);
  t.mock.timers.tick(30000);
  assert.equal(sent(),46);
  mic(Buffer.alloc(960,2));
  assert.equal(sent(),47);
  controller.abort();
  await task;
});

test('daily limit blocks further tools and mic while the last answer drains',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const {run,ws,start,player,played,done,call,budget,metrics}=setup(t);
  budget.daily={remaining:()=>metrics.usd>0?0:2};
  let mic,requests=0;
  const task=run({onReady:fn=>{mic=fn;},delegate:async()=>requests++});
  start();
  ws.inject('response.created',{response:{id:'r'}});
  const chunk={response_id:'r',item_id:'i',delta:Buffer.alloc(960).toString('base64')};
  ws.inject('response.output_audio.delta',chunk);
  player.state={resource:played[0]};
  ws.inject('response.output_audio.done',chunk);
  done('r',[call]);
  const before=ws.sent.length;
  mic(Buffer.alloc(960,1));
  assert.equal(ws.sent.length,before);
  assert.equal(requests,0);
  assert.ok(!player.stopped);
  player.state={status:'idle'};
  t.mock.timers.tick(30);
  assert.equal(ws.readyState,3);
  await task;
});

test('Realtime reports VAD and spoken replies without late cancelled output',async t=>{
  const log=[];
  const {run,ws,start,controller}=setup(t,RealtimeTurn,(...args)=>log.push(args));
  const task=run({});
  start();
  ws.inject('response.created',{response:{id:'a'}});
  ws.inject('input_audio_buffer.speech_started');
  ws.inject('input_audio_buffer.speech_stopped');
  ws.inject('response.output_audio_transcript.done',{response_id:'a',transcript:'stale'});
  ws.inject('response.created',{response:{id:'b'}});
  ws.inject('response.output_audio_transcript.done',{response_id:'b',transcript:'聞こえています'});
  controller.abort();
  await task;
  assert.match(JSON.stringify(log),/発話を検出.*発話終了.*聞こえています/);
  assert.doesNotMatch(JSON.stringify(log),/stale/);
});

test('a 10s follow-up survives Discord bursts when the Windows send timer runs at 30ms',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const {run,ws,start,controller,done,call}=setup(t);
  let mic,asked;
  const task=run({question:'ルティア',onReady:fn=>{mic=fn;},delegate:async q=>{asked=q;return {text:'確認済み'};}});
  start();
  done('hello');
  ws.inject('input_audio_buffer.speech_started');
  // 20 ms PCM packets, but only two timer callbacks per 60 ms of incoming speech.
  const packets=[];
  for (let i=0;i<500;i++) {
    const packet=Buffer.alloc(960,i%250+1);
    packets.push(packet);
    mic(packet);
    if (i%3!==0) t.mock.timers.tick(20);
  }
  ws.inject('input_audio_buffer.speech_stopped');
  const question='レベル7のスキルジェムを拾った。ポイズントラップって使える？';
  done('second',[{...call,arguments:JSON.stringify({question})}]);
  controller.abort();
  await task;
  assert.equal(asked,question);
  const sent=ws.sent.filter(e=>e.type==='input_audio_buffer.append').map(e=>Buffer.from(e.audio,'base64'));
  assert.equal(Buffer.concat(sent).equals(Buffer.concat(packets)),true);
});

test('Realtime waits for session.updated, streams mic, truncates on interruption and drops stale audio',async t=>{
  const {run,ws,controller,played,player,metrics}=setup(t);
  let mic,clean=false;
  const task=run({onReady:fn=>{mic=fn;return()=>{clean=true;};}});
  ws.inject('session.created');
  assert.equal(ws.sent[0].session.audio.input.turn_detection.interrupt_response,true);
  assert.equal(mic,undefined);
  ws.inject('session.updated');
  const input=once(ws,'input_audio_buffer.append',{signal:AbortSignal.timeout(1000)});
  mic(Buffer.alloc(960,9));
  assert.equal((await input)[0].audio,Buffer.alloc(960,9).toString('base64'));
  ws.inject('input_audio_buffer.speech_stopped');
  ws.inject('response.created',{response:{id:'r'}});
  const out={response_id:'r',item_id:'item-a',content_index:0,delta:Buffer.alloc(4800,2).toString('base64')};
  ws.inject('response.output_audio.delta',out);
  assert.equal(played.length,1);
  ws.inject('input_audio_buffer.speech_started');
  assert.equal(player.stopped,true);
  assert.deepEqual(ws.sent.at(-1),{type:'conversation.item.truncate',item_id:'item-a',content_index:0,audio_end_ms:0});
  ws.inject('input_audio_buffer.speech_stopped');
  ws.inject('response.output_audio.delta',out);
  assert.equal(played.length,1);
  assert.match(metrics.report(),/発話終了/);
  controller.abort();
  assert.deepEqual(await task,{heard:true});
  assert.ok(clean);
});

test('Realtime only passes mic samples in the opted-in session and returns only the trusted function result',async t=>{
  const {run,ws,controller,start,done,call,metrics}=setup(t);
  let mic;
  const delegated=[];
  const task=run({nativeAudio:true,onReady:fn=>{mic=fn;},delegate:async(q,s,c)=>{
    delegated.push([q,c.audio?.length,c.at]);return {text:'音の確認結果'};}});
  start();
  ws.inject('input_audio_buffer.speech_started');
  mic(Buffer.alloc(960,3));
  const [padding]=await once(ws,'input_audio_buffer.append',{signal:AbortSignal.timeout(1000)});
  assert.equal(padding.audio,Buffer.alloc(960).toString('base64'),'silence after the real packet lets VAD finish');
  ws.inject('input_audio_buffer.speech_stopped');
  const follow=once(ws,'response.create',{signal:AbortSignal.timeout(1000)});
  done('r1',[call]);done('r1',[call]);
  await follow;
  assert.equal(delegated.length,1);
  assert.equal(delegated[0][0],'今の音は？');
  assert.ok(delegated[0][1]>=960 && delegated[0][2]>0);
  assert.equal(ws.sent.at(-2).item.call_id,'c1');
  assert.equal(metrics.input,10);
  controller.abort();await task;
});

test('Realtime discards a late delegated answer on a correction or withdrawal',async t=>{
  for (const interrupt of [true,false]) {
    const {run,ws,controller,start,done,call}=setup(t);
    let release,signal;
    const task=run({delegate:(_q,s,c)=>{signal=s;assert.equal(c.audio,undefined);return new Promise(resolve=>{release=resolve;});}});
    start();done('r1',[call]);
    if (interrupt) ws.inject('input_audio_buffer.speech_started');
    else controller.abort();
    assert.equal(signal.aborted,true);
    release({text:'old-sensitive-answer'});
    await wait(5);
    assert.doesNotMatch(JSON.stringify(ws.sent),/old-sensitive-answer/);
    controller.abort();await task;
  }
});

test('GPT-Live bills final cumulative usage only once even after local cancellation',async t=>{
  const {run,ws,controller,metrics}=setup(t,LiveTurn);
  const task=run({});
  ws.emit('open');ws.inject('session.started');
  for(const seconds of [10,11]) ws.inject('session.usage.updated',{usage:{seconds}});
  controller.abort();await task;
  assert.equal(ws.sent.at(-1).type,'session.close');
  ws.inject('session.closed',{usage:{seconds:12}});
  assert.equal(metrics.liveSeconds,12);
  assert.equal(metrics.unknown,0);
  assert.ok(Math.abs(metrics.usd-.01)<1e-10);
});
