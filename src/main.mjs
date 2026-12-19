import {
  ButtonStyle, Client, ComponentType, GatewayIntentBits, MessageFlags, REST, Routes
} from 'discord.js';
import {
  joinVoiceChannel, entersState, VoiceConnectionStatus, createAudioPlayer, NoSubscriberBehavior, AudioPlayerStatus
} from '@discordjs/voice';
import {channelPolicy,command,subscribeSpeaker,testResource} from './discord.mjs';
import {createHash} from 'node:crypto';
import {Budget, everyoneConsented, readConfig} from './core.mjs';
import {localControls,keyAction} from './local.mjs';
import {listeningState,nicknameWriter,indicatorNick,managedNick} from './indicator.mjs';
import {CaptureHub, ObsRpc, sceneName} from './capture.mjs';
import {gameWindow} from './game.mjs';
import {Backend} from './backend.mjs';
import {LiveTurn} from './live.mjs';
import {RealtimeTurn} from './realtime.mjs';
import {Metrics} from './metrics.mjs';
import {usageLog,dailySpend} from './usage.mjs';
import {monitor,speechMonitor,micFilter,wakeCandidate} from './console.mjs';
import {Notices} from './watch.mjs';
import {redact,PostedResults,Memory} from './privacy.mjs';
import {settings,discordIssues} from './settings.mjs';
import {resultSummary} from './results.mjs';

let env,config;
try {
  env=settings();
  const issues=discordIssues(env);
  if (issues.length) throw Error(issues.join('\n'));
  config=readConfig(env);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const shared=Boolean(config.sharedVoiceId);
const testOnly=!config.key?.trim();
const channels=channelPolicy(env.DISCORD_GUILD_ID,env.DISCORD_TEXT_CHANNEL_ID,config.sharedVoiceId);
const modeLabel=testOnly?'接続テスト専用（AI未接続・マイク受信なし）':'AI音声対話モード';
const trace=monitor(env.OWNER_ID);
const daily=config.dailyUsd===undefined?null:dailySpend(config.dailyUsd,Number(env.USAGE_DAYS));
const ledger=daily?.record ?? usageLog(Number(env.USAGE_DAYS));
const metrics = new Metrics(row=>{
  ledger?.(row);
  trace?.(null,'料金',row.model+'  '+(row.unknown?'未確定':'約 $'+row.usd.toFixed(6))+
    '  '+(daily?.report()??('起動後 約 $'+metrics.usd.toFixed(5)+'  未確定 '+metrics.unknown+'件')));
});
const report=()=>daily?daily.report()+'（日本時間9時更新）\n'+metrics.report():metrics.report();
const posts = new PostedResults(config.postMs);
const recent = new Memory(Math.min(config.historyMs,600000));
const notices = new Notices(config.watchCooldown);
const budget = new Budget(config.limits,daily);
const voiceLeft=()=>daily?daily.report():'残り 音声 '+budget.remaining('live')+'秒 / 文字起こし '+budget.remaining('stt')+'秒';
const client = new Client({intents:[GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates]});
const player = createAudioPlayer({behaviors:{noSubscriber:NoSubscriberBehavior.Stop}});
player.on(AudioPlayerStatus.Playing,()=>trace?.(current?.id,'Discord','音声再生開始'));
player.on(AudioPlayerStatus.Idle,()=>trace?.(current?.id,'Discord','音声再生停止'));
player.on('error', () => console.error('Discordの音声再生エラー'));
client.on('error', () => console.error('Discordクライアントエラー'));

let room = null;
let current = null;
let working = false;
let queue = [];
function inRoom(id) {
  const state = room?.voice.guild.voiceStates.cache.get(id);
  return Boolean(state && state.channelId === room.voice.id && id !== client.user.id && !state.member?.user.bot);
}
const allConsented = () => Boolean(room && channels.text(room.text) && channels.voice(room.voice) &&
  inRoom(env.OWNER_ID) &&
  room.connection.state.status === VoiceConnectionStatus.Ready &&
  everyoneConsented(room.voice.guild.voiceStates.cache.values(), room.voice.id, client.user.id, room.consent));
const allowed = id => Boolean(inRoom(id) && room.consent.has(id) && allConsented());
let showNickname,lastState=null;
function indicator(){
  if (!room) return null;
  const active=current?.room===room && !current.controller.signal.aborted;
  const listening=active && current.listening && allowed(current.id);
  return listeningState({
    joined:true,consent:allConsented(),testOnly,active,listening,
    blocked:budget.blocked || (!active && budget.remaining('live')<config.liveWindow),
    wake:room.wake,ready:room.controls?.ready,key:room.controls?.registered && config.hotkey
  });
}
function refreshIndicator(){
  const state=indicator();
  if (state!==lastState) {
    lastState=state;
    trace?.(null,'受付',state??'VC退出');
  }
  return showNickname?.(state);
}
const indicatorTimer=setInterval(()=>{if(room) refreshIndicator();},500);

async function enableIndicator(rest){
  const guild=env.DISCORD_GUILD_ID;
  const name=client.user.username;
  const read=async()=> (await rest.get(Routes.guildMember(guild,client.user.id))).nick??null;
  const initial=await read();
  if (!managedNick(name,initial) || Array.from(name).length>31) {
    console.warn('既存のニックネームまたは文字数制限のため、受付表示はコンソールのみです。');
    return;
  }
  let last=initial;
  const update=nicknameWriter(initial,async nick=>{
    const found=await read();
    if (found===nick) {last=nick;return;}
    if (found!==last) {
      showNickname=null;
      throw Error('External nickname change');
    }
    await rest.patch(Routes.guildMember(guild),{body:{nick},reason:'Lutia VC indicator'});
    last=nick;
  },()=>console.warn('Discordの色表示を更新できません。受付状態は /poe status で確認してください。'));
  showNickname=state=>update(indicatorNick(name,state));
  await refreshIndicator();
  console.log('VCの色表示　🟢 会話相手は呼びかけ不要　🟡 呼びかけ待ち　⚪ 同意待ち・キー操作　🔵 処理中　🔴 受付停止');
}
const hub = new CaptureHub({
  trace,
  onRevoke(id) {
    recent.delete(id);
    backend.clearContext(id);
    room?.pending.delete(id);
    room?.watch.get(id)?.controller.abort();
    room?.watch.delete(id);
    if (current?.id===id) current.controller.abort();
  },
  local:!testOnly && env.LOCAL_POE2==='1' && process.platform==='win32' ? gameWindow(env.OWNER_ID) : null,
  rpc:!testOnly && config.obsStream ? new ObsRpc({url:env.OBS_WS_URL || 'ws://127.0.0.1:4455', password:env.OBS_WS_PASSWORD}) : null,
  ttl:config.screenBindingMs, allowed, masks:config.masks, replayMs:config.replayMs,snapshotMs:config.snapshotMs,
  streaming:id=>room?.voice.guild.voiceStates.cache.get(id)?.streaming===true
});
const backend = new Backend({config, budget, hub, allowed, metrics,trace});
const Voice = config.voiceApi==='live'?LiveTurn:RealtimeTurn;
const live = new Voice({config, budget, player, allowed, metrics,trace});

async function post(target, text) {
  if (room !== target || !channels.canPost(target.text)) return;
  try {
    return await target.text.send({content:text.slice(0, 1950), allowedMentions:{parse:[]}, flags:MessageFlags.SuppressEmbeds});
  } catch { console.error('Discordの指定チャンネルに送信できませんでした。'); }
}
const safeName = (target, id) => (target.voice.members.get(id)?.displayName || 'プレイヤー')
  .replace(/[\r\n<>@\x60*_~|\\]/g, '').slice(0, 40);

function resetScreens(target) {
  hub.invalidate();
  for (const id of target.consent) {
    recent.delete(id);
    backend.clearContext(id);
  }
  for (const state of target.watch.values()) state.controller.abort();
  target.watch.clear();
}

function pause(target) {
  target.pending.clear();
  target.activity.abort();
  target.activity = new AbortController();
  queue = queue.filter(job => job.room !== target);
  if (current?.room === target) {
    current.controller.abort();
    player.stop(true);
  }
}

function stop(target = room) {
  if (!target || room !== target) return;
  room = null;
  refreshIndicator();
  target.controls?.close();
  pause(target);
  resetScreens(target);
  for (const id of target.consent) { backend.revoke(id); posts.forget(id); }
  target.consent.clear();
  player.stop(true);
  if (target.connection.state.status !== VoiceConnectionStatus.Destroyed) target.connection.destroy();
}

function subscribe(target,id,options) {
  return subscribeSpeaker(target.connection.receiver,id,user=>room===target && allowed(user),options);
}

function canTakeTurn(target,id) {
  return Boolean(room===target && current?.room===target && current.mode==='talk' &&
    current.id!==id && current.listening && !current.controller.signal.aborted &&
    !queue.length && allowed(id) && budget.remaining('live')>=config.liveWindow &&
    !target.connection.receiver.speaking.users?.has(current.id) && current.canYield?.());
}

function startTalk(job) {
  if (budget.remaining('live')<(job.mode==='wake'?45:config.liveWindow)) return false;
  if (!working) return enqueue(job);
  if (!canTakeTurn(job.room,job.id)) return false;
  // The serial drain closes the old audio subscription and model session
  // before opening the new speaker's. Never forward a guest to another mic.
  const previous=current;
  if (!enqueue(job)) return false;
  previous.controller.abort();
  trace?.(job.id,'会話','返答後の待機中に話者を交代');
  void previous.reply?.('次の参加者に交代しました。もう一度話すには /poe talk を使ってください。');
  return true;
}

function manualPhoto(target,feedback=true) {
  const id=env.OWNER_ID;
  if (room!==target || !hub.isLocal(id) || !hub.ready(id) || !allowed(id) ||
      (feedback && !target.controls?.snapshotRegistered) || !budget.remaining('backend')) {
    if (feedback && room===target) target.controls?.beep('busy');
    return;
  }
  const scope=target.activity.signal;
  void hub.snapshot(id,scope).then(ok=>{
    if (room!==target || scope.aborted) return;
    trace?.(id,'画面',ok?'手動で1枚撮影・有効 '+config.snapshotMs/1000+'秒':'撮影できませんでした。共有と許可を確認してください。');
    if (feedback) target.controls?.beep(ok?'start':'busy');
  });
}

function shortcut(target) {
  if (room!==target || !target.controls?.registered) return;
  const id=env.OWNER_ID;
  const action=keyAction({active:current?.room===target && current.mode==='talk',owner:current?.id===id,
    ready:allowed(id),busy:working && !canTakeTurn(target,id),blocked:budget.remaining('live')<config.liveWindow});
  if (action==='stop') {
    target.controls.beep('stop');
    current.controller.abort();
    return;
  }
  if (action==='start') {
    manualPhoto(target,false);
    if (startTalk({id,room:target,mode:'talk',shortcut:true})) return;
  }
  trace?.(id,'キー','開始不可・同意、残額、ほかの処理を確認');
  target.controls.beep('busy');
}

function receiveWake(target, id) {
  if (budget.blocked || !target.controls?.ready) return;
  if (target.wake && !current && room===target && allowed(id)) {
    if (budget.remaining('live')<(config.voiceApi==='realtime'?config.liveWindow:45)) trace?.(id,'呼びかけ','音声枠切れ');
    else if (target.receiving.has(id)) trace?.(id,'呼びかけ','前の音声を受信・認識中');
  }
  if (!target.wake || !allowed(id) || room !== target || (working && !canTakeTurn(target,id)) ||
      target.receiving.has(id) ||
      budget.remaining('live') < (config.voiceApi==='realtime'?config.liveWindow:45)) return;
  const controller = new AbortController();
  const askedAt=Date.now();
  const signal = AbortSignal.any([controller.signal, target.activity.signal]);
  target.receiving.set(id, controller);
  const chunks = [];
  let bytes = 0;
  const forget = () => { if (target.receiving.get(id)===controller) target.receiving.delete(id); };
  try {
    subscribe(target, id, {
      signal, continuous:false,
      onPcm(pcm) {
        bytes += pcm.length;
        if (bytes > 48000 * 12) {
          trace?.(id,'呼びかけ','12秒超過。短く呼び直してください');
          controller.abort();
        }
        else chunks.push(pcm);
      },
      async onEnd(ok) {
        try {
          if (!ok || signal.aborted || !allowed(id)) return;
          if (bytes < 12000) return trace?.(id,'呼びかけ','0.25秒未満のためスキップ');
          const pcm = Buffer.concat(chunks);
          if (!wakeCandidate(pcm)) return trace?.(id,'呼びかけ','短い音・微小音をローカルで除外');
          const began=performance.now();
          const name=await target.controls.detect(pcm,signal);
          if (signal.aborted || room!==target || !allowed(id) || budget.blocked ||
              budget.remaining('live')<(config.voiceApi==='realtime'?config.liveWindow:45)) return;
          const elapsed=Math.round(performance.now()-began);
          metrics.time('ローカル呼びかけ判定',elapsed);
          trace?.(id,'呼びかけ','PC内 '+elapsed+' ms '+(name?'検出 '+name:'該当なし・送信なし'));
          if (name) startTalk({id,room:target,askedAt,pcm,mode:config.voiceApi==='realtime'?'talk':'wake'});
        } catch { if (!signal.aborted) console.error('ローカル呼びかけ判定失敗。外部認識には切り替えません。'); }
        finally { forget(); }
      }
    });
  } catch { forget(); console.error('DiscordのOpus受信を開始できませんでした。'); }
}

function enqueue(job) {
  if (testOnly && job.mode!=='test') return false;
  if (room !== job.room || !allowed(job.id) || queue.length >= 4) return false;
  queue.push(job);
  void drain();
  return true;
}

async function publishResult(job, result, signal) {
  if (signal.aborted || !allowed(job.id) || room !== job.room) return;
  recent.set(job.id,{summary:resultSummary(result),screenDerived:result.screenDerived});
  if (shared || !config.postMs) return;
  const parts = [...result.links.map(link=>'<'+link+'>'), ...result.files.map(file=>'Research '+file)];
  if (!config.textAnswers && !parts.length) return;
  const title = '**'+safeName(job.room, job.id)+' さんへの'+(config.textAnswers?'回答':'参照資料')+'**';
  const body=[title, config.textAnswers ? result.text : '', ...parts].filter(Boolean).join('\n');
  const channel=job.room.text;
  return posts.publish(job.id,()=>post(job.room,body),messageId=>channel.messages.delete(messageId));
}

async function drain() {
  if (working) return;
  working = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      const {id, room:target} = job;
      if (target !== room || !allowed(id) || job.signal?.aborted) continue;
      const controller = new AbortController();
      current = {...job, controller};
      const signal = AbortSignal.any([controller.signal, target.activity.signal, ...(job.signal ? [job.signal] : [])]);
      let lookupReply = false;
      try {
        if (job.mode==='test') {
          const until=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
          player.play(testResource());
          await entersState(player,AudioPlayerStatus.Playing,until);
          await job.reply('テスト音声を再生しています。');
          await entersState(player,AudioPlayerStatus.Idle,until);
          continue;
        }
        if (job.mode === 'talk') {
          for (const wakeInput of target.receiving.values()) wakeInput.abort();
        }
        let notice = job.notice;
        if (job.mode === 'lookup') {
          const result = await backend.lookup(id, job.question, signal);
          if (signal.aborted) continue;
          notice = result.text.slice(0, 650);
          await job.reply(shared ? '検索が完了しました。VCで回答します。'+(config.historyMs?'出典は /poe last で確認できます。':'')
            : [notice, ...result.links.map(link=>'<'+link+'>')].join('\n').slice(0, 1950));
          lookupReply = true;
          if (!signal.aborted) void publishResult(job, result, signal);
          if (budget.remaining('live')<45) continue;
        }
        const run = await live.run({
          id, pcm:job.pcm, question:job.question, notice, signal, nativeAudio:job.nativeAudio, askedAt:job.askedAt,
          delegate:async (text, lookupSignal, context)=>{
            trace?.(id,'攻略','AIからの質問',text);
            const started=performance.now();
            try { return await backend.answer(id, text, AbortSignal.any([signal, lookupSignal]),context); }
            finally { metrics.time('攻略処理',performance.now()-started); }
          },
          onResult:result=>{ void publishResult(job, result, signal); },
          ...(job.mode === 'talk' ? {onReady:(onPcm,canYield)=>{
            let closing = false;
            const windowText=config.voiceApi==='realtime'
              ?'返答が終わるたびに最大'+config.liveWindow+'秒間、名前なしで話せます。'
              :config.liveWindow+'秒以内で続けて質問できます。';
            trace?.(id,'会話',windowText);
            const listen=trace && id===env.OWNER_ID && env.CONSOLE_STT==='1' && config.voiceApi==='realtime'
              ?speechMonitor({id,trace,signal,transcribe:backend.transcribe.bind(backend),
                remaining:()=>budget.remaining('stt')}):null;
            const forward=pcm=>{if (!signal.aborted && !budget.blocked) {listen?.(pcm);onPcm(pcm);}};
            const close = subscribe(target, id, {
              continuous:true, signal, onPcm:config.voiceApi==='realtime' && !job.nativeAudio?micFilter(forward):forward,
              onEnd:()=>{ if (!closing && !signal.aborted) {
                trace?.(id,'Discord','マイク受信が予期せず終了');
                controller.abort();
              } }
            });
            const session=current;
            session.listening=true;
            session.canYield=canYield;
            refreshIndicator();
            if (job.shortcut) target.controls?.beep('start');
            if (job.pcm && listen) void backend.transcribe(id,job.pcm,signal).then(text=>{
              if (!signal.aborted) trace(id,'発話','呼びかけ後の文字起こし',text);
            }).catch(()=>{if(!signal.aborted) trace(id,'文字起こし','冒頭の発話を取得できませんでした');});
            void job.reply?.('聞いています。'+windowText+'終了は /poe done。');
            return ()=>{ session.listening=false; session.canYield=null; closing = true; close(); };
          }} : {})
        });
        if (!signal.aborted && !run.heard && job.mode !== 'lookup') {
          if (job.reply) await job.reply('音声応答を受信できませんでした。');
          else trace?.(id,'エラー','音声応答を受信できませんでした。');
        } else if (!signal.aborted && job.mode === 'talk') {
          await job.reply?.('会話を終了しました。');
        }
      } catch (error) {
        if (!signal.aborted && room===target) {
          const message = job.mode==='test' ? 'テスト音声を再生できませんでした。'
            : 'AI応答エラー　'+redact(error.message || 'unknown').slice(0, 150);
          trace?.(id,'エラー','音声処理失敗',message);
          if (job.reply && !lookupReply) await job.reply(message);
          else console.error('音声処理を完了できませんでした。');
        }
      } finally {
        if (job.mode==='talk') trace?.(id,'会話',(signal.aborted?'中断':'終了')+
          '  '+voiceLeft()+' / 攻略 '+budget.remaining('backend')+'回 / Web '+budget.remaining('web')+'回');
        controller.abort();
        player.stop(true);
        current = null;
        refreshIndicator();
      }
    }
  } finally { working = false; }
}

client.once('clientReady', async () => {
  try {
    const rest = new REST({version:'10'}).setToken(env.DISCORD_TOKEN);
    const route = Routes.applicationGuildCommands(client.user.id, env.DISCORD_GUILD_ID);
    const existing = (await rest.get(route)).find(item=>item.name===command.name && item.type===1);
    if (existing) await rest.patch(Routes.applicationGuildCommand(client.user.id, env.DISCORD_GUILD_ID, existing.id), {body:command.toJSON()});
    else await rest.post(route, {body:command.toJSON()});
    if (env.VC_INDICATOR==='1') await enableIndicator(rest).catch(()=>console.warn('VCの色表示を初期化できませんでした。'));
    console.log('指定サーバーに /poe を登録しました。'+modeLabel);
    if (daily) console.log(daily.report()+'（日本時間9時更新）');
    if (!testOnly) console.log('このPCの .env のOpenAIキーにVC全員分の料金がかかります。呼びかけ '+(config.wake?'有効':'無効')+' / ホスト会話キー '+config.hotkey);
    if (hub.rpc) console.warn('実験機能を使用中。人が視聴しているDiscord配信だけを対象にし、配信ごとに利用条件と同意を確認してください。');
    trace?.(null,'Lutia','診断表示中 · 本文はホストのみ · 会話中の追加文字起こし '+(env.CONSOLE_STT==='1' && config.voiceApi==='realtime'?'有効':'無効')+' · Ctrl+C で停止');
  } catch (error) {
    console.error('Discordコマンドの登録に失敗しました。HTTP '+(error.status || 'unknown'));
    shutdown();
    process.exitCode = 1;
  }
});

function consentDescription(target) {
  if (testOnly) return '接続テスト専用です。全員の同意後にホストの /poe test でチャイムが3音流れます。マイクや画面は取得しません。撤回は /poe off。';
  return [
    'Lutia（ルティア）はAIです。全員が音声に同意するまで音声・画面を処理しません。',
    ...(config.autoResearch?['必要なときは質問や許可済み画面から公開ゲーム用語を抽出してWeb検索します。音声・画像・会話原文を検索には渡しません。']:[]),
    target.wake
      ? 'VCの音声からPC内で「ルティア」「ミミック」「GPT」を判定します。誤検出も含め、一致した発話全体と会話中の本人の発話をOpenAIに送ります。'
      : '音声での起動は無効です。会話を開始した本人の音声だけをOpenAIに送ります。',
    '会話は /poe talk またはホストの設定キーで開始できます。',
    ...(config.voiceApi==='realtime'?[target.wake
      ?'返答後の待機中は、他の参加者の呼びかけもPC内で判定します。交代すると前の人のマイク送信を終了します。'
      :'返答後の待機中に別の参加者が会話を始めると、前の人のマイク送信を終了します。']:[]),
    ...(hub.local?['ホストの許可後はDiscordの共有対象にかかわらず、PCのPoE2を手動キーで1枚撮影し、最長'+config.snapshotMs/1000+'秒保持。必要な質問でOpenAIへ送ります。']:[]),
    ...(hub.rpc?['配信者の許可後はOBSで視聴中のDiscord配信を質問時にOpenAIへ送ります。別途 /poe replay で直近'+config.replayMs/1000+'秒を保持して質問時に分析、/poe watch で定期送信・通知します。']:[]),
    '/poe talk audio:true は音の質問で本人のマイク最大6秒も送ります。API料金はホスト負担です。',
    'VC全員にAIの音声が聞こえます。'+(config.postMs?(config.textAnswers?'回答文と出典':'出典')+'をこのチャンネルに投稿し、'+config.postMs/1000+'秒後に削除を試みます。':'回答と出典はチャンネルに投稿しません。'),
    '音声・画像・会話のファイル保存なし。履歴とビルドはメモリ内で最大'+config.historyMs/60000+'分。OpenAIの保持はAPI規定に従います。消去は /poe forget、撤回は /poe off。'
  ].join('\n');
}

function shortConsent(target) {
  if (testOnly) return 'チャイムの再生テストのみ。マイク・画面は取得しません。撤回は /poe off。';
  return [
    '**全員の同意後にAI音声を開始**',
    target.wake?'PC内で呼びかけを検出。誤検出を含む該当発話と会話中の本人の声をOpenAIへ送ります。':'OpenAIへ送る音声は会話を開始した本人のみです。',
    ...(trace && env.CONSOLE_STT==='1'?['ホストの発話は文字起こしして本人のPCに表示します。']:[]),
    '回答はVC全員に聞こえます。画面は別途許可。'+(config.autoResearch?'公開ゲーム用語のWeb検索あり。':''),
    ...(config.postMs?[(config.textAnswers?'回答と出典':'出典')+'をこのチャンネルに投稿します。']:[]),
    '同意の撤回は /poe off'
  ].join('\n');
}

function commands(target,id) {
  if (testOnly) return '音声確認 `/poe test`　状態 `/poe status`　撤回 `/poe off`';
  return [
    target.wake && config.voiceApi==='realtime'
      ?'「ルティア」「ミミック」「GPT」で開始。返答後最大'+config.liveWindow+'秒間は名前不要。'
      :'会話は `/poe talk` で開始できます。',
    '`/poe talk` 会話開始　`/poe done` 終了'+(id===env.OWNER_ID && config.hotkey!=='off'?'　'+config.hotkey+' 開始/終了':''),
    ...(config.voiceApi==='realtime'?['返答後の待機中は'+(target.wake?'呼びかけか ':'')+'`/poe talk` で別の人に交代できます。']:[]),
    '`/poe status` 状態・画面許可　`/poe metrics` 料金',
    '`/poe build` ビルド'+(config.historyMs?'　`/poe last` 攻略回答と出典':''),
    ...(hub.rpc && !hub.isLocal(id)?['`/poe replay` リプレイ　`/poe watch` 見守り']:[]),
    '`/poe off` 同意撤回'+(id===env.OWNER_ID?'　`/poe stop` VC退出':'')
  ].join('\n');
}

function promptFor(target,interaction,content,screen=false) {
  const id=interaction.user.id;
  const nonce=(screen?'lutia-screen:':'lutia-consent:')+interaction.id;
  target.pending.set(id,nonce);
  return {content,components:[{type:ComponentType.ActionRow,components:[{
    type:ComponentType.Button,style:ButtonStyle.Primary,custom_id:nonce,
    label:screen?(hub.isLocal(id)?'このPCのPoE2画面を許可':'自分の配信の参照を許可'):testOnly?'チャイムの再生に同意する':'今回のVCで音声に同意する'
  },...(!screen && !testOnly?[{type:ComponentType.Button,style:ButtonStyle.Secondary,
    custom_id:'lutia-info:'+interaction.id,label:'送信・保存の詳細'}]:[])]}]};
}

function screenPrompt(target,interaction,content) {
  const id=interaction.user.id;
  if (hub.ready(id)) return {content,components:[]};
  if (!hub.isLocal(id)) {
    if (!hub.rpc || !hub.eligible(id) || !hub.bindings.get(id)?.hash) return {content,components:[]};
    return promptFor(target,interaction,content+'\nホストが登録した自分の配信を質問時にOBSからOpenAIへ送ります。'+
      '映像の範囲をホストと確認してください。リプレイと見守りは別々に許可できます。解除は /poe screen enabled:false。',true);
  }
  if (!hub.streaming(id)) return {content:content+'\n画面を使うにはPoE2を共有して /poe status を開いてください。',components:[]};
  if (!allowed(id)) return {content:content+'\n全員の同意後に /poe status から画面を許可できます。',components:[]};
  return promptFor(target,interaction,content+'\n共有対象にかかわらず、このPCのPoE2を手動キーで撮影し、質問時にOpenAIへ送ります。許可は最長'+config.screenBindingMs/60000+'分、解除は /poe screen enabled:false。',true);
}

function photoGuide(target) {
  const keys=[];
  if (target.controls?.registered) keys.push(config.hotkey+'で会話開始と同時に撮影');
  if (target.controls?.snapshotRegistered) keys.push('F9で1枚更新');
  return (keys.length?keys.join('。'):'撮影キーは未登録です。設定やキーの競合を確認してください')+
    '。音声だけではゲーム窓を撮影しません。';
}

async function join(interaction, reply) {
  if (interaction.user.id!==env.OWNER_ID) return reply('ホスト専用です。');
  const voice = interaction.guild.voiceStates.cache.get(interaction.user.id)?.channel;
  if (!channels.voice(voice)) return reply(shared ? '設定したVC <#'+config.sharedVoiceId+'> に入ってください。'
    : '@everyone の閲覧と接続を拒否した通常VCに入ってください。');
  if (room || working) return reply('既に接続中または終了処理中です。');
  await interaction.deferReply({flags:MessageFlags.Ephemeral});
  if (room || working || !channels.text(interaction.channel) || !channels.voice(voice) ||
      voice.id !== interaction.guild.voiceStates.cache.get(interaction.user.id)?.channelId) {
    return interaction.editReply('接続状態が変わりました。もう一度実行してください。');
  }
  const connection = joinVoiceChannel({
    channelId:voice.id, guildId:interaction.guildId, adapterCreator:interaction.guild.voiceAdapterCreator,
    selfDeaf:testOnly, selfMute:false
  });
  const target = {
    connection, voice, text:interaction.channel, consent:new Set(), pending:new Map(),
    wake:!testOnly && (interaction.options.getBoolean('wake') ?? config.wake),
    activity:new AbortController(), receiving:new Map(), watch:new Map()
  };
  room = target;
  connection.on('error',()=>{
    console.error('音声接続でエラーが発生しました。接続・権限を確認し、/poe join で入り直してください。');
    stop(target);
  });
  try { await entersState(connection, VoiceConnectionStatus.Ready, 20000); }
  catch {
    stop(target);
    return interaction.editReply('VC接続に失敗しました。権限、DAVE、UDPを確認してください。');
  }
  if (room !== target) return interaction.editReply('接続が取り消されました。');
  connection.subscribe(player);
  const onSnapshot=hub.local && config.snapshotKey==='F9' ? ()=>manualPhoto(target) : undefined;
  if (!testOnly && (target.wake || config.hotkey!=='off' || onSnapshot)) {
    void localControls(config.hotkey,()=>shortcut(target),msg=>console.log('[Lutia] '+msg),{onSnapshot,wake:target.wake})
      .then(controls=>{if(room===target) target.controls=controls; else controls.close();})
      .catch(()=>console.error('Windowsの呼びかけ・キー操作を開始できません。/poe talk を使用してください。'));
  }
  if (!testOnly) connection.receiver.speaking.on('start', id=>{
    if (room!==target) return;
    if (current?.mode==='talk' && current.id===id && allowed(id)) {
      trace?.(id,'Discord','発話パケット検出');
      // Give the active speaker priority if they resume mid-detection.
      for (const [other,input] of target.receiving) if (other!==id) input.abort();
    }
    if (target.wake) receiveWake(target,id);
  });
  trace?.(null,'VC',target.wake?'参加・呼びかけ有効・全員の同意待ち':'参加・呼びかけ無効・全員の同意待ち');
  connection.on('stateChange', (_previous, state)=>{
    if ([VoiceConnectionStatus.Destroyed, VoiceConnectionStatus.Disconnected].includes(state.status)) stop(target);
  });
  return interaction.editReply(promptFor(target,interaction,
    'Lutia がVCに参加しました。ほかの参加者は /poe consent を開いてください。\n'+shortConsent(target)));
}

client.on('interactionCreate', async interaction => {
  if (interaction.guildId!==env.DISCORD_GUILD_ID) return;
  const confirm=interaction.isButton() && interaction.customId.startsWith('lutia-consent:');
  const screenClick=interaction.isButton() && interaction.customId.startsWith('lutia-screen:');
  const info=interaction.isButton() && interaction.customId.startsWith('lutia-info:');
  if (!info && !screenClick && !confirm && (!interaction.isChatInputCommand() || interaction.commandName!==command.name)) return;
  const sub=info?'info':screenClick?'screen':confirm ? 'confirm' : interaction.options.getSubcommand();
  const id = interaction.user.id;
  const reply = content=>interaction.reply({content, flags:MessageFlags.Ephemeral, allowedMentions:{parse:[]}});
  const edit = content=>interaction.editReply({content, allowedMentions:{parse:[]}}).catch(()=>{});
  try {
    if (shared && !channels.text(interaction.channel)) return await reply('指定のテキストチャンネルで実行してください。');
    if (sub==='stop') {
      if (id!==env.OWNER_ID) return await reply('ホスト専用です。');
      stop();
      return await reply('停止しました。');
    }
    if (sub==='off' || sub==='forget') {
      if (room) {
        room.pending.delete(id);
        if (sub==='off' && room.consent.delete(id)) {
          pause(room);
          resetScreens(room);
        } else {
          room.watch.get(id)?.controller.abort();
          room.watch.delete(id);
          hub.revoke(id);
          queue = queue.filter(job=>job.id!==id);
          room.receiving.get(id)?.abort();
          if (current?.id===id) current.controller.abort();
        }
      }
      backend.revoke(id);
      recent.delete(id);
      posts.forget(id);
      return await reply((sub==='off' ? '同意を撤回しました。' : '')+'本人の画面登録・バッファ・履歴・ビルドを消去しました。管理中のBotの結果投稿は削除を試みます。');
    }
    if (!channels.text(interaction.channel)) {
      return await reply('指定した非公開テキストチャンネルで実行してください。');
    }
    if (sub==='join') return await join(interaction, reply);
    const target = room;
    if (sub==='metrics' && id===env.OWNER_ID) return await reply(report());
    if (sub==='status' && id===env.OWNER_ID && !target) {
      return await reply('Lutia はオンラインです。'+modeLabel+'。'+(shared?'共有投稿なし。<#'+config.sharedVoiceId+'>':'非公開の通常VC')+' に入り /poe join で接続できます。');
    }
    if (!target || !inRoom(id)) return await reply('Botと同じ通常VCに参加してください。');

    if (info) return await reply(consentDescription(target));
    if (confirm) {
      if (target.pending.get(id)!==interaction.customId || !channels.voice(target.voice))
        return await reply('参加状況が変わりました。/poe consent をやり直してください。');
      target.pending.delete(id);
      target.consent.add(id);
      trace?.(id,'同意',allConsented()?'全員同意・待機中':'他の参加者の同意待ち');
      return await interaction.update(screenPrompt(target,interaction,(testOnly?'**チャイムの再生に同意しました**':'**音声に同意しました**')+'\n'+commands(target,id)));
    }
    if (sub==='consent') {
      if (!testOnly) {
        return await interaction.reply({...promptFor(target,interaction,shortConsent(target)),flags:MessageFlags.Ephemeral});
      }
      target.consent.add(id);
      return await reply('同意を記録しました。\n'+consentDescription(target));
    }
    if (sub==='metrics') return await reply(report());
    if (sub==='status') {
      const left=k=>budget.remaining(k)+'/'+config.limits[k];
      const people=[...target.voice.guild.voiceStates.cache.values()].filter(s=>inRoom(s.id));
      const pending=people.filter(s=>!target.consent.has(s.id)).length;
      const consent=allConsented()?'済':'未完了（あと'+pending+'人）';
      if (testOnly) return await reply('Lutia / '+modeLabel+' / 全員同意 '+consent+'\n'+
        (target.consent.has(id)?commands(target,id):'/poe consent でチャイムの再生に同意できます。'));
      const photoAge=hub.photoAge(id);
      const status=[
        'Lutia / '+modeLabel+' / 全員同意 '+consent+' / 会話 '+(current?.mode==='talk'?'進行中':'待機中'),
        '呼びかけ '+(target.wake?(target.controls?.ready?'ローカル有効':'ローカル未準備'):'無効')+
          (id===env.OWNER_ID && config.hotkey!=='off'?' / '+config.hotkey+(target.controls?.registered?' 有効':' 未登録'):''),
        current?.listening && !current.controller.signal.aborted && allowed(current.id) && !budget.blocked
          ?(current.id===id?'🟢 あなたの声を受付中・呼びかけ不要':canTakeTurn(target,id)
            ?'返答後の待機中。'+(target.wake && target.controls?.ready?'呼びかけか ':'')+'/poe talk で交代できます。':'別の参加者と会話中'):indicator(),
        '自分の画面 '+(hub.ready(id)?'有効':'無効')+' / リプレイ '+(hub.recording(id)?'有効':'無効')+' / 見守り '+(target.watch.has(id)?'有効':'無効'),
        ...(hub.isLocal(id)?['ゲーム窓・'+(photoAge===null?'画像なし':'撮影から'+Math.floor(photoAge/1000)+'秒')+'。'+photoGuide(target)]
          :hub.rpc?['Discord配信（OBS）・'+(hub.ready(id)?'質問時に自分の配信を参照':'ホストが /poe bind 後、本人が /poe screen enabled:true で許可')]:[]),
        'PoE2 '+config.version+' / '+config.voiceApi+' / Research 許可 '+config.allow.length+'件',
        daily?daily.report()+'（全員共通・日本時間9時更新）':'起動ごとの全員共通枠（残り/上限）',
        daily?(config.voiceApi==='realtime'?'返答後の待ち時間は最大':'会話は最大')+config.liveWindow+'秒 / 起動ごとの残り枠':
        '音声 '+left('live')+'秒（'+(config.voiceApi==='realtime'
          ?'返答後の待ち時間は最大'+config.liveWindow+'秒'
          :'/poe talk '+config.liveWindow+'秒 × あと'+Math.floor(budget.remaining('live')/config.liveWindow)+'枠')+'）',
        '攻略処理 '+left('backend')+'回 / Astra '+left('astra')+'回 / 見守り '+left('watch')+'回',
        '文字起こし '+(env.CONSOLE_STT==='1'?(daily?'日額内':left('stt')+'秒'):'無効')+' / Web '+(config.web?left('web')+'回':'無効'),
        'API概算 $'+metrics.usd.toFixed(5)+'（未確定 '+metrics.unknown+'件、請求上限ではありません） /poe metrics'
      ].join('\n');
      const payload=target.consent.has(id)?screenPrompt(target,interaction,status+'\n'+commands(target,id))
        :promptFor(target,interaction,status+'\n'+shortConsent(target));
      return await interaction.reply({...payload,flags:MessageFlags.Ephemeral});
    }
    if (sub==='done') {
      if (current?.id!==id || current.mode!=='talk') return await reply('自分の会話は開いていません。');
      current.controller.abort();
      return await reply('会話を終了しました。');
    }
    if (!allowed(id)) return await reply('VCにいる全員が /poe consent を実行してください。');
    if (sub==='test') {
      if (id!==env.OWNER_ID) return await reply('ホスト専用です。');
      if (working) return await reply('音声処理中です。終了後にもう一度実行してください。');
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      if (working || !enqueue({mode:'test',id,room:target,reply:edit}))
        return await edit('処理中または参加状況が変わりました。');
      return;
    }
    if (testOnly) return await reply('接続テスト専用です。音声確認は /poe test。AI対話にはOpenAIキーを設定して再起動してください。');
    if (sub==='last') {
      if (!config.historyMs) return await reply('このBotは回答の保持を無効にしています。');
      const item=recent.get(id);
      if (!item) return await reply('表示できる攻略回答はありません。雑談は対象外です。回答は最長'+recent.ttl/60000+'分で消えます。');
      if (!item.screenDerived) return await reply(item.summary);
      const signal=target.activity.signal;
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      if (room!==target || signal.aborted || recent.get(id)!==item || !await hub.verify(id,signal) ||
          signal.aborted || !allowed(id) || recent.get(id)!==item)
        return await edit('回答の期限が切れたか、画面の登録または参加状況が変わりました。/poe status を確認してください。');
      return await edit(item.summary);
    }
    if (budget.blocked && ['talk','lookup'].includes(sub)) return await reply(daily.report()+'（日本時間9時更新）');
    if (sub==='talk' || sub==='lookup') {
      if (working && !(sub==='talk' && canTakeTurn(target,id)))
        return await reply('音声処理中です。終了後にもう一度実行してください。');
      if (sub==='lookup' && !config.web) return await reply('このBotではWeb検索が無効です。');
      if ((sub==='talk' && budget.remaining('live') < config.liveWindow) ||
          (shared && sub==='lookup' && budget.remaining('live') < 45)) return await reply('音声の利用枠が不足しています。');
      const nativeAudio=sub==='talk' && interaction.options.getBoolean('audio')===true;
      const question = sub==='lookup' ? interaction.options.getString('query', true) : undefined;
      const activity=target.activity.signal, previous=current;
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      const job={mode:sub,id,room:target,question,nativeAudio,reply:edit};
      if (activity.aborted || (working && current!==previous) ||
          !(sub==='talk' ? startTalk(job) : !working && enqueue(job))) {
        return await edit('他の処理が始まったか、VCの同意状態が変わりました。');
      }
      return;
    }
    if (sub==='build') {
      const summary = interaction.options.getString('summary')?.trim();
      if (!config.historyMs) return await reply('このBotはメモリ保持を無効にしています。');
      if (summary) backend.builds.set(id, redact(summary));
      return await reply(backend.builds.has(id) ? '自分のビルドメモ\n'+backend.builds.get(id) : 'ビルドメモは未設定です。');
    }
    if (sub==='reset' || sub==='bind') {
      if (id!==env.OWNER_ID) return await reply('ホスト専用です。');
      if (sub==='reset') {
        resetScreens(target);
        pause(target);
        return await reply('全画面の紐付けを解除しました。');
      }
      const streamer = interaction.options.getUser('user', true).id;
      if (hub.isLocal(streamer)) return await reply('このPCのPoE2は /poe status の画面許可で自動登録します。');
      if (env.OBS_FRIEND_ID && streamer!==env.OBS_FRIEND_ID) return await reply('専用OBSの登録対象と違います。配信者を確認してください。');
      if (!hub.rpc) return await reply('配信映像の分析は無効です。ホストが利用条件とOBSの設定を確認してください。');
      if (!hub.eligible(streamer)) return await reply('対象者のGo LiveとVC全員の同意が必要です。');
      await interaction.deferReply({flags:MessageFlags.Ephemeral});
      if (room!==target || !allowed(id)) return await edit('同意状態が変わりました。');
      target.watch.get(streamer)?.controller.abort();
      target.watch.delete(streamer);
      target.pending.delete(streamer);
      recent.delete(streamer);
      backend.clearContext(streamer);
      if (current?.id===streamer) current.controller.abort();
      try {
        await hub.bind(streamer, target.activity.signal);
        return await edit(sceneName(streamer)+' を登録しました。映像の範囲を確認し、配信者が /poe status のボタンで許可してください。');
      } catch { return await edit('OBSの登録に失敗しました。配信と同意を確認し、PCで npm run doctor -- --check-obs を実行してください。'); }
    }
    if (sub==='replay') {
      const enabled=interaction.options.getBoolean('enabled',true);
      if (!enabled) {
        hub.replay(id,false);
        recent.delete(id);
        backend.clearContext(id);
        if (current?.id===id) current.controller.abort();
        return await reply('直前の映像を破棄し、リプレイを停止しました。');
      }
      if (hub.isLocal(id)) return await reply('ゲーム窓の直接取得ではリプレイを使えません。手動撮影した1枚だけを参照します。');
      if (!budget.remaining('astra') || !budget.remaining('backend')) return await reply('映像分析の利用枠がありません。');
      if (!hub.recording(id) && !hub.replay(id,true)) return await reply('先に画面の登録と本人の許可が必要です。');
      return await reply('本人の画面を直近'+config.replayMs/1000+'秒だけ保持し、質問時に該当区間をAstraへ送ります。停止は /poe replay enabled:false。');
    }
    if (sub==='screen' || sub==='watch') {
      const enabled = screenClick || interaction.options.getBoolean('enabled', true);
      if (sub==='screen') {
        if (screenClick && (target.pending.get(id)!==interaction.customId || !channels.voice(target.voice)))
          return await reply('古い確認です。/poe status からやり直してください。');
        target.pending.delete(id);
      }
      if (sub==='screen' && hub.isLocal(id)) {
        if (enabled) {
          if (hub.ready(id)) return await reply('すでに画面を許可しています。'+photoGuide(target));
          if (!hub.eligible(id)) return await reply('DiscordでPoE2を共有してから /poe status を開いてください。');
          const ack=screenClick?interaction.deferUpdate():interaction.deferReply({flags:MessageFlags.Ephemeral});
          // Reserve the binding before yielding. A concurrent off/reset cancels it.
          const binding=hub.bind(id,target.activity.signal).then(()=>true,()=>false);
          let ok=false;
          try {
            const lease=hub.lease(id);
            await ack;
            ok=await binding && !lease.aborted && hub.confirm(id);
          } catch {}
          return await interaction.editReply({components:[],content:(ok
            ? '**このPCのPoE2画面を許可しました**\n'+photoGuide(target)+'\n解除は `/poe screen enabled:false`'
            : 'PoE2を特定できません。ゲームを最小化せず、共有と同意を確認して /poe status から再試行してください。')+'\n'+commands(target,id)});
        }
      }
      if (sub==='screen' && enabled) {
        const content=hub.confirm(id)
          ? '質問に応じてOBSで視聴中の自分の配信をOpenAIへ送ります。直前の映像は /poe replay、定期確認は /poe watch で別途許可。解除は /poe screen enabled:false。'
          : '画面が未登録か期限切れです。OBSを確認し、ホストが /poe bind を実行してください。';
        return screenClick ? await interaction.update({content,components:[]}) : await reply(content);
      }
      if (sub==='watch' && enabled) {
        if (hub.isLocal(id)) return await reply('ゲーム窓の直接取得では定期確認を行いません。');
        if (!hub.ready(id) || budget.remaining('watch')<1) return await reply('本人の画面の登録・許可と、見守り枠が必要です。');
        if (!target.watch.has(id)) target.watch.set(id, {controller:new AbortController(), at:0});
        return await reply('見守り中は'+config.watchInterval/1000+'秒間隔で変化した配信画像をOpenAIへ送り、重要な表示をVCで知らせます。停止は /poe watch enabled:false。');
      }
      target.watch.get(id)?.controller.abort();
      target.watch.delete(id);
      if (sub==='screen') {
        hub.revoke(id);
        recent.delete(id);
        backend.clearContext(id);
        if (current?.id===id) current.controller.abort();
      }
      return await reply(sub==='screen' ? '自分の画面処理と見守りを停止しました。' : '見守りを停止しました。');
    }
  } catch {
    console.error('Discordコマンドを処理できませんでした。');
    if (interaction.deferred) await edit('コマンドを処理できませんでした。');
    else if (!interaction.replied) await reply('コマンドを処理できませんでした。').catch(()=>{});
  }
});

client.on('voiceStateUpdate', (old, state) => {
  const target = room;
  if (!target || state.guild.id!==env.DISCORD_GUILD_ID) return;
  if (old.channelId!==target.voice.id && state.channelId!==target.voice.id) return;
  if (state.id===client.user.id) {
    if (state.channelId!==target.voice.id) stop(target);
    return;
  }
  if (state.id===env.OWNER_ID && state.channelId!==target.voice.id) return stop(target);
  if (old.channelId!==state.channelId || old.streaming!==state.streaming) {
    trace?.(null,'VC','参加者または共有状態の変更で会話と画面許可をリセット');
    pause(target);
    resetScreens(target);
    if (old.channelId===target.voice.id && state.channelId!==target.voice.id) {
      target.consent.delete(state.id);
      backend.revoke(state.id);
      posts.forget(state.id);
    }
  }
});
client.on('channelUpdate', (_, updated) => {
  if (room && ((updated.id===room.voice.id && !channels.voice(updated)) ||
               (updated.id===room.text.id && !channels.text(updated)))) stop();
});
client.on('channelDelete', channel=>{ if (room && [room.voice.id,room.text.id].includes(channel.id)) stop(); });
client.on('shardDisconnect', ()=>stop());

let scanning = false;
const replayTimer=setInterval(()=>{
  for (const [id,b] of hub.bindings) {
    if (!b.reel) continue;
    if (!budget.remaining('astra') || !budget.remaining('backend')) {
      if (current?.id!==id) hub.replay(id,false);
      continue;
    }
    void hub.sample(id).catch(()=>hub.revoke(id));
  }
},500);
const watchTimer = setInterval(async () => {
  if (scanning || working || !allConsented() || room.receiving.size) return;
  const target = room;
  scanning = true;
  try {
    for (const [id, state] of target.watch) {
      if (room!==target || working || target.receiving.size || !allowed(id)) break;
      if (!hub.ready(id)) {
        state.controller.abort();
        target.watch.delete(id);
        continue;
      }
      if (Date.now()-state.at<config.watchInterval) continue;
      if (budget.remaining('live')<45 || budget.remaining('backend')<1 || !budget.take('watch')) break;
      const signal = AbortSignal.any([state.controller.signal, target.activity.signal, hub.lease(id)]);
      state.at = Date.now();
      const frame = await hub.frame(id, signal);
      if (!frame || signal.aborted || !allowed(id) || working || target.receiving.size) continue;
      const hash = createHash('sha256').update(frame).digest('hex');
      if (state.hash===hash) continue;
      state.hash = hash;
      const event = await backend.observe(id, frame, signal).catch(()=>null);
      if (signal.aborted || working || target.receiving.size || !hub.ready(id) || !notices.allow(state,event) || Date.now()-state.at>15000) continue;
      const notice=safeName(target,id)+'さん、'+event.message;
      if (enqueue({id, room:target, mode:'watch', notice, signal})) {
        notices.mark(state,event);
        break;
      }
    }
  } finally { scanning = false; }
}, 5000);

async function shutdown() {
  clearInterval(indicatorTimer);
  clearInterval(replayTimer);
  clearInterval(watchTimer);
  stop();
  await hub.close();
  if (showNickname) await showNickname(null);
  client.destroy();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
try { await client.login(env.DISCORD_TOKEN); }
catch {
  shutdown();
  console.error('DiscordへのBotログインに失敗しました。トークンと接続を確認してください。');
  process.exitCode = 1;
}
