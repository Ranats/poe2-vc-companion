// Green follows the lifetime of the Discord mic subscription, not model output.
export function listeningState({joined,consent,blocked,active,listening,wake,ready,key,testOnly}) {
  if (!joined) return null;
  if (!consent) return '⚪ Lutia｜同意待ち';
  if (testOnly) return '⚪ Lutia｜音声テスト';
  if (blocked) return '🔴 Lutia｜受付停止';
  if (listening) return '🟢 Lutia｜会話相手は呼びかけ不要';
  if (active) return '🔵 Lutia｜処理中';
  if (wake && ready) return '🟡 Lutia｜呼びかけ待ち';
  return '⚪ Lutia｜'+(key?key+'・':'')+'/poe talk';
}

export function indicatorNick(name,state){
  return state ? String.fromCodePoint(state.codePointAt(0))+name : null;
}

// A custom nickname belongs to the server. Only reclaim our own indicator after a crash.
export function managedNick(name,nick){
  return nick==null || ['⚪','🔴','🟢','🔵','🟡'].some(dot=>nick===dot+name);
}

// Coalesce rapid transitions while Discord is still processing an earlier change.
export function nicknameWriter(initial,write,onError) {
  let applied=initial,desired=initial,pending,retryAt=0;
  async function flush(){
    while (desired!==applied) {
      const next=desired;
      try { await write(next); applied=next; }
      catch (e) {
        retryAt=Date.now()+30000;
        onError(e);
        return;
      }
    }
  }
  return value=>{
    desired=value;
    if (!pending && (desired===null || Date.now()>=retryAt) && desired!==applied)
      pending=flush().finally(()=>{pending=null;});
    return pending;
  };
}
