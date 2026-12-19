import {execFileSync} from 'node:child_process';
import {parseEnv} from 'node:util';

// Inspect the Git index, not arbitrary files in a developer's home or .env.
const git=(...args)=>execFileSync('git',args,{maxBuffer:8*1024*1024});
const paths=git('ls-files','-s','-z').toString().split('\0').filter(Boolean);
const privatePath=/(?:^|\/)(?:\.env[^/]*|\.npmrc|\.local-[^/]*|\.obs-lutia|\.lutia-[^/]*|\.npm-cache|assets|node_modules|TEST_RESULTS\.txt|\.ssh|credentials?|secrets?|private)(?:\/|$)|\.(?:log|ogg|wav|mp4|webm|jpe?g|png|jsonl|pem|key|pfx|exe|zip|bak)$/i;
const patterns=[
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{28,}/,
  /\b(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{24,}/,
  /[\w-]{23,}\.[\w-]{6}\.[\w-]{25,}/,
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/,
  /discord(?:app)?\.com\/api\/webhooks\/\d+/i,
  /[a-z]:[\\/]+Users[\\/]+[^/\\\s]+/i
];
const report=(path,what)=>{console.error(what+' ('+path+')');process.exitCode=1;};
for (const entry of paths) {
  const [metadata,...name]=entry.split('\t');
  const path=name.join('\t');
  const [mode,hash,stage]=metadata.split(' ');
  if (!['100644','100755'].includes(mode) || stage!=='0' || (path!=='.env.example' && privatePath.test(path))) {
    report(path,'配布対象外のファイル');continue;
  }
  const data=git('cat-file','blob',hash);
  if (data.includes(0) || data.length>1024*1024) {report(path,'バイナリまたは大きなファイル');continue;}
  const text=data.toString('utf8');
  if (patterns.some(test=>test.test(text))) report(path,'認証情報または個人用パスの疑い');
  if (path==='.env.example') {
    const values=parseEnv(text);
    for (const key of ['DISCORD_TOKEN','DISCORD_GUILD_ID','DISCORD_TEXT_CHANNEL_ID','DISCORD_SHARED_PAIR','OWNER_ID',
      'OPENAI_API_KEY','OBS_WS_PASSWORD','OBS_FRIEND_ID','RESEARCH_ROOT','RESEARCH_ALLOW']) {
      if (values[key]!=='') report(path,key+' は空欄にしてください');
    }
  }
}
if (!paths.length) throw Error('Gitの公開対象がありません。');
if (!process.exitCode) console.log('Public file checks OK ('+paths.length+' files). Review changes manually too.');
