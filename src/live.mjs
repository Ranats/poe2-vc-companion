import WebSocket from 'ws';
import {PassThrough} from 'node:stream';
import {createHash, randomUUID} from 'node:crypto';
import {createAudioResource, StreamType} from '@discordjs/voice';
import {mono24ToStereo48,voiceIdentity} from './core.mjs';
import {MicTail,redact} from './privacy.mjs';

const FRAME = 960; // 20 ms of signed PCM16LE at 24 kHz, mono
const SILENCE = Buffer.alloc(FRAME);
const liveUrl = 'wss://api.openai.com/v1/live/sessions';
const instructions = 'あなたはVCに参加するAIで、話者は一人です。日本語で短く自然に話してください。割り込まれたら話を止め、相手の話を聞いてください。ゲームの攻略、装備、画面、価格、仕様、パッチ、ビルドの質問は、追加質問も含めアプリのバックエンドに委譲してください。結果が届くまでは短い相槌だけにして、根拠のないゲーム情報を話さないでください。画面は自分では見られません。結果にある未確認事項は断定しないでください。';

// Live supplies timestamped fragments, with no transcript-done event.
export function recentQuestion(fragments, offset, after = -1) {
  const turn = [];
  let start = offset + 300;
  for (const fragment of [...fragments].reverse()) {
    if (fragment.start_ms > offset + 300 || fragment.end_ms <= after) continue;
    if (start - fragment.end_ms > (turn.length ? 900 : 3500)) break;
    turn.unshift(fragment);
    start = fragment.start_ms;
  }
  return {text: turn.map(f => f.delta).join('').trim().slice(-650), end: turn.at(-1)?.end_ms ?? after};
}

export class LiveTurn {
  constructor({config, budget, player, allowed, metrics, connect = (url, options) => new WebSocket(url, options)}) {
    Object.assign(this, {config, budget, player, allowed, metrics, connect});
  }

  run({id, pcm, question, notice, onReady, delegate, onResult, signal, nativeAudio=false, askedAt}) {
    const interactive = Boolean(onReady);
    const seconds = interactive ? this.config.liveWindow : 45;
    if (!this.allowed(id) || signal?.aborted || !this.budget.take('live', seconds)) {
      return Promise.reject(Error('Liveの利用枠が不足しているか、同意が失効しました。'));
    }
    const lifetime = new AbortController();
    const tail=nativeAudio && interactive ? new MicTail() : null;
    const begin=Date.now();
    const {metrics,config}=this;
    const active = () => !lifetime.signal.aborted && !signal?.aborted && !this.budget.blocked && this.allowed(id);
    const ws = this.connect(liveUrl, {
      headers: {
        Authorization: 'Bearer '+this.config.key,
        'OpenAI-Safety-Identifier': createHash('sha256').update('poe2-private:'+id).digest('hex')
      },
      handshakeTimeout: 9000, maxPayload: 1048576
    });
    return new Promise((resolve, reject) => {
      let ready = false, heard = false, ended = false, playing = false;
      let position = 0, lastPacketAt = -Infinity, output = Buffer.alloc(0);
      let outputStream, pump, stopInput, closeTimer, lookup;
      let receivedEnd = -1, lastOutput = 0, resultSent = 0;
      let startAt, firstMic, usage, accounted=false;
      const account=final=>{
        if (accounted) return;
        accounted=true;
        metrics?.duration(config.live,usage,final);
      };
      const fragments = [], delegationIds = new Set();
      const startTimer = setTimeout(() => finish(Error('GPT-Liveの開始がタイムアウトしました。')), 10000);
      // Leave time for the closing handshake inside the reserved window.
      const deadline = setTimeout(() => finish(), seconds * 1000 - 750);
      const abort = () => finish();
      signal?.addEventListener('abort', abort, {once:true});

      function finish(error) {
        if (ended) return;
        ended = true;
        lifetime.abort();
        tail?.clear();
        clearTimeout(startTimer);
        clearTimeout(deadline);
        clearTimeout(lookup?.timer);
        clearInterval(pump);
        signal?.removeEventListener('abort', abort);
        stopInput?.();
        if (playing) outputStream.destroy();
        if (!accounted && ready && ws.readyState === WebSocket.OPEN) {
          try { ws.send(JSON.stringify({type:'session.close', event_id:randomUUID()})); } catch {}
          closeTimer = setTimeout(() => {account(false); ws.terminate();}, 3000);
          closeTimer.unref();
        } else if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) ws.terminate();
        if (error) reject(error);
        else resolve({heard});
      }

      const send = event => {
        if (!active() || ws.readyState !== WebSocket.OPEN) return false;
        if (ws.bufferedAmount > 256000) {
          finish(Error('GPT-Liveへの送信が滞っています。'));
          return false;
        }
        try { ws.send(JSON.stringify(event)); return true; }
        catch { finish(Error('GPT-Liveへ送信できませんでした。')); return false; }
      };

      const append = (content, id = null) => send({
        type:'session.commentary.append', event_id:randomUUID(), delegation_id:id, content
      });

      const tick = () => {
        if (!active()) return finish();
        let frame = SILENCE;
        if (!interactive && pcm && position < pcm.length) {
          frame = Buffer.alloc(FRAME);
          pcm.copy(frame, 0, position, position + FRAME);
          position += FRAME;
        }
        if (!interactive || performance.now()-lastPacketAt>=60) {
          tail?.add(frame);
          send({type:'session.input_audio.append', audio:frame.toString('base64')});
        }

        if (playing && !outputStream.destroyed && outputStream.writableLength <= FRAME * 8) {
          const audio = Buffer.alloc(FRAME);
          const length = Math.min(FRAME, output.length);
          output.copy(audio, 0, 0, length);
          output = output.subarray(length);
          outputStream.write(mono24ToStereo48(audio));
        }
        if (!interactive && resultSent && !output.length &&
            Date.now() - Math.max(lastOutput, resultSent) > (heard ? 2000 : 14000)) finish();
      };

      const capture = data => {
        if (!active() || !ready) return;
        firstMic??=Date.now();
        lastPacketAt=performance.now();
        tail?.add(data);
        send({type:'session.input_audio.append',audio:data.toString('base64')});
      };

      const lookUp = async ({id: delegationId, offset}, job) => {
        if (!active() || lookup !== job) return;
        const heardQuestion = recentQuestion(fragments, offset, receivedEnd);
        const query = question && receivedEnd < 0 ? question : heardQuestion.text;
        receivedEnd = Math.max(receivedEnd, heardQuestion.end, interactive ? -1 : offset);
        let result;
        const audio=tail?.take();
        const fragment=fragments.find(f=>f.end_ms>job.after && f.start_ms<=offset+300);
        try {
          if (query && delegate) result = await delegate(query, AbortSignal.any([lifetime.signal, job.controller.signal]),
            {at:askedAt??(startAt+(fragment?.start_ms??offset)),audio});
        } catch {} finally { audio?.fill(0); }
        if (!active() || lookup !== job) return;
        const content = result?.text?.slice(0, 650) ||
          '確認できなかったので、質問の要点をもう一度短く言ってください。';
        if (append(redact(content), delegationId)) {
          resultSent = Date.now();
          if (result) onResult?.(result);
        }
      };

      ws.on('open', () => send({
        type:'session.start', event_id:randomUUID(),
        session:{
          model:this.config.live, instructions:voiceIdentity+instructions+(notice ? ' アプリから届く通知だけを一言伝えてください。' : ''),
          audio:{format:{type:'audio/pcm', rate:24000}, output:{voice:this.config.voice}},
          delegation:{type:'client'},store:false
        }
      }));
      ws.on('error', () => finish(Error('GPT-Liveに接続できませんでした。')));
      ws.on('close', () => {
        clearTimeout(closeTimer);
        account(false);
        if (!ended) finish(Error('GPT-Liveの接続が終了しました。'));
      });
      ws.on('message', raw => {
        let event;
        try { event = JSON.parse(raw.toString()); } catch { return; }
        if (event.type==='session.usage.updated' || event.type==='session.closed') {
          if (Number.isFinite(event.usage?.seconds)) usage=event.usage.seconds;
          if (event.type==='session.closed') {
            account(Number.isFinite(event.usage?.seconds));
            clearTimeout(closeTimer);
            finish();
            if (ws.readyState===WebSocket.OPEN) ws.terminate();
          }
          return;
        }
        if (!active()) return;
        if (event.type === 'error') {
          const code = String(event.error?.code ?? 'unknown').replace(/[^a-z0-9_-]/gi, '').slice(0, 60);
          finish(Error('GPT-Live APIエラー '+ code));
        } else if (event.type === 'session.started' && !ready) {
          ready = true;
          startAt=Date.now();
          metrics?.time('Live接続',startAt-begin);
          clearTimeout(startTimer);
          if (interactive) {
            try { stopInput = onReady(capture); }
            catch { finish(Error('Discordから音声を受信できませんでした。')); return; }
          }
          if (notice && append(redact(notice))) resultSent = Date.now();
          pump = setInterval(tick, 20);
        } else if (event.type === 'session.output_audio.delta' && ready && typeof event.delta === 'string') {
          const data = Buffer.from(event.delta, 'base64');
          if (data.length % 2 || output.length + data.length > FRAME * 150) {
            finish(Error('GPT-Liveの音声形式またはバッファ上限に達しました。'));
            return;
          }
          if (!data.length) return;
          if (!heard) metrics?.time('Live開始入力→先頭音声',Date.now()-(firstMic??startAt));
          heard = true;
          lastOutput = Date.now();
          output = Buffer.concat([output, data]);
          if (!playing) {
            outputStream = new PassThrough({highWaterMark:3840 * 3});
            try {
              this.player.play(createAudioResource(outputStream, {inputType:StreamType.Raw, silencePaddingFrames:0}));
              playing = true;
            } catch {
              outputStream.destroy();
              finish(Error('Discord用のOpus再生を開始できませんでした。'));
            }
          }
        } else if (event.type === 'session.input_transcript.delta' &&
                    typeof event.delta === 'string' && Number.isFinite(event.start_ms) && Number.isFinite(event.end_ms)) {
          fragments.push({...event, delta:event.delta.slice(0, 650)});
          if (fragments.length > 80) fragments.shift();
        } else if (event.type === 'session.delegation.created' && !notice &&
                   event.delegation?.target === 'client' && typeof event.delegation.id === 'string' &&
                   Number.isFinite(event.offset_ms) && !delegationIds.has(event.delegation.id)) {
          delegationIds.add(event.delegation.id);
          lookup?.controller.abort();
          clearTimeout(lookup?.timer);
          const job = {controller:new AbortController(),after:receivedEnd};
          lookup = job;
          job.timer = setTimeout(() => void lookUp({id:event.delegation.id, offset:event.offset_ms}, job), 500);
        }
      });
      if (signal?.aborted) finish();
    });
  }
}
