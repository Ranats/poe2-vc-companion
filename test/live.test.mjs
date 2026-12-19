import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter, once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {Budget, readConfig} from '../src/core.mjs';
import {LiveTurn} from '../src/live.mjs';

class Socket extends EventEmitter {
  readyState = 0;
  bufferedAmount = 0;
  sent = [];
  open() { this.readyState=1; this.emit('open'); }
  send(raw) {
    const event=JSON.parse(raw);
    this.sent.push(event);
    this.emit('sent',event);
    if(event.type==='session.close') queueMicrotask(()=>this.terminate());
  }
  inject(type, args={}) { this.emit('message',JSON.stringify({type,...args})); }
  terminate() {
    if(this.readyState===3)return;
    this.readyState=3;
    this.emit('close');
  }
}

function setup() {
  const socket=new Socket(), playback=[];
  let connections=0;
  const budget=new Budget({live:45});
  const live=new LiveTurn({
    config:{live:'gpt-live-1.1',key:'fixture',voice:'marin',liveWindow:45}, budget,
    player:{play(resource){playback.push(resource);resource.playStream.resume();}},
    allowed:id=>id==='111111111111111111',
    connect(url,opts){
      connections++;
      assert.equal(url,'wss://api.openai.com/v1/live/sessions');
      assert.match(opts.headers['OpenAI-Safety-Identifier'],/^[0-9a-f]{64}$/);
      return socket;
    }
  });
  return {socket,playback,live,budget,connections:()=>connections};
}
const id='111111111111111111';
const fragment=(socket,delta,start_ms,end_ms)=>socket.inject('session.input_transcript.delta',{delta,start_ms,end_ms});
const delegate=(socket,id,offset_ms)=>socket.inject('session.delegation.created',{delegation:{id,target:'client'},offset_ms});

function outgoing(socket,type,predicate=()=>true){
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{
      socket.off('sent',inspect);
      reject(Error('Missing outgoing '+type));
    },2500);
    function inspect(event){
      if(event.type!==type||!predicate(event))return;
      clearTimeout(timeout);
      socket.off('sent',inspect);
      resolve(event);
    }
    socket.on('sent',inspect);
  });
}

test('Live starts first, takes ongoing microphone input during playback, and handles successive delegations',async t=>{
  const {socket,playback,live,budget}=setup();
  const controller=new AbortController();
  t.after(()=>controller.abort());
  let mic, cleaned=false;
  const queries=[];
  const running=live.run({
    id, signal:controller.signal,
    onReady(capture){mic=capture;return()=>{cleaned=true;};},
    async delegate(query){queries.push(query);return {text:'確認した回答'};}
  });
  socket.open();
  assert.equal(socket.sent[0].type,'session.start');
  assert.equal(socket.sent[0].session.audio.format.rate,24000);
  assert.equal(socket.sent[0].session.delegation.type,'client');
  assert.equal(socket.sent.length,1);
  socket.inject('session.started');
  socket.inject('session.output_audio.delta',{delta:Buffer.alloc(960,1).toString('base64')});
  assert.equal(playback.length,1);
  const audio=Buffer.alloc(960,2);
  const fromMic=outgoing(socket,'session.input_audio.append',e=>e.audio===audio.toString('base64'));
  mic(audio);
  await fromMic;
  fragment(socket,'氷罠の',50,300);
  const first=outgoing(socket,'session.commentary.append',e=>e.delegation_id==='one');
  delegate(socket,'one',510);
  fragment(socket,'使い方は？',300,560);
  assert.equal((await first).content,'確認した回答');
  const second=outgoing(socket,'session.commentary.append',e=>e.delegation_id==='two');
  fragment(socket,'装備は何が必要？',2000,2450);
  delegate(socket,'two',2600);
  delegate(socket,'two',2600);
  await second;
  controller.abort();
  assert.deepEqual(await running,{heard:true});
  assert.deepEqual(queries,['氷罠の使い方は？','装備は何が必要？']);
  assert.equal(cleaned,true);
  assert.equal(socket.sent.at(-1).type,'session.close');
  assert.equal(budget.remaining('live'),0);
  await assert.rejects(live.run({id,onReady(){}}),/利用枠/);
});

test('a revoked session cancels in-flight backend work and cannot speak its result',async t=>{
  const {socket,live}=setup();
  const controller=new AbortController();
  const backend=new EventEmitter();
  t.after(()=>controller.abort());
  let backendSignal, completeBackend;
  const running=live.run({id,signal:controller.signal,onReady:()=>()=>{},delegate:(_question,signal)=>{
    backendSignal=signal;
    return new Promise(resolve=>{completeBackend=resolve;backend.emit('started');});
  }});
  socket.open();
  socket.inject('session.started');
  fragment(socket,'攻略を教えて',40,300);
  delegate(socket,'one',450);
  await once(backend,'started');
  controller.abort();
  await running;
  assert.equal(backendSignal.aborted,true);
  const count=socket.sent.length;
  completeBackend({text:'送信しない回答'});
  await sleep(10);
  assert.equal(socket.sent.length,count);
});

test('no credentials are needed for validated default limits and optional features',()=>{
  const config=readConfig({});
  assert.equal(config.wake,false);
  assert.equal(config.web,false);
  assert.equal(config.textAnswers,false);
  assert.equal(readConfig({MAX_LIVE_SECONDS:'0'}).limits.live,0);
  assert.throws(()=>readConfig({LIVE_WINDOW_SECONDS:'-1'}),/LIVE_WINDOW_SECONDS/);
});
