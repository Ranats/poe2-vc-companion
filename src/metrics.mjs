// Standard USD/1M tokens, 2026-12-19. https://developers.openai.com/api/docs/pricing
// No user identifiers or content in this ledger.
const rates = {
  'gpt-6.1-terra':[[1,5,.05,1.25],[2,7.5,.1,2.5]],
  'gpt-6-luna':[[.1,.5,.01,.125],[.2,.75,.02,.25]],
  'gpt-6.2-sol':[[2,10,.1,2.5],[4,15,.2,5]],
  'gpt-6.3-astra':[[8,40,.4,10],[16,60,.8,20]]
};
// Audio/text/image input, cached audio/text/image, audio/text output.
const voiceRates={
  'gpt-realtime-2.1':[32,4,5,.4,.4,.5,64,24],
  'gpt-realtime-2.1-mini':[10,.6,.8,.3,.06,.08,20,2.4]
};
const ok = n=>Number.isFinite(n)&&n>=0;
export function tokenCost(model,u) {
  if (!ok(u?.input_tokens) || !ok(u.output_tokens)) return null;
  if (Object.hasOwn(voiceRates,model)) {
    const [audio,text,image,cAudio,cText,cImage,oAudio,oText]=voiceRates[model];
    const i=u.input_token_details, o=u.output_token_details;
    if (!i || !o || (i.cached_tokens && !i.cached_tokens_details)) return null;
    const c=i.cached_tokens_details || {};
    if ((i.text_tokens||0)+(i.audio_tokens||0)+(i.image_tokens||0)!==u.input_tokens) return null;
    const kinds=['audio_tokens','text_tokens','image_tokens'];
    if (kinds.some(k=>!ok(i[k]??0)||!ok(c[k]??0)||(c[k]??0)>(i[k]??0)) ||
        (i.cached_tokens!==undefined && kinds.reduce((total,k)=>total+(c[k]??0),0)!==i.cached_tokens) ||
        !ok(o.audio_tokens??0) || (o.audio_tokens??0)>u.output_tokens) return null;
    const uncached = key=>(i[key]||0)-(c[key]||0);
    return (uncached('audio_tokens')*audio+uncached('text_tokens')*text+uncached('image_tokens')*image+
      (c.audio_tokens||0)*cAudio+(c.text_tokens||0)*cText+(c.image_tokens||0)*cImage+
      (o.audio_tokens||0)*oAudio+(u.output_tokens-(o.audio_tokens||0))*oText)/1e6;
  }
  const rate=rates[model]?.[Number(u.input_tokens>272000)];
  if (!rate) return null;
  const [input,output,cached,write]=rate;
  const detail=u.input_tokens_details || {};
  const hit=detail.cached_tokens||0, created=detail.cache_write_tokens||0;
  if (!ok(hit) || !ok(created) || hit+created>u.input_tokens) return null;
  return (Math.max(0,u.input_tokens-hit-created)*input+hit*cached+created*write+u.output_tokens*output)/1e6;
}

export class Metrics {
  constructor(log) { this.log=log; this.reset(); }
  reset() {
    this.usd=0; this.unknown=0; this.timings=new Map(); this.calls=new Map();
    this.input=0; this.output=0; this.liveSeconds=0; this.sttSeconds=0; this.searches=0;
  }
  time(key,ms) {
    if (!ok(ms)) return;
    const d=this.timings.get(key) || {count:0,total:0};
    d.count++; d.total+=ms; d.last=ms;
    this.timings.set(key,d);
  }
  record(key,usd,counts={},final=true) {
    this.calls.set(key,(this.calls.get(key)||0)+1);
    if (ok(usd)) this.usd+=usd;
    const unknown=Number(!ok(usd) || !final);
    this.unknown+=unknown;
    try {
      this.log?.({model:/^gpt-[a-z0-9.-]{1,40}$/.test(key)?key:'other',...counts,
        usd:(ok(usd)?usd:0)+(counts.web||0)*.01,unknown});
    } catch {console.error('料金集計を保存できませんでした。');}
  }
  tokens(model,data) {
    const u=data?.usage;
    this.input+=u?.input_tokens||0;
    this.output+=u?.output_tokens||0;
    const web=data?.output?.filter(item=>item.type==='web_search_call').length || 0;
    this.searches+=web;
    this.usd+=web*.01;
    this.record(model,tokenCost(model,u),{input:u?.input_tokens||0,output:u?.output_tokens||0,web});
  }
  duration(model,seconds,final=true) {
    if (!ok(seconds)) return this.record(model,null);
    const live=['gpt-live-1','gpt-live-1.1','gpt-live-1.2'].includes(model);
    if (live) this.liveSeconds+=seconds;
    else this.sttSeconds+=seconds;
    this.record(model,live ? seconds*.05/60 : model==='gpt-transcribe' ? seconds*.0045/60 : null,{seconds},final);
  }
  report() {
    return [
      '起動後の全員分・標準料金の概算 $'+this.usd.toFixed(5)+'（未確定 '+this.unknown+' 件、請求額とは異なる場合があります）',
      '入出力 '+this.input+' / '+this.output+' tokens、Live '+this.liveSeconds+'秒、STT '+this.sttSeconds.toFixed(2)+'秒、検索 '+this.searches+'回',
      [...this.calls].map(([model,n])=>model+' '+n+'件').join('、'),
      ...[...this.timings].map(([key,d])=>key+' 直近 '+Math.round(d.last)+' ms、平均 '+Math.round(d.total/d.count)+' ms（'+d.count+'件）')
    ].filter(Boolean).join('\n');
  }
}
