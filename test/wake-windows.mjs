import Opus from 'opusscript';
import {setTimeout as wait} from 'node:timers/promises';
import {localControls} from '../src/local.mjs';
import {stereo48ToMono24} from '../src/core.mjs';
import {wakeCandidate} from '../src/console.mjs';
const controls=await localControls('F8',()=>{},console.log,{onSnapshot(){}});
try {
  for(let n=0;n<100 && !controls.ready;n++) await wait(50);
  if(!controls.ready) throw Error('日本語の認識を開始できません');
  const samples=await controls.samples();
  const times=[];
  let hit=0,positive=0,falseAlarm=0;
  for(const line of samples){
    const [rate,text,b64]=line.split(' ');
    const expected=/^(ルティア|ミミック|ジーピーティー)(?:、|$)/.exec(text)?.[1];
    const codec=new Opus(48000,2,2049);
    const frames=[];
    try {
      const data=Buffer.from(b64,'base64');
      for(let i=0;i<data.length+3840;i+=3840){
        const chunk=Buffer.alloc(3840);
        data.subarray(i,i+3840).copy(chunk);
        frames.push(stereo48ToMono24(codec.decode(codec.encode(chunk,960))));
      }
    } finally {codec.delete();}
    const pcm=Buffer.concat(frames);
    const start=performance.now();
    const got=wakeCandidate(pcm)?await controls.detect(pcm,new AbortController().signal):null;
    times.push(Math.round(performance.now()-start));
    if(expected) {positive++; if(expected===got) hit++;}
    else if(got) falseAlarm++;
    if((expected??null)!==got) console.log(rate,text,'=>',got);
  }
  times.sort((a,b)=>a-b);
  console.log({hit,positive,falseAlarm,negative:samples.length-positive,medianMs:times[Math.floor(times.length/2)],p95Ms:times[Math.ceil(times.length*.95)-1]});
  if(hit<positive*0.75 || falseAlarm || samples.length!==60) process.exitCode=1;
} finally {controls.close();}
