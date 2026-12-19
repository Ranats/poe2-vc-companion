import fs from 'node:fs/promises';
import path from 'node:path';
export const voiceIdentity='あなたはLutia（ルティア）というAIです。「ミミック」「GPT」もあなたの呼び名です。名前だけで呼ばれたら短く返事をしてください。';
// Only accept a name at the start. In particular, ティア and the player mimi are not aliases.
const address=/^(?:ね[えぇー]+[、,。.!?\s]*)?(?:ルティア|るてぃあ|lutia|ミミック|みみっく|mimic|(?:チャット\s*)?(?:g\s*p\s*t|ジー\s*ピー\s*ティー?)|AIさん|エーアイさん)(?![a-z0-9_])/iu;
export function wakeQuestion(text) {
  const input=text.normalize('NFKC').trim();
  const prefix=address.exec(input);
  if (!prefix) return null;
  const rest=input.slice(prefix[0].length);
  if (/^\s*(?:の|が|って|という|とか|を|は(?!じめ)|に(?:ついて|聞)|だ(?:った|よ)|じゃ|から)/u.test(rest)) return null;
  // Strip only the salutation, leaving item names, numbers and other content untouched.
  return rest.replace(/^[、,。.!?:\s]+/u,'') || 'ルティア';
}
export function wake(text) { return wakeQuestion(text)!==null; }
export function needsScreen(text) { return /これ|この|それ|その|画面|見て|拾[っい]|落ちた|ドロップ|ツールチップ|インベントリ|今の装備|今のパッシブ|this|my screen|look at|picked up|dropped/i.test(text); }
export function everyoneConsented(states, channelId, botId, consent) {
  let botPresent = false, humanPresent = false;
  for (const state of states) {
    if (state.channelId !== channelId) continue;
    if (state.id === botId) botPresent = true;
    else if (!state.member?.user.bot) {
      if (!consent.has(state.id)) return false;
      humanPresent = true;
    }
  }
  return botPresent && humanPresent;
}
export function stereo48ToMono24(src) {
  const n=Math.floor(src.length/8), out=Buffer.alloc(n*2);
  for(let i=0;i<n;i++){const o=i*8; out.writeInt16LE(Math.trunc((src.readInt16LE(o)+src.readInt16LE(o+2)+src.readInt16LE(o+4)+src.readInt16LE(o+6))/4),i*2);}
  return out;
}
export function mono24ToStereo48(src) {
  const n=Math.floor(src.length/2), out=Buffer.alloc(n*8);
  for(let i=0;i<n;i++){const v=src.readInt16LE(i*2);for(let j=0;j<4;j++)out.writeInt16LE(v,i*8+j*2);} return out;
}
export function wav(pcm) {
  const h=Buffer.alloc(44);h.write('RIFF');h.writeUInt32LE(36+pcm.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22);h.writeUInt32LE(24000,24);h.writeUInt32LE(48000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34);h.write('data',36);h.writeUInt32LE(pcm.length,40);return Buffer.concat([h,pcm]);
}
export class Budget {
  constructor(limits,daily){this.limits=limits;this.daily=daily;this.used={};}
  get blocked(){return this.daily?.remaining()===0;}
  take(k,n=1){
    if (!Number.isFinite(n)||n<=0||n>this.remaining(k)) return false;
    this.used[k]=(this.used[k]||0)+n;
    return true;
  }
  remaining(k){
    if (this.blocked) return 0;
    const limit=this.limits[k]??0;
    if (this.daily && limit>0 && (k==='live'||k==='stt')) return Infinity;
    return Math.max(0,limit-(this.used[k]||0));
  }
}
export function within(root,file){const rel=path.relative(root,file);return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);}
const deny=/(?:^|[\\/])(?:\.git|\.env[^\\/]*|\.state|node_modules|\.ssh|(?:private|secrets?|credentials?|tokens?|keys?)(?:\.[^\\/]*)?)(?:[\\/]|$)/i;
const ext=/\.(md|txt|json|csv|rst)$/i;
function terms(t){ const s=t.toLowerCase().normalize('NFKC');return new Set([...(s.match(/[a-z0-9_+-]{2,}/g)||[]),...(s.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)||[]).flatMap(x=>Array.from({length:Math.max(0,x.length-1)},(_,i)=>x.slice(i,i+2)))]); }
export async function searchResearch(root,allow,query,limit=4){
  if(!root||!allow.length)return [];
  let base;try{base=await fs.realpath(root);}catch{return [];}
  const files=new Set();let bytes=0, visited=0;
  async function visit(p, explicit=false){
    if(++visited>1500||files.size>=100||deny.test(path.relative(base,p)))return;
    let st;try{st=await fs.lstat(p);}catch{return;} if(st.isSymbolicLink())return;
    const real=await fs.realpath(p).catch(()=>null);if(!real||!within(base,real)||deny.test(path.relative(base,real)))return;
    if(st.isDirectory()){
      for(const e of (await fs.readdir(real).catch(()=>[])).sort()){
        if(visited>=1500||files.size>=100)break;
        await visit(path.join(real,e));
      }
    } else if(st.isFile()&&!files.has(real)&&(ext.test(real)||explicit&&/\.(py|lua)$/i.test(real))&&st.size<=2_000_000&&bytes+st.size<=8_000_000){
      files.add(real);bytes+=st.size;
    }
  }
  for(const entry of allow){const p=path.resolve(base,entry);if(within(base,p))await visit(p,true);}
  const q=terms(query);const hits=[];
  for(const p of files){
    const body=await fs.readFile(p,'utf8').catch(()=>null);if(body===null)continue;
    const lines=body.split(/\r?\n/);const name=path.relative(base,p).replaceAll('\\','/');
    for(let i=0;i<lines.length;i+=18){const excerpt=lines.slice(i,i+25).join('\n').slice(0,2200);const ts=terms(name+' '+excerpt);const score=[...q].filter(x=>ts.has(x)).length;if(score)hits.push({path:name,line_start:i+1,line_end:Math.min(lines.length,i+25),excerpt,score});}
  }
  return hits.sort((a,b)=>b.score-a.score).slice(0,limit);
}

export function readConfig(env) {
  function integer(key, fallback, min, max) {
    const value = Number(env[key] ?? fallback);
    if (!Number.isSafeInteger(value) || value < min || value > max) throw Error('設定値を確認してください: '+key);
    return value;
  }
  const dailyUsd=env.DAILY_USD_LIMIT;
  if (dailyUsd!==undefined && (!/^\d{1,4}(\.\d{1,2})?$/.test(dailyUsd) ||
      !integer('USAGE_DAYS',0,1,90))) throw Error('DAILY_USD_LIMIT はドル単位・小数2桁までです。');
  const version = env.GAME_VERSION || '1.0';
  if (!/^\d+(?:\.\d+){1,3}[a-z]?$/.test(version)) throw Error('GAME_VERSION の形式を確認してください。');
  const voiceApi = env.VOICE_API || 'realtime';
  const realtime=env.REALTIME_MODEL || 'gpt-realtime-2.1';
  if (!['gpt-realtime-2.1','gpt-realtime-2.1-mini'].includes(realtime)) throw Error('REALTIME_MODEL を確認してください。');
  for (const field of ['BACKEND_MODEL','TRANSCRIBE_MODEL','LIVE_MODEL']) {
    if (env[field] && !/^gpt-[a-z0-9.-]{1,40}$/.test(env[field])) throw Error(field+' を確認してください。');
  }
  const hotkey=env.LUTIA_HOTKEY || 'off';
  const snapshotKey=env.LUTIA_SNAPSHOT_KEY || 'F9';
  if (!['off','F9'].includes(snapshotKey)) throw Error('LUTIA_SNAPSHOT_KEY は F9 または off です。');
  if (env.OBS_STREAM_ANALYSIS && !['0','1'].includes(env.OBS_STREAM_ANALYSIS)) throw Error('OBS_STREAM_ANALYSIS は 0 または 1 です。');
  if (env.OBS_STREAM_ANALYSIS==='1' && !env.OBS_WS_PASSWORD?.trim()) throw Error('配信分析には OBS_WS_PASSWORD が必要です。');
  if (env.OBS_FRIEND_ID && !/^\d{17,20}$/.test(env.OBS_FRIEND_ID)) throw Error('OBS_FRIEND_ID の形式を確認してください。');
  integer('USAGE_DAYS',0,0,90);
  if (!['off','F8','Ctrl+Alt+L','Ctrl+Shift+L'].includes(hotkey)) throw Error('LUTIA_HOTKEY を確認してください。');
  if (!['realtime','live'].includes(voiceApi)) throw Error('VOICE_API は realtime または live です。');
  const masks = (env.SCREEN_MASKS || '').split(';').filter(Boolean).map(rect=>{
    const values = rect.split(',').map(v=>v.trim());
    const [x,y,w,h] = values.map(Number);
    if (values.length!==4 || !values.every(v=>/^\d{1,3}$/.test(v)) || !w || !h || x+w>100 || y+h>100)
      throw Error('SCREEN_MASKS は x,y,幅,高さ をパーセント単位で指定してください。');
    return {x,y,w,h};
  });
  if (masks.length>8) throw Error('SCREEN_MASKS は8個までです。');
  // A shared channel exception is a single, pinned guild/text/voice triple.
  // Changing the host configuration must not silently move the exception.
  const pair=env.DISCORD_SHARED_PAIR?.trim();
  let sharedVoiceId;
  if (pair) {
    const ids=pair.split(':');
    if (ids.length!==3 || new Set(ids).size!==3 || !ids.every(id=>/^\d{17,20}$/.test(id)) ||
        ids[0]!==env.DISCORD_GUILD_ID || ids[1]!==env.DISCORD_TEXT_CHANNEL_ID)
      throw Error('DISCORD_SHARED_PAIR に設定済みサーバーID:テキストID:VCのIDを指定してください。');
    sharedVoiceId=ids[2];
  }
  return {
    sharedVoiceId,dailyUsd:dailyUsd===undefined?undefined:Number(dailyUsd),
    voiceApi,hotkey,snapshotKey,obsStream:env.OBS_STREAM_ANALYSIS==='1',realtime,masks,
    snapshotMs:integer('SNAPSHOT_SECONDS',30,5,90)*1000,
    replayMs:integer('REPLAY_SECONDS', 12, 4, 20)*1000,
    historyMs:integer('MEMORY_MINUTES', 30, 0, 180)*60000,
    postMs:sharedVoiceId ? 0 : integer('DISCORD_RESULT_TTL_SECONDS',0,0,86400)*1000,
    watchConfidence:integer('WATCH_CONFIDENCE_PERCENT', 90, 1, 100)/100,
    watchCooldown:integer('WATCH_COOLDOWN_SECONDS', 180, 30, 3600)*1000,
    key:env.OPENAI_API_KEY?.trim(), model:env.BACKEND_MODEL || 'gpt-6.2-sol',
    stt:env.TRANSCRIBE_MODEL || 'gpt-transcribe', live:env.LIVE_MODEL || 'gpt-live-1.1',
    voice:env.LIVE_VOICE || 'marin', version,
    root:env.RESEARCH_ROOT || '', allow:(env.RESEARCH_ALLOW || '').split(',').map(s=>s.trim()).filter(Boolean),
    liveWindow:integer('LIVE_WINDOW_SECONDS', 45, 15, 90),
    watchInterval:integer('WATCH_INTERVAL_SECONDS', 90, 30, 3600) * 1000,
    screenBindingMs:integer('SCREEN_BIND_MINUTES', 15, 1, 120) * 60000,
    web:env.WEB_SEARCH === '1', autoResearch:env.WEB_SEARCH==='1' && env.AUTO_RESEARCH==='1',
    wake:env.WAKE_STT === '1', textAnswers:!sharedVoiceId && env.DISCORD_TEXT_ANSWERS === '1',
    limits:{
      live:integer('MAX_LIVE_SECONDS', 450, 0, 36000),
      stt:integer('MAX_STT_SECONDS', 180, 0, 36000),
      backend:integer('MAX_BACKEND_CALLS', 24, 0, 1000),
      astra:integer('MAX_ASTRA_CALLS', 12, 0, 100),
      web:integer('MAX_WEB_REQUESTS', 5, 0, 100),
      watch:integer('MAX_WATCH_SCANS', 6, 0, 100)
    }
  };
}
