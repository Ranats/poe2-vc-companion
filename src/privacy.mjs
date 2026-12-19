export function redact(value) {
  return String(value)
    .replace(/(?:sk-(?:proj-|svcacct-)?[a-z0-9_-]{10,}|mfa\.[\w-]{15,}|[\w-]{20,}\.[\w-]{5,}\.[\w-]{15,})/gi, '[秘密情報]')
    .replace(/\b(?:bearer|bot)\s+[\w.-]{12,}/gi, '[認証情報]')
    .replace(/((?:[\w-]*?(?:token|password|api[_-]?key|secret)|パスワード|トークン|APIキー)["']?\s*(?:[=:：]|は)\s*)["']?[^"'\s,、。]+/gi, '$1[非表示]')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[メール]')
    .replace(/https?:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/gi, '[Webhook]')
    .replace(/\b\d{17,20}\b/g, '[ID]');
}

// Each entry expires independently. Reading a value never renews its lifetime.
export class Memory {
  #data = new Map();
  constructor(ttl=1800000, now=Date.now) { Object.assign(this,{ttl,now}); }
  set(id,value,lifetime=this.ttl) {
    this.delete(id);
    const ttl=Math.min(this.ttl,lifetime);
    if (ttl<=0) return;
    const timer = setTimeout(()=>this.delete(id),ttl);
    timer.unref();
    this.#data.set(id,{value,until:this.now()+ttl,timer});
  }
  get(id) {
    const item = this.#data.get(id);
    if (item && item.until<=this.now()) this.delete(id);
    else return item?.value;
  }
  has(id) { return this.get(id)!==undefined; }
  delete(id) {
    clearTimeout(this.#data.get(id)?.timer);
    this.#data.delete(id);
  }
}

// Only allocated for an explicitly opted-in talk window. No mixed channel audio.
export class MicTail {
  constructor(now=Date.now) { this.now=now; this.parts=[]; }
  add(pcm) {
    const at=this.now();
    this.parts.push({pcm:Buffer.from(pcm),at});
    while (this.parts.length>300 || this.parts[0]?.at<at-6000) this.parts.shift().pcm.fill(0);
  }
  take() {
    const audio=Buffer.concat(this.parts.filter(p=>p.at>=this.now()-6000).map(p=>p.pcm));
    this.clear();
    return audio.length>=600 ? audio.subarray(-288000) : null;
  }
  clear() {
    for (const p of this.parts) p.pcm.fill(0);
    this.parts.length=0;
  }
}

// Track only Bot-generated result posts in this process, including a send still in flight.
export class PostedResults {
  constructor(ttl) { this.ttl=ttl; this.items=new Set(); }
  async publish(id,send,remove) {
    if (!this.ttl) return;
    const entry={id};
    this.items.add(entry);
    const message=await send().catch(()=>null);
    if (!message) { this.items.delete(entry); return; }
    entry.messageId=message.id;
    entry.remove=remove;
    if (!this.items.has(entry)) return this.expire(entry);
    entry.timer=setTimeout(()=>this.expire(entry),this.ttl);
    entry.timer.unref();
  }
  expire(entry) {
    this.items.delete(entry);
    clearTimeout(entry.timer);
    if (entry.messageId) void entry.remove(entry.messageId).catch(()=>console.error('Botの結果投稿を削除できませんでした。'));
  }
  forget(id) { for (const entry of this.items) if (entry.id===id) this.expire(entry); }
}
