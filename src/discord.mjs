import {ChannelType, PermissionFlagsBits, SlashCommandBuilder} from 'discord.js';
import {createAudioResource, EndBehaviorType, StreamType} from '@discordjs/voice';
import {Readable} from 'node:stream';
import prism from 'prism-media';
import {stereo48ToMono24} from './core.mjs';

export function channelPolicy(guildId,textId,sharedVoiceId) {
  const matches=(channel,type)=>channel?.guild?.id===guildId && channel.type===type;
  const restricted=(channel,voice=false)=>{
    const permissions=channel.permissionsFor(channel.guild.roles.everyone);
    return permissions?.has(PermissionFlagsBits.ViewChannel)===false &&
      (!voice || !permissions.has(PermissionFlagsBits.Connect));
  };
  return {
    text:channel=>matches(channel,ChannelType.GuildText) && channel.id===textId &&
      (sharedVoiceId ? true : restricted(channel)),
    voice:channel=>matches(channel,ChannelType.GuildVoice) &&
      (sharedVoiceId ? channel.id===sharedVoiceId : restricted(channel,true)),
    canPost:channel=>!sharedVoiceId && matches(channel,ChannelType.GuildText) &&
      channel.id===textId && restricted(channel)
  };
}

export function testResource() {
  // Original three-note chime. Pure PCM keeps the playback check independent
  // of recordings, local speech engines, FFmpeg and the OpenAI account.
  const pcm=Buffer.alloc(48000*4*1.5);
  for (const [index,hz] of [523.25,659.25,783.99].entries()) {
    const length=index===2?24000:14400;
    for (let i=0;i<length;i++) {
      const envelope=Math.min(1,i/480,(length-i)/2400);
      const sample=Math.round(5100*Math.sin(2*Math.PI*hz*i/48000)*envelope);
      const offset=(index*19200+i)*4;
      pcm.writeInt16LE(sample,offset);
      pcm.writeInt16LE(sample,offset+2);
    }
  }
  return createAudioResource(Readable.from([pcm]),{inputType:StreamType.Raw,silencePaddingFrames:0});
}

// Subscribe by Discord's receiver user ID. Each Opus stream has its own decoder.
export function subscribeSpeaker(receiver, id, allowed, {continuous, signal, onPcm, onEnd}) {
  const decoder = new prism.opus.Decoder({rate:48000, channels:2, frameSize:960});
  let opus;
  try {
    opus = receiver.subscribe(id, {
      end:continuous ? {behavior:EndBehaviorType.Manual} : {behavior:EndBehaviorType.AfterSilence, duration:850}
    });
  } catch (error) {
    decoder.destroy();
    throw error;
  }
  let done = false;
  function close(ok = false) {
    if (done) return;
    done = true;
    signal.removeEventListener('abort', close);
    opus.destroy();
    decoder.destroy();
    onEnd(ok === true);
  }
  signal.addEventListener('abort', close, {once:true});
  opus.on('error', () => close());
  opus.on('close', () => { if (!opus.readableEnded) close(); });
  decoder.on('error', () => close());
  decoder.on('end', () => close(true));
  decoder.on('data', buffer => {
    if (signal.aborted || !allowed(id)) close();
    else onPcm(stereo48ToMono24(buffer));
  });
  opus.pipe(decoder);
  if (signal.aborted) close();
  return close;
}

export const command = new SlashCommandBuilder().setName('poe').setDescription('Lutia（ルティア）とPoE2の話をする')
  .addSubcommand(s=>s.setName('join').setDescription('ホストが利用を許可されたVCにLutiaを招く')
  .addBooleanOption(o=>o.setName('wake').setDescription('全員同意後にPC内でルティア・ミミック・GPTを検出。検出した発話からOpenAIに送信')))
  .addSubcommand(s=>s.setName('consent').setDescription('今回のVCの利用条件を確認し、参加に同意する'))
  .addSubcommand(s=>s.setName('test').setDescription('ホストがVCで3音のチャイムを再生する（OpenAI不要）'))
  .addSubcommand(s=>s.setName('off').setDescription('自分の音声・映像の同意を撤回する'))
  .addSubcommand(s=>s.setName('talk').setDescription('自分の音声で短い連続会話を開始する')
    .addBooleanOption(o=>o.setName('audio').setDescription('今回のみ、音に関する質問で直近最大6秒の本人マイクをAstraに送信する')))
  .addSubcommand(s=>s.setName('replay').setDescription('OBSで視聴中の自分の配信を短時間保持し、質問時に分析する')
    .addBooleanOption(o=>o.setName('enabled').setDescription('配信の一時保持と分析を許可する').setRequired(true)))
  .addSubcommand(s=>s.setName('last').setDescription('直近の自分の攻略回答と出典を本人だけに再表示する（追加料金なし）'))
  .addSubcommand(s=>s.setName('metrics').setDescription('プロセス全体のAPI費用の概算と遅延を表示する'))
  .addSubcommand(s=>s.setName('done').setDescription('自分の会話を終了する'))
  .addSubcommand(s=>s.setName('lookup').setDescription('公開ゲーム用語を公式資料とPoE2DBで検索する')
    .addStringOption(o=>o.setName('query').setDescription('公開されている用語。個人情報は入力しない').setRequired(true).setMinLength(2).setMaxLength(120)))
  .addSubcommand(s=>s.setName('build').setDescription('自分のビルドメモを設定・表示する')
    .addStringOption(o=>o.setName('summary').setDescription('クラス、主力スキル、装備など').setMaxLength(550)))
  .addSubcommand(s=>s.setName('forget').setDescription('自分の履歴とビルドメモを消去する'))
  .addSubcommand(s=>s.setName('bind').setDescription('ホストが確認済みのOBS映像を配信者に割り当てる')
    .addUserOption(o=>o.setName('user').setDescription('Go Liveの配信者').setRequired(true)))
  .addSubcommand(s=>s.setName('screen').setDescription('自分の画面のAI処理を許可または停止する')
    .addBooleanOption(o=>o.setName('enabled').setDescription('画面処理を許可する').setRequired(true)))
  .addSubcommand(s=>s.setName('reset').setDescription('ホストが全画面の紐付けを解除する'))
  .addSubcommand(s=>s.setName('watch').setDescription('OBSで視聴中の自分の配信を定期確認し、重要な表示をVCで知らせる')
    .addBooleanOption(o=>o.setName('enabled').setDescription('見守りを有効にする').setRequired(true)))
  .addSubcommand(s=>s.setName('status').setDescription('同意・画面・利用上限を確認する'))
  .addSubcommand(s=>s.setName('stop').setDescription('ホストがBotをVCから退出させる'));
