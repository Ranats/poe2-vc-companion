import test from 'node:test';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {once} from 'node:events';
import {PassThrough} from 'node:stream';
import {WebSocket,WebSocketServer} from 'ws';
import Opus from 'opusscript';
import {subscribeSpeaker} from '../src/discord.mjs';
import {RealtimeTurn} from '../src/realtime.mjs';
import {CaptureHub} from '../src/capture.mjs';
import {Backend} from '../src/backend.mjs';
import {VideoSource,route} from '../src/video.mjs';
import {Budget,readConfig} from '../src/core.mjs';
import {Metrics} from '../src/metrics.mjs';

const A='123456789012345678',B='223456789012345678';
const decode=url=>jpeg.decode(Buffer.from(url.split(',')[1],'base64'));
function tile(channel,n) {
  const width=320,height=180,data=Buffer.alloc(width*height*4,0);
  for (let i=0;i<width*height;i++) {
    data[i*4+channel]=i%width<160?250:90+n;
    data[i*4+3]=255;
  }
  return 'data:image/jpeg;base64,'+jpeg.encode({width,height,data},90).data.toString('base64');
}
const tiles=[[tile(0,0),tile(0,30)],[tile(1,0),tile(1,30)]];
async function setup(t) {
  let now=1000,crop=5;
  const active=new Set([A,B]);
  const rpc={use:async fn=>fn(async(type,d)=>{
    if (type==='GetSceneItemList') return {sceneItems:[{sceneItemEnabled:true,inputKind:'window_capture',sceneItemId:1,sourceName:'Discord'}]};
    if (type==='GetInputSettings') return {inputKind:'window_capture',inputSettings:{window:'View:Discord.exe'}};
    if (type==='GetSceneItemTransform') return {sceneItemTransform:{cropLeft:crop,cropTop:0,cropRight:0,cropBottom:0}};
    if (type==='GetSourceScreenshot') return {imageData:tiles[d.sourceName.endsWith(A)?0:1][(now/500)%2]};
    throw Error(type);
  })};
  const config=readConfig({SCREEN_MASKS:'0,0,20,100',REPLAY_SECONDS:'4'});
  const hub=new CaptureHub({now:()=>now,rpc,allowed:id=>active.has(id),streaming:()=>true,masks:config.masks,replayMs:config.replayMs});
  t.after(()=>hub.close());
  for (const id of [A,B]) {
    await hub.bind(id);
    assert.equal(hub.replay(id,true),false);
    hub.confirm(id);
    assert.equal(hub.recording(id),false);
    hub.replay(id,true);
  }
  const sample=async(n=5)=>{
    for (let j=0;j<n;j++) {
      await Promise.all([hub.sample(A),hub.sample(B)]);
      now+=500;
    }
  };
  const metrics=new Metrics(), budget=new Budget(config.limits);
  const backend=new Backend({config,hub,allowed:id=>active.has(id),metrics,budget});
  return {hub,backend,budget,metrics,sample,active,tick:ms=>{now+=ms;},now:()=>now,change:()=>crop++};
}

const answer=text=>({type:'message',content:[{type:'output_text',text}]});
const res=output=>({ok:true,json:async()=>({status:'completed',output,usage:{input_tokens:100,output_tokens:15}})});
const read=(video_id,overrides={})=>({type:'video_read_call',call_id:'read',id:'vrc1',video_id,execution:'client',
  status:'completed',start_seconds:0,end_seconds:1,modalities:['frames'],frames:{fps:2},compression:.05,...overrides});

test('voice and tools cannot read a game window; one manual photo is masked, expires and cannot be reused across a rebind',async t=>{
  let now=1000,reads=0;
  const local={owner:A,probe:async()=>'game',image:async()=>{reads++;return tiles[0][0];},close(){}};
  const hub=new CaptureHub({local,now:()=>now,allowed:()=>true,streaming:()=>true,snapshotMs:5000,
    masks:[{x:0,y:0,w:20,h:100}]});
  t.after(()=>hub.close());
  await hub.bind(A);
  assert.equal(await hub.snapshot(A),false);
  assert.equal(hub.confirm(A),true);
  assert.equal(hub.replay(A,true),false);
  await hub.sample(A);
  assert.equal(await hub.frame(A),null);
  assert.equal(reads,0);
  const first=hub.snapshot(A);
  assert.equal(await hub.snapshot(A),false);
  assert.equal(await first,true);
  assert.equal(hub.photoAge(A),0);
  const masked=await hub.frame(A);
  assert.ok(decode(masked).data[4]<10);
  assert.equal(await hub.frame(A),masked);
  assert.equal(await hub.frame(B),null);
  assert.equal(reads,1);
  const photo=hub.lease(A);
  assert.equal(await hub.snapshot(A),true);
  assert.ok(photo.aborted);
  const second=hub.lease(A);
  now+=5000;
  assert.equal(await hub.frame(A),null);
  assert.ok(second.aborted);
  assert.equal(reads,2);
  assert.equal(await hub.snapshot(A),true);
  await hub.bind(A);
  hub.confirm(A);
  assert.equal(await hub.frame(A),null);
  assert.equal(reads,3);
});

test('revocation during a direct photo prevents the late result from reaching the next session',async t=>{
  let finish;
  const hub=new CaptureHub({local:{owner:A,probe:async()=>'game',image:()=>new Promise(r=>{finish=r;}),close(){}},
    allowed:()=>true,streaming:()=>true});
  t.after(()=>hub.close());
  await hub.bind(A);
  hub.confirm(A);
  const pending=hub.snapshot(A);
  const read=hub.frame(A);
  hub.revoke(A);
  await hub.bind(A);
  hub.confirm(A);
  finish(tiles[0][0]);
  assert.equal(await pending,false);
  assert.equal(await read,null);
  assert.equal(await hub.frame(A),null);
});

test('a disappearing tooltip comes from the right speaker at speech onset, with no extra screenshot',async t=>{
  const {hub,backend,sample,now,change}=await setup(t);
  await sample(2);
  const askedAt=now()-500;
  const shown=await hub.frame(B,undefined,askedAt);
  await sample(2);
  assert.ok(shown && shown!==await hub.frame(B));
  let readCount=0;
  const rpc=hub.rpc;
  hub.rpc={use:(fn,signal)=>rpc.use(req=>fn((type,data)=>{
    if (type==='GetSourceScreenshot') readCount++;
    return req(type,data);
  }),signal)};
  let delivered;
  backend.transport=async(_,{body})=>{
    delivered=JSON.parse(body).input[0].content.find(x=>x.type==='input_image')?.image_url;
    return res([answer('装備の比較')]);
  };
  const result=await backend.answer(B,'この装備を見て',undefined,{at:askedAt+150});
  assert.match(result.visual,/発話開始の150 ms前/);
  assert.ok(delivered===shown);
  assert.equal(readCount,0);
  change();
  assert.equal(await hub.frame(B,undefined,askedAt),null);
  assert.equal(hub.ready(B),false);
});

test('loopback VC: two Opus speakers alternate over Realtime, matching only their own cropped OBS image', {timeout:8000},async t=>{
  const {hub,backend,metrics,active,budget}=await setup(t);
  const server=new WebSocketServer({host:'127.0.0.1',port:0});
  t.after(()=>new Promise(resolve=>{
    for (const client of server.clients) client.terminate();
    server.close(()=>resolve());
  }));
  await once(server,'listening');
  const images=[];
  backend.transport=async(_,{body})=>{
    const content=JSON.parse(body).input[0].content;
    const img=decode(content.find(v=>v.type==='input_image').image_url);
    images.push(img.data[400]>img.data[401]?A:B);
    return res([answer('装備の名前を確認しました')]);
  };
  server.on('connection',socket=>{
    const emit=(type,payload={})=>socket.send(JSON.stringify({type,...payload}));
    emit('session.created');
    let sent=false;
    socket.on('message',raw=>{
      const e=JSON.parse(raw);
      if(e.type==='session.update') emit('session.updated');
      if(e.type==='input_audio_buffer.append' && !sent && Buffer.from(e.audio,'base64').some(n=>n)) {
        sent=true;
        emit('input_audio_buffer.speech_started');
        emit('input_audio_buffer.speech_stopped');
        emit('response.done',{response:{id:'r0',status:'completed',output:[
          {type:'function_call',name:'ask_poe',call_id:'c0',arguments:JSON.stringify({question:'この装備を見て',user_id:A})}
        ]}});
      }
      if(e.type==='response.create') {
        emit('response.output_audio.delta',{response_id:'r1',item_id:'out',delta:Buffer.alloc(960,1).toString('base64')});
        emit('response.output_audio.done',{item_id:'out'});
      }
    });
  });
  const codec=new Opus(48000,2,2049);
  t.after(()=>codec.delete());
  for (const id of [B,A]) {
    const controller=new AbortController();
    t.after(()=>controller.abort());
    const player={play(resource){resource.playStream.resume();setImmediate(()=>controller.abort());},stop(){}};
    const mic=new PassThrough({objectMode:true});
    const receiver={subscribe(user){assert.equal(user,id);return mic;}};
    const turn=new RealtimeTurn({config:backend.config,metrics,budget,player,allowed:x=>active.has(x),
      connect:()=>new WebSocket('ws://127.0.0.1:'+server.address().port)});
    const task=turn.run({id,signal:controller.signal,onReady:onPcm=>{
      const stop=subscribeSpeaker(receiver,id,x=>active.has(x),{continuous:true,signal:controller.signal,onPcm,onEnd(){}});
      mic.write(codec.encode(Buffer.alloc(3840,7),960));
      return stop;
    },delegate:(text,signal,context)=>backend.answer(id,text,signal,context)});
    assert.ok((await task).heard);
    assert.ok(hub.ready(id));
  }
  assert.deepEqual(images,[B,A]);
});

test('Astra client video uses only speaker, requested interval and masked pixels in stateless tool continuations',async t=>{
  const {hub,backend,metrics,budget,sample,now}=await setup(t);
  await sample();
  assert.equal(metrics.input,0);
  let n=0;
  backend.transport=async(url,{body})=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    const req=JSON.parse(body);
    assert.equal(req.store,false);
    assert.equal(req.model,'gpt-6.3-astra');
    assert.deepEqual(req.tools,[{type:'video_read',execution:'client'}]);
    assert.deepEqual(req.include,['reasoning.encrypted_content']);
    const video_id=req.input[0].content.find(x=>x.type==='input_video_reference').video_id;
    assert.ok(video_id && video_id!==A);
    assert.doesNotMatch(body,/persistent|previous_response_id|audio_url|file_id|GoLive-/);
    const last=req.input.at(-1);
    n++;
    if (n===1) {
      assert.doesNotMatch(body,/data:image/);
      return res([{type:'video_metadata_call',execution:'client',video_id,call_id:'meta',id:'vm1'}]);
    }
    if (n===2) {
      assert.equal(last.type,'video_metadata_call_output');
      assert.deepEqual(last.output,{width:320,height:180,duration_seconds:2,source_fps:2,has_audio:false});
      return res([read(video_id,{frames:{fps:2,crop:{x:0,y:0,width:160,height:90},size:{width:80,height:45}}})]);
    }
    assert.equal(req.input.at(-2).compression,.05);
    assert.equal(last.type,'video_read_call_output');
    assert.deepEqual(last.output.frames.map(f=>f.timestamp_seconds),[0,.5]);
    for (const f of last.output.frames) {
      const p=decode(f.image_url);
      assert.equal(p.width,80);assert.equal(p.height,45);
      assert.ok(p.data[4]<10);
      assert.ok(p.data[4*65]>220 && p.data[4*65+1]<20);
    }
    return res([answer('本人の画面です')]);
  };
  const result=await backend.answer(A,'直前の2秒をリプレイして',undefined,{at:now()-500});
  assert.equal(result.text,'本人の画面です');
  assert.equal(result.visual,'リプレイから2枚を参照');
  assert.equal(n,3);
  assert.equal(metrics.input,300);assert.equal(budget.remaining('astra'),9);
  const b=decode(hub.clip(B).frames[0].image);
  assert.ok(b.data[4*120+1]>220 && b.data[4*120]<20);
  assert.ok(b.data[4]<10 && b.data[5]<10);
});

test('invalid time, excessive sample rate, invalid crop and foreign video IDs never disclose media',async t=>{
  const {hub,sample}=await setup(t);
  await sample(3);
  const source=new VideoSource(hub.clip(A));
  const reply=options=>source.reply(read(source.id,options),new AbortController().signal);
  await assert.rejects(reply({video_id:'foreign'}));
  for (const opts of [{start_seconds:-1},{end_seconds:0},{frames:{fps:500}},{modalities:['audio']},
    {frames:{fps:2,crop:{x:300,y:0,width:50,height:40}}}]) {
    const v=await reply(opts);
    assert.equal(typeof v.output,'string');
    assert.doesNotMatch(v.output,/base64/);
  }
  assert.equal(source.read,0);
});

test('rolling frame age, reset, rebind and revoked speaker fail closed without switching users',async t=>{
  const {hub,backend,sample,tick,active,now}=await setup(t);
  backend.transport=()=>assert.fail('unexpected network');
  await sample(10);
  const a=hub.clip(A),b=hub.clip(B);
  assert.ok(a.frames.every(f=>now()-f.at<4000));
  assert.ok(a.frames.length<=8);
  await hub.bind(A);
  assert.equal(a.signal.aborted,true);
  assert.equal(a.valid(),false);
  assert.equal(b.valid(),true);
  assert.match((await backend.answer(A,'今の死因は？')).text,/映像がありません/);
  tick(1500);assert.equal(hub.clip(B),null);
  active.delete(B);
  await assert.rejects(backend.answer(B,'動画見て'));
  hub.invalidate();
  assert.equal(b.signal.aborted,true);
  assert.equal(hub.bindings.size,0);
});

test('OBS changes between tool calls prevent buffered frames reaching Astra',async t=>{
  const {hub,backend,sample,change}=await setup(t);
  await sample(3);
  let count=0;
  backend.transport=async(url,{body})=>{
    count++;
    const video=JSON.parse(body).input[0].content.find(x=>x.type==='input_video_reference');
    change();
    return res([read(video.video_id)]);
  };
  await assert.rejects(backend.answer(A,'さっき何が起きた？'));
  assert.equal(count,1);
  assert.equal(hub.ready(A),false);
});

test('a source change while the final still answer is pending discards it without a second screenshot',async t=>{
  const {hub,backend,change}=await setup(t);
  hub.replay(A,false);
  const rpc=hub.rpc;
  let shots=0;
  hub.rpc={use:(fn,signal)=>rpc.use(req=>fn((type,data)=>{
    if (type==='GetSourceScreenshot') shots++;
    return req(type,data);
  }),signal)};
  backend.transport=async(_,{body})=>{
    assert.ok(JSON.parse(body).input[0].content.some(c=>c.type==='input_image'));
    change();
    return res([answer('stale answer')]);
  };
  await assert.rejects(backend.answer(A,'この指輪はどう？'));
  assert.equal(hub.ready(A),false);
  assert.equal(hub.ready(B),true);
  assert.equal(backend.history.has(A),false);
  assert.equal(shots,1);
});

test('a source change during automatic research prevents reuse of the frame and search terms',async t=>{
  const {hub,backend,change}=await setup(t);
  backend.config.web=backend.config.autoResearch=true;
  let calls=0;
  backend.transport=async(_,{body})=>{
    calls++;
    const req=JSON.parse(body);
    assert.equal(req.text?.format?.name,'public_terms');
    change();
    return res([answer('{"terms":["Divine Orb"]}')]);
  };
  await assert.rejects(backend.answer(A,'これいくら？'));
  assert.equal(calls,1);
  assert.equal(hub.ready(A),false);
  assert.equal(backend.history.has(A),false);
});

test('a change during web search stops the old image being sent again for synthesis',async t=>{
  const {hub,backend,change}=await setup(t);
  backend.config.web=backend.config.autoResearch=true;
  const requests=[];
  backend.transport=async(_,{body})=>{
    const data=JSON.parse(body);
    requests.push(data);
    if (requests.length===1) return res([answer('{"terms":["Divine Orb"]}')]);
    change();
    return res([{type:'web_search_call',status:'completed'},answer('stale source')]);
  };
  await assert.rejects(backend.answer(A,'これいくら？'));
  assert.deepEqual(requests.map(r=>r.input[0].content.some(c=>c.type==='input_image')),[true,false]);
  assert.equal(requests[1].tools[0].type,'web_search');
  assert.equal(hub.ready(A),false);
});

test('a delayed get_screen tool result is rejected after a source switch',async t=>{
  const {hub,backend,change}=await setup(t);
  let calls=0;
  backend.transport=async(_,{body})=>{
    const req=JSON.parse(body);
    if (++calls===1) return res([{type:'function_call',name:'get_screen',call_id:'s',arguments:'{}'}]);
    assert.equal(req.input.at(-1).output[0].type,'input_image');
    change();
    return res([answer('stale item')]);
  };
  await assert.rejects(backend.answer(A,'装備を比較したい'));
  assert.equal(calls,2);
  assert.equal(hub.ready(A),false);
  assert.equal(backend.history.has(A),false);
});

test('a follow-up cannot send a previous visual answer from a different OBS source',async t=>{
  const {hub,backend,change}=await setup(t);
  hub.onRevoke=id=>backend.clearContext(id);
  let requests=0;
  backend.transport=async()=>{requests++;return res([answer('previous item')]);};
  assert.equal((await backend.answer(A,'この指輪はどう？')).screenDerived,true);
  change();
  await assert.rejects(backend.answer(A,'耐性は足りるかな？'));
  assert.equal(requests,1);
  assert.equal(backend.history.has(A),false);
  assert.equal(hub.ready(A),false);
});

test('a source change after the final replay read invalidates the answer',async t=>{
  const {hub,backend,change,sample,now}=await setup(t);
  await sample(4);
  let calls=0;
  backend.transport=async(_,{body})=>{
    const req=JSON.parse(body);
    const video=req.input[0].content.find(x=>x.type==='input_video_reference');
    if (++calls===1) return res([read(video.video_id)]);
    change();
    return res([answer('stale replay')]);
  };
  await assert.rejects(backend.answer(A,'今の死因は？',undefined,{at:now()-500}));
  assert.equal(calls,2);
  assert.equal(hub.ready(A),false);
  assert.equal(backend.history.has(A),false);
});

test('a periodic alert is dropped if its OBS source has changed during analysis',async t=>{
  const {hub,backend,change}=await setup(t);
  const frame=await hub.frame(A);
  backend.transport=async()=>{
    change();
    return res([answer(JSON.stringify({event:'quest',confidence:.99,evidence:'quest',message:'stale alert'}))]);
  };
  await assert.rejects(backend.observe(A,frame,hub.lease(A)));
  assert.equal(hub.ready(A),false);
});

test('native audio is inline WAV for the explicit sound question only, no screen or hidden second API',async t=>{
  const {backend}=await setup(t);
  const requests=[];
  backend.transport=async(_,{body})=>{requests.push(JSON.parse(body));return res([answer('聞こえました')]);};
  const audio=Buffer.alloc(24000,5);
  assert.match((await backend.answer(A,'この音は？')).text,/audio/);
  await backend.answer(A,'氷罠の基本は？',undefined,{audio});
  await backend.answer(A,'この音は？',undefined,{audio});
  assert.equal(requests.length,2);
  assert.equal(requests[0].model,'gpt-6.2-sol');
  assert.doesNotMatch(JSON.stringify(requests[0]),/audio_url/);
  assert.equal(requests[1].model,'gpt-6.3-astra');
  assert.doesNotMatch(JSON.stringify(requests[1]),/image_url|video_id/);
  const wav=requests[1].input[0].content.at(-1);
  assert.equal(wav.type,'input_audio');
  assert.match(wav.audio_url,/^data:audio\/wav;base64,UklGR/);
  assert.equal(route('なんで今やられた？').video,true);
});

test('watch event must be structured, legible and above threshold; current STT uses languages[]',async t=>{
  const {backend,metrics}=await setup(t);
  const event={event:'danger',confidence:.91,evidence:'警告',message:'警告が出ています'};
  backend.transport=async(_,{body})=>{
    if (body instanceof FormData) {
      assert.deepEqual(body.getAll('languages[]'),['ja']);
      assert.equal(body.has('language'),false);
      return {ok:true,json:async()=>({text:'GPT',usage:{seconds:1}})};
    }
    assert.equal(JSON.parse(body).text.format.strict,true);
    return res([answer(JSON.stringify(event))]);
  };
  assert.equal((await backend.observe(A,tiles[0][0])).event,'danger');
  event.confidence=.89;
  assert.equal(await backend.observe(A,tiles[0][0]),null);
  event.confidence=1;event.evidence='';
  assert.equal(await backend.observe(A,tiles[0][0]),null);
  assert.equal(await backend.transcribe(A,Buffer.alloc(48000)),'GPT');
  assert.equal(metrics.sttSeconds,1);
});
