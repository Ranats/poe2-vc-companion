import {readFileSync, writeFileSync} from 'node:fs';
import {parseEnv} from 'node:util';

// Use only this installation's explicit settings. Node --env-file gives
// inherited variables precedence, including unrelated paid API keys.
const root=new URL('../',import.meta.url);
export function settings(directory=root, {optional=false}={}) {
  try {
    const values=parseEnv(readFileSync(new URL('.env',directory),'utf8'));
    return Object.assign(Object.create(null),values);
  } catch (error) {
    if (optional && error.code==='ENOENT') return Object.create(null);
    throw Error('.env を読み込めません。初回は npm run setup で作成してください。');
  }
}

export function createSettings(directory=root) {
  const template=readFileSync(new URL('.env.example',directory));
  try {
    writeFileSync(new URL('.env',directory),template,{flag:'wx',mode:0o600});
    return true;
  } catch (error) {
    if (error.code==='EEXIST') return false;
    throw Error('.env を作成できません。フォルダーの書き込み権限を確認してください。');
  }
}

export function discordIssues(env,ja=true) {
  const ids=['DISCORD_GUILD_ID','DISCORD_TEXT_CHANNEL_ID','OWNER_ID'];
  const missing=ids.filter(name=>!/^\d{17,20}$/.test(env[name] || ''));
  if (!env.DISCORD_TOKEN?.trim()) missing.unshift('DISCORD_TOKEN');
  if (missing.length) return [ja?'.env の設定が必要です（'+missing.join('、')+'）':'Set these fields in .env: '+missing.join(', ')];
  if (new Set(ids.map(name=>env[name])).size!==ids.length) return [ja?'サーバー、テキスト、ホストには別々のIDを指定してください。'
    :'Use distinct IDs for the server, text channel and host.'];
  return [];
}
