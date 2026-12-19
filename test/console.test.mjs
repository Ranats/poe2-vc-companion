import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {monitor,speechMonitor,micFilter,wakeCandidate} from '../src/console.mjs';

test('local gate drops isolated clicks and silence but forwards the beginning of a question',()=>{
  let now=0;
  const heard=[],feed=micFilter(pcm=>heard.push(pcm),()=>now);
  const quiet=Buffer.alloc(960),voice=Buffer.alloc(960,2);
  const click=Buffer.concat([voice,Buffer.alloc(24000)]);
  assert.equal(wakeCandidate(click),false);
  assert.ok(wakeCandidate(Buffer.alloc(14400,1)));
  feed(voice);
  for(let i=0;i<30;i++) feed(quiet);
  assert.equal(heard.length,0);
  now+=500;
  feed(quiet);
  for(let i=0;i<5;i++) feed(voice);
  assert.deepEqual(heard,[quiet,voice,voice,voice,voice,voice]);
  for(let i=0;i<100;i++) feed(quiet);
  assert.ok(heard.length<20);
});

test('only the interactive owner sees sanitized conversation text',()=>{
  let text='';
  const output={isTTY:true,write:s=>{text+=s;}};
  const log=monitor('me',output);
  log('me','発話','認識','指輪\nAPI_KEY=abc123\x1b[2J');
  log('friend','Lutia','音声','友人の回答');
  assert.match(text,/指輪/);
  assert.doesNotMatch(text,/abc123|\x1b|友人の回答/);
  assert.equal(text.trim().split('\n').length,2);
  assert.equal(monitor('me',{...output,isTTY:false}),undefined);
});

test('Discord segments are independent of VAD, respect remaining STT and abort',async()=>{
  const lines=[],c=new AbortController();
  let remaining=2,calls=0;
  const mic=speechMonitor({id:'me',trace:(...args)=>lines.push(args),signal:c.signal,gap:5,
    remaining:()=>remaining,transcribe:async(id,pcm)=>{calls++;assert.equal(pcm.length,9600);return '見える？';}});
  mic(Buffer.alloc(4800));mic(Buffer.alloc(4800));
  await wait(30);
  remaining=0;
  mic(Buffer.alloc(9600));
  await wait(30);
  remaining=1;
  mic(Buffer.alloc(9600));
  c.abort();
  await wait(15);
  assert.equal(calls,1);
  assert.match(JSON.stringify(lines),/見える？.*残り枠不足/);
});
