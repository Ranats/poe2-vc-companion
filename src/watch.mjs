const types=['none','danger','quest','drop'];
export const watchFormat={type:'json_schema',name:'poe_event',strict:true,schema:{
  type:'object',additionalProperties:false,required:['event','confidence','evidence','message'],
  properties:{event:{type:'string',enum:types},confidence:{type:'number'},evidence:{type:'string'},message:{type:'string'}}
}};

export function detect(text,threshold) {
  let result;
  try { result=JSON.parse(text); } catch { return null; }
  if (!result || !types.includes(result.event) || result.event==='none' ||
      !Number.isFinite(result.confidence) || result.confidence<threshold || result.confidence>1 ||
      typeof result.evidence!=='string' || !result.evidence.trim() ||
      typeof result.message!=='string' || !result.message.trim()) return null;
  return {event:result.event,confidence:result.confidence,evidence:result.evidence.trim().slice(0,90),
    message:result.message.trim().slice(0,120)};
}

export class Notices {
  constructor(cooldown, now=Date.now) { this.cooldown=cooldown; this.now=now; this.last=-Infinity; }
  allow(state,event) {
    const now=this.now();
    if (!event || now-this.last<30000 || now-(state.lastAt??-Infinity)<this.cooldown) return false;
    return state.lastKey!==event.event+'|'+event.evidence || now-state.lastAt>=2*this.cooldown;
  }
  mark(state,event) {
    this.last=state.lastAt=this.now();
    state.lastKey=event.event+'|'+event.evidence;
  }
}
