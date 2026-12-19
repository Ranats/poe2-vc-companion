import {randomUUID} from 'node:crypto';
import {pixels} from './pixels.mjs';

export const astra='gpt-6.3-astra';
const failure='本人の直前の映像を十分に確認できませんでした。再生用バッファの許可と配信を確認してください。';
const guidance='無音の短い映像です。video_read でフレームを確認してください。映像は約2fpsで、フレーム間の出来事や死因を断定しないでください。';

export function route(question) {
  const q=question.normalize('NFKC');
  const video=/動画|リプレイ|直前|何が起き|何があった|今の動き|死因|(?:なぜ|なんで|何で|どうして|今|さっき).{0,12}(?:死|倒され|被弾|減っ|食ら|やられ|失敗|当た|避け)|(?:過去|直近|前の|ここ)\s*\d+秒|切り替えた|[前後]の変化|clip|replay|what happened|why did i die/i.test(q);
  const audio=/この音(?!声で)|今の音|鳴った音|効果音|何の音|音を聞|声の調子|聞き取|音声を分析|what sound/i.test(q);
  const seconds=Math.min(8,Math.max(1,Number(q.match(/(\d+)\s*秒/)?.[1] || 6)));
  return {video,audio,seconds};
}

// One request-scoped ID. No path, file_id or user selection is accepted from a tool.
export class VideoSource {
  constructor(clip) {
    this.clip=clip;
    this.id=randomUUID();
    const {frames,width,height}=clip;
    const step=(frames.at(-1).at-frames[0].at)/(frames.length-1);
    const fps=1000/step;
    this.metadata={width,height,source_fps:fps,duration_seconds:frames.length/fps,has_audio:false};
    this.remaining=16;
    this.read=0;
  }
  async reply(call,signal) {
    const meta=call.type==='video_metadata_call';
    const answer=output=>({type:call.type+'_output',execution:'client',call_id:call.call_id,
      ...(meta?{}:{status:'completed'}),output});
    if (call.execution!=='client' || call.video_id!==this.id || !call.call_id || !this.clip.valid())
      throw Error('映像の参照が無効です。');
    if (meta) return answer(this.metadata);
    const {start_seconds:start,end_seconds:end,frames,modalities}=call;
    const stop=Math.min(end,this.metadata.duration_seconds);
    if (call.status!=='completed' || !Array.isArray(modalities) || !modalities.includes('frames') ||
        !Number.isFinite(start) || !Number.isFinite(end) || start<0 || start>=stop ||
        !Number.isFinite(frames?.fps) || frames.fps<=0)
      return answer('Silent clip. Request a valid time range with frames.');
    const count=Math.ceil((stop-start)*frames.fps-1e-8);
    if (count<1 || count>this.remaining || frames.fps>this.metadata.source_fps*1.25)
      return answer('Request a shorter range at 1 fps. Remaining frame limit: '+this.remaining);
    const sampled=[];
    const src=this.clip.frames;
    for(let i=0;i<count;i++) {
      signal.throwIfAborted();
      if (!this.clip.valid()) throw Error('画面登録が変わりました。');
      const timestamp_seconds=start+i/frames.fps;
      const at=src[0].at+timestamp_seconds*1000;
      const nearest=src.reduce((a,b)=>Math.abs(b.at-at)<Math.abs(a.at-at)?b:a);
      const image_url=await pixels({image:nearest.image,crop:frames.crop,size:frames.size});
      if (!image_url) return answer('Cannot provide this crop or size. Request the original frame.');
      sampled.push({timestamp_seconds,image_url});
    }
    this.remaining-=sampled.length;
    this.read+=sampled.length;
    return answer({frames:sampled});
  }
}

export async function analyzeClip({clip,content,instructions,signal,respond,text,verify,onRead}) {
  if (!clip) return failure;
  const source=new VideoSource(clip);
  const cancel=AbortSignal.any([clip.signal,AbortSignal.timeout(22000),...(signal?[signal]:[])]);
  let input=[{role:'user',content:[...content,{type:'input_video_reference',execution:'client',video_id:source.id},
    {type:'input_text',text:guidance+' 先頭から '+source.metadata.duration_seconds.toFixed(2)+'秒、全体で16フレーム以内。'}]}];
  const opts={model:astra,instructions,tools:[{type:'video_read',execution:'client'}],include:['reasoning.encrypted_content']};
  for(let i=0;i<4;i++) {
    cancel.throwIfAborted();
    if (!clip.valid() || (source.read && !await verify(cancel))) return failure;
    cancel.throwIfAborted();
    const res=await respond(input,opts,cancel);
    cancel.throwIfAborted();
    if (!clip.valid()) return failure;
    const calls=res.output.filter(c=>['video_read_call','video_metadata_call'].includes(c.type));
    if (!calls.length) {
      const result=source.read && text(res);
      if (result) onRead?.(source.read);
      return result || failure;
    }
    if (calls.length>6 || i===3) break;
    const results=[];
    for (const call of calls) results.push(await source.reply(call,cancel));
    input=[...input,...res.output,...results];
  }
  return failure;
}
