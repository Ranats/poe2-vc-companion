import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {wakeQuestion} from './core.mjs';

export function localName(text) {
  const name=/^(ルティア|ミミック|ジーピーティー)/u.exec(text)?.[1];
  return name && wakeQuestion(text)!==null ? name : null;
}
export function mono16(pcm) {
  const out=Buffer.alloc(Math.floor(pcm.length/6)*4);
  for(let i=0,j=0;j<out.length;i+=6,j+=4) {
    const mid=pcm.readInt16LE(i+2);
    out.writeInt16LE(Math.round((2*pcm.readInt16LE(i)+mid)/3),j);
    out.writeInt16LE(Math.round((2*pcm.readInt16LE(i+4)+mid)/3),j+2);
  }
  return out;
}
export function keyAction({active,owner,ready,blocked,busy}) {
  if (active && owner) return 'stop';
  return !busy && ready && !blocked?'start':'busy';
}

export async function localControls(key,onKey,log,{onSnapshot,wake=true}={}) {
  if(process.platform!=='win32') throw Error('Windows only');
  const {SystemRoot,TEMP,TMP,USERPROFILE,APPDATA,LOCALAPPDATA}=process.env;
  const options={windowsHide:true,env:{SystemRoot,TEMP,TMP,USERPROFILE,APPDATA,LOCALAPPDATA}};
  const dir=await mkdtemp(join(tmpdir(),'LutiaWake-'));
  const exe=join(dir,'LocalWake.exe');
  const cleanup=async()=>{await unlink(exe).catch(()=>{});await rmdir(dir).catch(()=>{});};
  try {
    await promisify(execFile)(join(SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),[
      '/nologo','/optimize+','/codepage:65001','/out:'+exe,
      '/r:'+join(SystemRoot,'Microsoft.NET/assembly/GAC_MSIL/System.Speech/v4.0_4.0.0.0__31bf3856ad364e35/System.Speech.dll'),
      fileURLToPath(new URL('./LocalWake.cs',import.meta.url))],{...options,timeout:12000});
  } catch(e) {await cleanup();throw e;}
  const child=spawn(exe,[key,onSnapshot?'F9':'off',wake?'wake':'no-wake'],{...options,stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:child.stdout});
  let ready=false,registered=false,snapshotRegistered=false,closed=false,seq=0;
  const pending=new Map();
  function close(){
    if(closed) return;
    closed=true;
    ready=registered=snapshotRegistered=false;
    for(const resolve of pending.values()) resolve(null);
    child.stdin.end();
    const timer=setTimeout(()=>{if(child.exitCode===null) child.kill();},1000);
    timer.unref();
  }
  child.once('error',close);
  child.stdin.on('error',close);
  child.once('close',()=>{if(!closed)log('ローカル操作が停止しました');close();void cleanup();});
  lines.on('line',line=>{
    if(closed) return;
    if(line==='ready'){ready=true;log('日本語のローカル認識準備完了');}
    else if(line==='registered'){registered=true;log(key+' 登録成功');}
    else if(line==='snapshot-registered'){snapshotRegistered=true;log('F9 登録成功・許可後にゲーム窓を1枚撮影');}
    else if(line==='snapshot-conflict') log('F9 登録失敗・ほかのアプリと競合しています。');
    else if(line==='snapshot' && snapshotRegistered) onSnapshot?.();
    else if(line==='conflict') log(key+' 登録失敗・ほかのアプリと競合。/poe talk を使用');
    else if(line==='unavailable') log('日本語認識が使用できません。音声での起動は無効');
    else if(line==='key') onKey();
    else {
      const [index,result]=line.split(' ',2);
      if(result==='error') log('ローカル音声認識エラー');
      pending.get(Number(index))?.(localName(result||''));
    }
  });
  return {
    get ready(){return ready;},get registered(){return registered;},get snapshotRegistered(){return snapshotRegistered;},close,
    async samples(){
      const source=spawn(exe,['samples'],{...options,stdio:['ignore','pipe','ignore']});
      const output=[];
      const end=new Promise((resolve,reject)=>{
        source.once('error',reject);
        source.once('close',code=>code?reject(Error('日本語の合成音声が使用できません')):resolve());
      });
      for await(const line of createInterface({input:source.stdout})) output.push(line);
      await end;
      return output;
    },
    beep(tone){if(registered || snapshotRegistered) child.stdin.write(tone+'\n');},
    detect(pcm,signal){
      if(!ready || signal.aborted || pending.size>=4 || pcm.length>576000) return Promise.resolve(null);
      return new Promise(resolve=>{
        const id=++seq;
        const end=result=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);pending.delete(id);resolve(result);};
        const cancel=()=>end(null);
        const timer=setTimeout(cancel,3500);
        pending.set(id,end);
        signal.addEventListener('abort',cancel,{once:true});
        child.stdin.write(id+' '+mono16(pcm).toString('base64')+'\n');
      });
    }
  };
}
