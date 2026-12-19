import {redact} from './privacy.mjs';

// 24 kHz mono signed PCM. Count energy per 20 ms so one loud click is insufficient.
function voicedBytes(pcm) {
  let bytes=0;
  for (let start=0; start<pcm.length; start+=960) {
    const end=Math.min(start+960,pcm.length);
    let sum=0;
    for (let i=start;i+1<end;i+=2) sum+=pcm.readInt16LE(i)**2;
    if (sum>=(end-start)/2*65**2) bytes+=end-start;
  }
  return bytes;
}
export const wakeCandidate=pcm=>pcm.length>=12000 && voicedBytes(pcm)>=5760;

export function micFilter(forward,now=performance.now.bind(performance)) {
  let last=-Infinity,open=false,quiet=0,buffer=[],size=0,voiced=0;
  const reset=()=>{buffer=[];size=voiced=quiet=0;open=false;};
  return pcm=>{
    const at=now();
    if (at-last>220) reset();
    last=at;
    const active=voicedBytes(pcm);
    if (open) {
      quiet=active?0:quiet+pcm.length;
      if (quiet>=9600) return reset();
      return forward(pcm);
    }
    buffer.push({pcm,active});
    size+=pcm.length;
    voiced+=active;
    while (size>11520 && buffer.length>1) {
      const old=buffer.shift();
      size-=old.pcm.length;
      voiced-=old.active;
    }
    if (voiced<3840) return;
    open=true;
    for (const part of buffer) forward(part.pcm);
    buffer=[];
  };
}

function clean(text) {
  return redact(String(text).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ')
    .replace(/\s+/g,' ').trim()).slice(0,1800);
}

// Never send conversational diagnostics to redirected stdout or the usage ledger.
export function monitor(owner,output=process.stdout) {
  if (!output.isTTY) return;
  return (id,label,summary,body)=>{
    try {
      const time=new Date().toLocaleTimeString('ja-JP',{hour12:false});
      const who=!id?'':id===owner?' 自分':' 参加者';
      const text=body && id===owner?'  '+clean(body):'';
      output.write(time+'  ['+clean(label)+']'+who+'  '+clean(summary)+text+'\n');
    } catch { /* Terminal availability must not determine voice delivery. */ }
  };
}

// Independent of server VAD: even speech missed by the model can be diagnosed.
// Reuse the same transcription budget and revoke on session end.
export function speechMonitor({id,trace,signal,transcribe,remaining,gap=750}) {
  let parts=[],bytes=0,timer,seq=0,exhausted=false;
  const clear=()=>{clearTimeout(timer);parts=[];bytes=0;};
  signal.addEventListener('abort',clear,{once:true});
  async function flush() {
    if (!bytes || signal.aborted) return clear();
    const pcm=Buffer.concat(parts);
    clear();
    if (pcm.length<4800) return;
    const n=++seq;
    trace(id,'Discord','発話 #'+n+' を受信 '+(pcm.length/48000).toFixed(1)+'秒');
    if (remaining()<Math.ceil(pcm.length/48000)) {
      if (!exhausted) trace(id,'文字起こし','残り枠不足。会話中の音声応答は継続');
      exhausted=true;
      return;
    }
    try {
      const text=await transcribe(id,pcm,signal);
      if (!signal.aborted) trace(id,'発話',text?'#'+n+' 文字起こし':'#'+n+' 認識できず',text);
    } catch {
      if (!signal.aborted) trace(id,'文字起こし','#'+n+' 取得失敗');
    } finally {pcm.fill(0);}
  }
  return pcm=>{
    if (signal.aborted) return;
    if (!bytes) trace(id,'Discord','マイク音声の受信開始');
    parts.push(Buffer.from(pcm));
    bytes+=pcm.length;
    clearTimeout(timer);
    if (bytes>=48000*12) void flush();
    else timer=setTimeout(flush,gap);
  };
}
