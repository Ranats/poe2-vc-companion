import {access, realpath, stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {generateDependencyReport} from '@discordjs/voice';
import {readConfig, within} from './core.mjs';
import {command} from './discord.mjs';
import {evaluate,bowFile,trapFile} from './research.mjs';
import {ObsRpc,checkScenes} from './capture.mjs';
import {settings,discordIssues} from './settings.mjs';
import {cliOptions} from './cli.mjs';

const {txt,ja,strict,checkObs}=cliOptions({diagnostics:true});
const disabled=txt('off','無効');
const flag=on=>on?txt('on','有効'):disabled;
const failStrict=()=>{if (strict) process.exitCode=1;};
const require = createRequire(import.meta.url);
console.log(process.platform, process.arch, os.release(), 'Node', process.version);
console.log(generateDependencyReport());
const opus = new (require('opusscript'))(48000, 2, 2049);
try {
  const pcm = Buffer.alloc(3840);
  const decoded = opus.decode(opus.encode(pcm, 960));
  if (decoded.length !== pcm.length) throw Error('Unexpected Opus frame length');
  console.log('Opus encode/decode OK');
} finally { opus.delete(); }

let env,config;
try {
  env=settings(undefined,{optional:true});
  config=readConfig(env);
} catch (error) {
  // Only list setting names, never the value that failed validation.
  const fields=error.message.match(/[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+/g)??[];
  console.error(txt('Check your .env file against .env.example. '+fields.join(', '),error.message));
  process.exit(1);
}
console.log(config.sharedVoiceId ? txt('Pinned text and voice channels / no public posts','指定のテキスト・VC限定 / 共有チャット投稿なし')
  :txt('Private channels only','非公開チャンネル限定'));
console.log(config.key ? txt('The host pays for all AI requests on this bot.','AI利用時の料金はこの .env のキーの所有者が全員分を負担します。')
  :txt('Playback test only / no microphone or AI / use /poe test','接続テスト専用 / マイク受信・AI処理なし / 再生は /poe test'));
console.log('/poe',command.toJSON().options.length,'commands / voice',config.voiceApi==='live'?config.live:config.realtime,
  '/ backend',config.model,'/ Astra cap',config.limits.astra);
const screen=Boolean(config.key && process.platform==='win32' && env.LOCAL_POE2==='1');
const keys=[config.hotkey,config.snapshotKey].filter(k=>k!=='off');
console.log(txt('No direct Go Live feed / game window','Go Live直接受信なし / ゲーム窓'),
  screen?txt('one still per key press with permission','本人の許可後に手動キーで1枚')+' ('+(keys.join(', ')||txt('no keys','キー未設定'))+')':disabled,
  txt('/ masks','/ マスク'),config.masks.length,txt('/ still lifetime','/ 静止画'),config.snapshotMs/1000,txt('s','秒'));
console.log(txt('Discord stream analysis','Discord視聴映像の分析'),config.key && config.obsStream
  ?txt('on (check OBS preview and streamer consent)','有効（OBSでの手動確認と本人の許可が必要）'):disabled);
if (screen && !keys.length) failStrict();
console.log(txt('Result posts','回答・出典のチャンネル投稿'),config.postMs
  ?txt('deletion attempted after '+config.postMs/1000+' s','有効（削除を試みるまで '+config.postMs/1000+' 秒）'):disabled);
console.log(txt('History and build notes','質問・ビルドの保持'),config.historyMs/60000,txt('min / PoE2','分 / PoE2'),config.version);
for (const name of ['DISCORD_TOKEN','DISCORD_GUILD_ID','DISCORD_TEXT_CHANNEL_ID','OWNER_ID','OPENAI_API_KEY']) {
  const value = env[name]?.trim();
  const present = value && (name.endsWith('_ID') ? /^\d{17,20}$/.test(value) : true);
  console.log(name, present ? txt('set (connection untested)','設定あり（接続未確認）') : txt('missing or invalid','未設定または無効な形式'));
}

const issues=discordIssues(env,ja);
if (issues.length) {
  for (const issue of issues) console.log(issue);
  console.log(txt('Run npm run setup to get started. Try npm run demo without credentials.',
    '初回は npm run setup -- --lang=ja。設定なしでも npm run demo -- --lang=ja を試せます。'));
  failStrict();
} else console.log(txt('Discord fields present. After startup, use /poe status to check access.',
  'Discordの必須項目を確認しました。接続・権限は起動後に /poe status で確認してください。'));
if (process.platform === 'win32') {
  const profiles = [process.env.LOCALAPPDATA, process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'AppData', 'Local')].filter(Boolean);
  const exists = file => access(file).then(()=>true, ()=>false);
  const desktop = await Promise.all(profiles.map(base=>exists(path.join(base,'Discord','Update.exe'))));
  const obs = await exists(path.join(process.env.ProgramFiles || 'C:/Program Files', 'obs-studio','bin','64bit','obs64.exe'));
  const installed=found=>found?txt('found','検出'):txt('not found','検出なし');
  console.log(txt('Discord desktop (default path)','Discord desktop (標準パス)'),installed(desktop.includes(true)));
  console.log(txt('OBS Studio (default path)','OBS Studio (標準パス)'),installed(obs));
}
if (config.root) {
  const root = await realpath(config.root).catch(()=>null);
  const directory = root && await stat(root).then(s=>s.isDirectory(),()=>false);
  console.log('Research root', directory ? txt('readable','読取可能') : txt('unreadable','読取不可'), '/ allowlist', config.allow.length);
  if (!directory) failStrict();
  if (directory) {
    for (const entry of config.allow) {
      const full = await realpath(path.resolve(root, entry)).catch(()=>null);
      const present=full && within(root,full);
      if (!present) failStrict();
      console.log('Research entry',present?txt('present (review sharing permissions)','存在（共有可否はホストが確認）')
        :txt('missing or outside root','存在しないかルート外'));
      if (entry===bowFile || entry===trapFile) {
        const ev=await evaluate(config,entry===trapFile?'氷罠 防御 30点':'雷弓 20秒');
        console.log(txt('Build comparison','数値比較'),ev?.result?txt('data available','比較データあり')
          :txt('no matching data',ev?.unavailable||'条件を満たすデータなし'));
      }
    }
  }
} else console.log('Research',disabled);

console.log(txt('Automatic research','自動調査'),flag(config.autoResearch),txt('/ web calls','/ Web上限'),config.limits.web,
  txt('/ usage log days','/ 料金集計日数'),Number(env.USAGE_DAYS)||0);
console.log(txt('Estimated daily limit','API日額概算上限'),config.dailyUsd===undefined?txt('using time limits','秒数制')
  :'$'+config.dailyUsd.toFixed(2)+txt(' (resets at 00:00 UTC)','（日本時間9時更新）'));
console.log(txt('Local wake default','ローカル呼びかけ既定'),flag(config.wake),txt('/ talk key','/ 会話キー'),config.hotkey);
console.log('OBS WebSocket',env.OBS_WS_PASSWORD?txt('configured','設定あり'):disabled);
if (env.OBS_WS_PASSWORD || checkObs) {
  try {
    const rpc = new ObsRpc({url:env.OBS_WS_URL || undefined, password:env.OBS_WS_PASSWORD});
    if (checkObs) await rpc.use(async request=>{
      const {obsVersion, obsWebSocketVersion, supportedImageFormats} = await request('GetVersion');
      console.log('OBS OK',obsVersion,'WebSocket',obsWebSocketVersion,txt('formats','画像形式'),supportedImageFormats?.join(', '));
      const results=await checkScenes(request,env.OBS_FRIEND_ID);
      if (!results.length) {
        console.error(txt('Create a GoLive-USER_ID scene. If set, OBS_FRIEND_ID must match the user ID.',
          'GoLive-配信者のユーザーID というシーンを作り、OBS_FRIEND_ID を指定した場合は一致を確認してください。'));
        process.exitCode=1;
      } else {
        console.log(txt('Scene checks','対象シーンの構成確認'),results.filter(Boolean).length+'/'+results.length,
          txt('OK (no screenshots taken)','件 OK（撮影なし）'));
        if (results.includes(false)) {
          console.error(txt('Use one visible, cropped Window Capture of Discord.exe in each scene.',
            '各シーンには Discord.exe を対象にしたウィンドウキャプチャを1つだけ置き、映像部分をクロップしてください。'));
          process.exitCode=1;
        }
        console.log(txt('Confirm that the OBS preview shows only the intended player’s game.',
          'OBSのプレビューで本人のゲームだけが映っていることを確認してください。'));
      }
      if (!config.obsStream) console.log(txt('Stream analysis is off. Review docs/SCREENS.md before enabling it.',
        '設定では配信分析が無効です。条件と手順は docs/ja/SCREENS.md を参照してください。'));
    });
  } catch {
    console.error(txt('Check OBS, the local WebSocket port and the password in .env.',
      'OBS WebSocketに接続できません。OBSの起動、ポート、認証を確認してください。'));
    process.exitCode = 1;
  }
}
