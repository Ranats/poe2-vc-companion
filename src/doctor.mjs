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

const env = settings(undefined,{optional:true});
const config = readConfig(env);
console.log(config.sharedVoiceId ? '指定のテキスト・VC限定 / 共有チャット投稿なし' : '非公開チャンネル限定');
console.log(config.key ? 'AI利用時の料金はこの .env のキーの所有者が全員分を負担します。'
  : '接続テスト専用 / マイク受信・AI処理なし / 再生は /poe test');
console.log('/poe',command.toJSON().options.length,'commands / voice',config.voiceApi==='live'?config.live:config.realtime,
  '/ backend',config.model,'/ Astra cap',config.limits.astra);
const screen=Boolean(config.key && process.platform==='win32' && env.LOCAL_POE2==='1');
const keys=[config.hotkey,config.snapshotKey].filter(k=>k!=='off');
console.log('Go Live直接受信なし / ゲーム窓',screen?'本人の許可後に手動キーで1枚（'+(keys.join('・')||'キー未設定')+'）':'無効','/ マスク',config.masks.length,'/ 静止画',config.snapshotMs/1000,'秒');
console.log('Discord視聴映像の分析',config.key && config.obsStream?'有効（OBSでの手動確認と本人の許可が必要）':'無効');
if (screen && !keys.length && process.argv.includes('--strict')) process.exitCode=1;
console.log('回答・出典のチャンネル投稿',config.postMs ? '有効（削除を試みるまで '+config.postMs/1000+' 秒）' : '無効');
console.log('質問・ビルドの保持',config.historyMs/60000,'分 / PoE2',config.version);
for (const name of ['DISCORD_TOKEN','DISCORD_GUILD_ID','DISCORD_TEXT_CHANNEL_ID','OWNER_ID','OPENAI_API_KEY']) {
  const value = env[name]?.trim();
  const present = value && (name.endsWith('_ID') ? /^\d{17,20}$/.test(value) : true);
  console.log(name, present ? '設定あり（接続未確認）' : '未設定または無効な形式');
}

const issues=discordIssues(env);
if (issues.length) {
  for (const issue of issues) console.log(issue);
  console.log('初回は npm run setup。設定なしでも npm run demo を試せます。');
  if (process.argv.includes('--strict')) process.exitCode=1;
} else console.log('Discordの必須項目を確認しました。接続・権限は起動後に /poe status で確認してください。');
if (process.platform === 'win32') {
  const profiles = [process.env.LOCALAPPDATA, process.env.USERPROFILE && path.join(process.env.USERPROFILE, 'AppData', 'Local')].filter(Boolean);
  const exists = file => access(file).then(()=>true, ()=>false);
  const desktop = await Promise.all(profiles.map(base=>exists(path.join(base,'Discord','Update.exe'))));
  const obs = await exists(path.join(process.env.ProgramFiles || 'C:/Program Files', 'obs-studio','bin','64bit','obs64.exe'));
  console.log('Discord desktop (標準パス)', desktop.includes(true) ? '検出' : '検出なし');
  console.log('OBS Studio (標準パス)', obs ? '検出' : '検出なし');
}
if (config.root) {
  const root = await realpath(config.root).catch(()=>null);
  const directory = root && await stat(root).then(s=>s.isDirectory(),()=>false);
  console.log('Research root', directory ? '読取可能' : '読取不可', '/ allowlist', config.allow.length);
  if (!directory && process.argv.includes('--strict')) process.exitCode=1;
  if (directory) {
    for (const entry of config.allow) {
      const full = await realpath(path.resolve(root, entry)).catch(()=>null);
      const present=full && within(root,full);
      if (!present && process.argv.includes('--strict')) process.exitCode=1;
      console.log('Research entry', present ? '存在（共有可否はホストが確認）' : '存在しないかルート外');
      if (entry===bowFile || entry===trapFile) {
        const ev=await evaluate(config,entry===trapFile?'氷罠 防御 30点':'雷弓 20秒');
        console.log('数値比較',ev?.unavailable || (ev?.result?'比較データあり':'条件を満たすデータなし'));
      }
    }
  }
} else console.log('Research 無効');

console.log('自動調査',config.autoResearch?'有効':'無効','/ Web上限',config.limits.web,'/ 料金集計日数',Number(env.USAGE_DAYS)||0);
console.log('API日額概算上限',config.dailyUsd===undefined?'秒数制':'$'+config.dailyUsd.toFixed(2)+'（日本時間9時更新）');
console.log('ローカル呼びかけ既定',config.wake?'有効':'無効','/ 会話キー',config.hotkey);
console.log('OBS WebSocket', env.OBS_WS_PASSWORD ? '設定あり' : '無効');
if (env.OBS_WS_PASSWORD || process.argv.includes('--check-obs')) {
  try {
    const rpc = new ObsRpc({url:env.OBS_WS_URL || undefined, password:env.OBS_WS_PASSWORD});
    if (process.argv.includes('--check-obs')) await rpc.use(async request=>{
      const {obsVersion, obsWebSocketVersion, supportedImageFormats} = await request('GetVersion');
      console.log('OBS接続 OK', obsVersion, 'WebSocket', obsWebSocketVersion, '画像形式', supportedImageFormats?.join(', '));
      const results=await checkScenes(request,env.OBS_FRIEND_ID);
      if (!results.length) {
        console.error('GoLive-配信者のユーザーID というシーンを作り、OBS_FRIEND_ID を指定した場合は一致を確認してください。');
        process.exitCode=1;
      } else {
        console.log('対象シーンの構成確認',results.filter(Boolean).length+'/'+results.length,'件 OK（撮影なし）');
        if (results.includes(false)) {
          console.error('各シーンには Discord.exe を対象にしたウィンドウキャプチャを1つだけ置き、映像部分をクロップしてください。');
          process.exitCode=1;
        }
        console.log('OBSのプレビューで本人のゲームだけが映っていることを確認してください。');
      }
      if (!config.obsStream) console.log('設定では配信分析が無効です。条件と手順は docs/SCREENS.md を参照してください。');
    });
  } catch {
    console.error('OBS WebSocketに接続できません。OBSの起動、ポート、認証を確認してください。');
    process.exitCode = 1;
  }
}
