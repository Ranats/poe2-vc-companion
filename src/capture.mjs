import {createHash,randomUUID} from 'node:crypto';
import {pixels} from './pixels.mjs';

// OBS WebSocket 5.x, using only its documented read-only requests.
// No Discord user token, client modification, or extra player-side sharing.
const sha=s=>createHash('sha256').update(s).digest('base64');
export function obsAuthentication(password,salt,challenge){return sha(sha(password+salt)+challenge);}
export function sceneName(id){if(!/^\d{17,20}$/.test(id))throw Error('invalid Discord ID');return `GoLive-${id}`;}
export function jpegData(value){if(typeof value!=='string'||value.length>3_000_000)return null;const m=/^data:image\/jpe?g;base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value);if(!m)return null;const b=Buffer.from(m[1],'base64');if(b.length<100||b[0]!==255||b[1]!==216||b.at(-2)!==255||b.at(-1)!==217)return null;return 'data:image/jpeg;base64,'+m[1];}
export class ObsRpc {
 constructor({url='ws://127.0.0.1:4455',password,makeSocket=u=>new WebSocket(u)}) {
   const u=URL.parse(url);
   if (!u || u.protocol!=='ws:' || !['127.0.0.1','localhost','[::1]'].includes(u.hostname) ||
       u.username || u.password || u.pathname!=='/' || u.search || u.hash)
     throw Error('OBS_WS_URL にはこのPCの ws://127.0.0.1:4455 などを指定してください。');
   if (!password?.trim()) throw Error('OBS_WS_PASSWORD が必要です。');
   Object.assign(this,{url:u.href,password,makeSocket});
 }
 async use(fn,signal){signal?.throwIfAborted();const ws=this.makeSocket(this.url);const pending=new Map();let settle,fail;const identified=new Promise((r,j)=>{settle=r;fail=j;});let closed=false;
 const abort=()=>{if(closed)return;closed=true;fail(Error('OBS connection closed'));for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('OBS connection closed'));}pending.clear();try{ws.close();}catch{}};
 const handshake=setTimeout(abort,4000);
 ws.addEventListener('error',abort);ws.addEventListener('close',abort);signal?.addEventListener('abort',abort,{once:true});
 ws.addEventListener('message',e=>{try{const {op,d}=JSON.parse(e.data);if(op===0){if(!d.authentication)throw Error('OBS authentication must be enabled');ws.send(JSON.stringify({op:1,d:{rpcVersion:1,authentication:obsAuthentication(this.password,d.authentication.salt,d.authentication.challenge),eventSubscriptions:0}}));}else if(op===2){clearTimeout(handshake);settle();}else if(op===7){const p=pending.get(d.requestId);if(!p)return;pending.delete(d.requestId);clearTimeout(p.timer);if(d.requestStatus?.result)p.resolve(d.responseData||{});else p.reject(Error('OBS request rejected'));}}catch{abort();}});
 const request=(requestType,requestData={})=>new Promise((resolve,reject)=>{if(closed)return reject(Error('OBS disconnected'));const requestId=randomUUID();const timer=setTimeout(()=>{pending.delete(requestId);reject(Error('OBS request timeout'));},3500);pending.set(requestId,{resolve,reject,timer});try{ws.send(JSON.stringify({op:6,d:{requestType,requestId,requestData}}));}catch{clearTimeout(timer);pending.delete(requestId);reject(Error('OBS send failed'));}});
 try{await identified;return await fn(request);}finally{clearTimeout(handshake);signal?.removeEventListener('abort',abort);abort();}
 }
}
// Require one visible window-capture input of the official desktop Discord client.
// A scene's crop is set manually in OBS and checked by both host and streamer.
export async function fingerprint(request,scene){const {sceneItems}=await request('GetSceneItemList',{sceneName:scene});if(!Array.isArray(sceneItems)||sceneItems.length!==1)throw Error('scene must have exactly one Discord window capture');const item=sceneItems[0];if(item.sceneItemEnabled!==true||item.inputKind!=='window_capture'||item.isGroup)throw Error('scene requires one enabled window_capture input');const {inputKind,inputSettings}=await request('GetInputSettings',{inputName:item.sourceName});if(inputKind!=='window_capture'||!/:discord\.exe$/i.test(inputSettings?.window||''))throw Error('capture must target Discord.exe');const {sceneItemTransform}=await request('GetSceneItemTransform',{sceneName:scene,sceneItemId:item.sceneItemId});if(!sceneItemTransform||!(sceneItemTransform.cropLeft+sceneItemTransform.cropRight+sceneItemTransform.cropTop+sceneItemTransform.cropBottom>0))throw Error('crop to the individual Go Live video tile');return createHash('sha256').update(JSON.stringify({itemId:item.sceneItemId,sourceName:item.sourceName,inputSettings,sceneItemTransform})).digest('hex');}
// Only inspect the scene structure. Diagnostics never take a screenshot,
// print a window title/Discord ID or modify a user's OBS configuration.
export async function checkScenes(request,friendId) {
  const {scenes}=await request('GetSceneList');
  const wanted=friendId && sceneName(friendId);
  const candidates=scenes.filter(s=>/^GoLive-\d{17,20}$/.test(s.sceneName) && (!wanted || s.sceneName===wanted));
  const results=[];
  for (const scene of candidates) {
    try {
      await fingerprint(request,scene.sceneName);
      results.push(true);
    } catch { results.push(false); }
  }
  return results;
}

export class CaptureHub {
 constructor({rpc,local,allowed,streaming,trace,onRevoke,ttl=900000,now=Date.now,masks=[],replayMs=12000,snapshotMs=30000}){
   Object.assign(this,{rpc,local,allowed,streaming,trace,onRevoke,ttl,now,masks,replayMs,snapshotMs});
   this.bindings=new Map();
 }
 isLocal(id){return Boolean(this.local && this.local.owner===id);}
 eligible(id){return (this.isLocal(id)||Boolean(this.rpc))&&this.allowed(id)&&this.streaming(id);}
 source(id,scene,signal){
   return this.isLocal(id)?this.local.probe(signal):this.rpc.use(req=>fingerprint(req,scene),signal);
 }
 ready(id){
   const binding=this.bindings.get(id);
   return this.eligible(id)&&binding?.confirmed===true&&binding.expires>this.now();
 }
 invalidate(){for(const id of this.bindings.keys()) this.revoke(id);}
 revoke(id){
   const binding=this.bindings.get(id);
   clearTimeout(binding?.timer);
   this.#discardPhoto(binding);
   binding?.life.abort();
   this.replay(id,false);
   this.bindings.delete(id);
   if (binding?.confirmed) this.onRevoke?.(id);
 }
 lease(id){
   const b=this.bindings.get(id);
   return b?.photo ? AbortSignal.any([b.life.signal,b.photo.life.signal]) : b?.life.signal;
 }
 #discardPhoto(binding) {
   const photo=binding?.photo;
   if (!photo) return;
   binding.photo=null;
   clearTimeout(photo.timer);
   photo.life.abort();
   photo.image=null;
 }
 photoAge(id) {
   const b=this.bindings.get(id);
   if (!b?.photo?.image || !this.ready(id)) return null;
   const age=this.now()-b.photo.at;
   if (age>=0 && age<this.snapshotMs) return age;
   this.#discardPhoto(b);
   return null;
 }
 // Only the Windows hotkey callback may call this. A voice request, model tool,
 // replay timer or watch scan can never cause a direct game-window read.
 async snapshot(id,signal) {
   const b=this.bindings.get(id);
   if (!this.isLocal(id) || !this.ready(id) || signal?.aborted || b.photo?.busy) return false;
   this.#discardPhoto(b);
   const photo=b.photo={at:this.now(),life:new AbortController(),busy:true};
   const scope=AbortSignal.any([b.life.signal,photo.life.signal,...(signal?[signal]:[])]);
   photo.timer=setTimeout(()=>{if(b.photo===photo) this.#discardPhoto(b);},this.snapshotMs);
   photo.timer.unref();
   try {
     photo.pending=this.#readLocal(id,b,scope);
     const result=await photo.pending;
     if (scope.aborted || b.photo!==photo || !this.ready(id)) return false;
     if (!result) throw Error('PoE2 frame unavailable');
     photo.image=result.image;
     return this.photoAge(id)!==null;
   } catch {
     if (!scope.aborted && this.bindings.get(id)===b) this.revoke(id);
     return false;
   } finally {
     photo.busy=false;
     photo.pending=null;
     if (!photo.image && b.photo===photo) this.#discardPhoto(b);
   }
 }
 async #readLocal(id,b,signal) {
   const image=jpegData(await this.local.image(b.hash,false,signal));
   return image && !signal.aborted && this.ready(id) ? pixels({image,check:true,masks:this.masks}) : null;
 }
 replay(id,enabled) {
   const b=this.bindings.get(id);
   if (!b) return false;
   b.reel?.controller.abort();
   b.reel=null;
   if (enabled && !this.isLocal(id) && this.ready(id)) b.reel={controller:new AbortController(),frames:[],busy:false};
   return Boolean(b.reel);
 }
 recording(id){return this.ready(id) && Boolean(this.bindings.get(id)?.reel);}
 async sample(id) {
   const b=this.bindings.get(id);
   if (!b) return;
   if (!this.ready(id)) return this.replay(id,false);
   const reel=b.reel;
   if (!reel) return;
   const at=this.now();
   reel.frames=reel.frames.filter(f=>at-f.at<this.replayMs);
   if (reel.busy) return;
   reel.busy=true;
   try {
     const frame=await this.#readStream(id,reel.controller.signal,true);
     if (b.reel!==reel || !this.ready(id)) return;
     const last=reel.frames.at(-1);
     if (!frame || (last && (at-last.at>1100 || last.width!==frame.width || last.height!==frame.height))) reel.frames=[];
     if (frame && this.now()-at<1000) reel.frames.push({...frame,at});
     while (reel.frames.length>40 || reel.frames.reduce((n,f)=>n+f.image.length,0)>12000000) reel.frames.shift();
   } finally {reel.busy=false;}
 }
 clip(id,end,seconds=6) {
   if (!this.recording(id)) return null;
   const b=this.bindings.get(id), reel=b.reel;
   const now=this.now();
   end=Math.min(end??now,now);
   const frames=reel.frames.filter(f=>f.at<=end && end-f.at<Math.min(seconds,8)*1000 && now-f.at<this.replayMs);
   const last=frames.at(-1);
   if (frames.length<2 || end-last.at>1100 || now-reel.frames.at(-1).at>1400) return null;
   const valid=()=>this.recording(id) && b.reel===reel && this.bindings.get(id)===b;
   return {frames,valid,signal:reel.controller.signal,width:last.width,height:last.height};
 }
 async verify(id,signal) {
   const b=this.bindings.get(id);
   if (!this.ready(id)) return false;
   try {
     const hash=await this.source(id,b.scene,signal);
     if (this.bindings.get(id)!==b || signal?.aborted) return false;
     if (hash===b.hash) return this.ready(id);
   } catch {}
   if (this.bindings.get(id)===b && !signal?.aborted) this.revoke(id);
   return false;
 }
 async bind(id, signal) {
   if (!this.eligible(id)) throw Error('配信または同意を確認できません。');
   this.revoke(id);
   const binding = {scene:sceneName(id), hash:null, confirmed:false, expires:0, life:new AbortController()};
   this.bindings.set(id, binding);
   try {
     binding.hash = await this.source(id,binding.scene,AbortSignal.any([binding.life.signal,...(signal?[signal]:[])]));
     if (signal?.aborted || this.bindings.get(id)!==binding || !this.eligible(id)) throw Error('登録中に共有状態が変わりました。');
     binding.expires = this.now()+this.ttl;
     binding.timer=setTimeout(()=>{if (this.bindings.get(id)===binding) this.revoke(id);},this.ttl);
     binding.timer.unref();
   } catch (error) {
     if (this.bindings.get(id)===binding) this.revoke(id);
     throw error;
   }
 }
 confirm(id) {
   const binding = this.bindings.get(id);
   if (!binding?.hash || binding.expires<=this.now() || !this.eligible(id)) return false;
   binding.confirmed = true;
   this.trace?.(id,'画面',this.isLocal(id)?'PoE2を登録（画像はまだ未取得）':'OBSを登録（画像はまだ未取得）');
   return true;
 }
 async frame(id,signal,askedAt,onSource){
   if (this.isLocal(id)) {
     const b=this.bindings.get(id),photo=b?.photo;
     if (!photo || !this.ready(id) || signal?.aborted) return null;
     if (photo.pending) await photo.pending.catch(()=>null);
     if (signal?.aborted || b.photo!==photo || this.photoAge(id)===null) return null;
     if (!await this.verify(id,signal) || b.photo!==photo || this.photoAge(id)===null) return null;
     this.trace?.(id,'画面','手動撮影済みの画像を参照');
     onSource?.('手動撮影（参照時点で約'+Math.floor((this.now()-photo.at)/1000)+'秒前）');
     return photo.image;
   }
   // With replay consent, prefer what was visible when the speaker started
   // asking, before ASR and delegation latency let the tooltip disappear.
   if (this.recording(id) && Number.isFinite(askedAt)) {
     const b=this.bindings.get(id),reel=b.reel;
     const frame=reel.frames.findLast(f=>f.at<=askedAt && askedAt-f.at<=900 && this.now()-f.at<this.replayMs);
     if (frame) {
       if (!await this.verify(id,signal) || signal?.aborted || b.reel!==reel ||
           !reel.frames.includes(frame) || this.now()-frame.at>=this.replayMs) return null;
       this.trace?.(id,'画面','発話時の配信を参照（'+(askedAt-frame.at)+' ms前）');
       onSource?.('発話開始の'+(askedAt-frame.at)+' ms前の配信');
       return frame.image;
     }
   }
   const ready=this.ready(id);
   const frame=await this.#readStream(id,signal,false);
   this.trace?.(id,'画面','OBS '+(frame?'取得成功 '+frame.width+'×'+frame.height:
     !this.streaming(id)?'共有なし':!ready?'未登録・未許可・期限切れ':
     signal?.aborted?'取得中断・許可失効':'取得失敗（黒画面・ウィンドウ変更など）'));
   if (frame) onSource?.('質問の処理時に取得した配信');
   return frame?.image || null;
 }
 async #readStream(id, signal, small) {
   if (this.isLocal(id) || !this.rpc) return null;
   const binding = this.bindings.get(id);
   const current = () => !signal?.aborted&&this.ready(id)&&this.bindings.get(id)===binding;
   if (!current()) return null;
   try {
     return await this.rpc.use(async req=>{
       if (!current()) return null;
       if (await fingerprint(req,binding.scene)!==binding.hash) throw Error('OBS source changed');
       if (!current()) return null;
       const {imageData} = await req('GetSourceScreenshot',{
         sourceName:binding.scene, imageFormat:'jpg', imageWidth:small?960:1280, imageHeight:small?540:720, imageCompressionQuality:small?82:88
       });
       if (!current()) return null;
       if (await fingerprint(req,binding.scene)!==binding.hash) throw Error('OBS source changed');
       const image=jpegData(imageData);
       const result=current() && image ? await pixels({image,check:true,masks:this.masks}) : null;
       return current() ? result : null;
     }, signal);
   } catch {
     if (!signal?.aborted&&this.bindings.get(id)===binding) this.revoke(id);
     return null;
   }
 }
 close(){this.invalidate();return this.local?.close();}
}
