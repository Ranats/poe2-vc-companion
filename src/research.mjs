import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {searchResearch,within} from './core.mjs';
import {redact} from './privacy.mjs';

export const trapFile='evidence/p5-shadow-10/README.md';
export const guideFile='evidence/p5-shadow-10/release/README.md';
export const spiritFile='evidence/p5-shadow-10/release/spirit-results.json';
export const bowFile='evidence/moving-bow/results.json';
const hash=body=>createHash('sha256').update(body).digest('hex').slice(0,12);
const versionOf=name=>name.startsWith('evidence/p5-shadow-10/')?'1.0 preview':
  /^evidence\/(?:moving-bow|path-search-1209|[^/]*-055)\//.test(name)?'0.5.5':'版不明';
const comparable=v=>v.replace(/^(1\.0)\.0$/,'$1');

async function dataset(config,file) {
  if (!config.root || !config.allow.includes(file)) return null;
  const root=await fs.realpath(config.root);
  const target=path.resolve(root,file);
  const real=await fs.realpath(target);
  if (!within(root,real) || path.relative(target,real) || (await fs.lstat(target)).isSymbolicLink()) return null;
  const st=await fs.stat(real);
  if (!st.isFile() || st.size>2000000) return null;
  return fs.readFile(real,'utf8');
}

// Read the four published alternatives only. Do not import the research Python code.
export function trapPaths(body,q) {
  const part=body.split('### 18点から育成順を変える4案')[1]?.split('\n##')[0] || '';
  const options=[...part.matchAll(/^\|\s*([^|]+?(\d+)点)\s*\|\s*(\d+)点\s*\|\s*各(\d+)\s*\|\s*(\d+)%\s*\|/gm)]
    .map(([,name,prefix,points,attr,cdr])=>({name,prefix:+prefix,points:+points,dexAndInt:+attr,cdr:+cdr}));
  if (options.length!==4 || options.some(o=>o.points!==o.prefix+11)) return null;
  const need=/防御|移動|安全|耐久/.test(q)?26:/凍結/.test(q)?20:/範囲/.test(q)?32:18;
  const budget=Number(q.match(/(\d+)\s*点/)?.[1]||0);
  const best=options.filter(o=>o.prefix>=need).sort((a,b)=>a.points-b.points)[0];
  if (!best) return null;
  return {scope:'シャドウ氷罠。昇格・装備除外、PoBツリーの育成順。DPSと実戦は未検証',
    goal:'先取り条件を満たして罠レベル＋1までの点数を最小化',minPrefix:need,
    candidates:options,best,...(budget?{currentPoints:budget,additionalPoints:Math.max(0,best.points-budget)}:{})};
}

export function rankBow(body,q) {
  const data=JSON.parse(body);
  const scenario=/静止/.test(q)?'still':/完全離脱/.test(q)?'disengage':/回避が多|高圧/.test(q)?'pressure':
    /距離のみ/.test(q)?'range_only':/回避のみ/.test(q)?'dodge_only':'mixed';
  const key=scenario+(/リセット|reset/i.test(q)?'/reset':'/retain');
  const duration=/180\s*秒|3\s*分/.test(q)?180:20;
  const life=Number(q.match(/(?:ライフ|life)\s*(\d+)/i)?.[1]||0);
  const ref=data.records?.['archived_offence_71--4']?.boss?.[key]?.[duration]?.dps;
  if (!Number.isFinite(ref) || ref<=0) return null;
  const rows=[];
  for(const [name,r] of Object.entries(data.records)) {
    if (!/^s[123]-lookahead-\d{2}$/.test(name)) continue;
    const dps=r.boss?.[key]?.[duration]?.dps;
    if (!Number.isFinite(dps) || !Number.isFinite(r.map?.Life)) return null;
    if (r.map.Life<life) continue;
    rows.push({name,dps:+dps.toFixed(2),life:r.map.Life,versusReferencePct:+((dps/ref-1)*100).toFixed(2)});
  }
  rows.sort((a,b)=>b.dps-a.dps);
  const names=q.match(/s[123]-lookahead-\d{2}/ig)?.map(s=>s.toLowerCase());
  return {scope:'雷弓。同装備・同ジェムの固定PoB。ボス平均直撃DPS。実戦・費用は未検証',
    scenario:key,duration,minimumLife:life,referenceDps:+ref.toFixed(2),eligible:rows.length,
    top:rows.slice(0,3),requested:rows.filter(r=>names?.includes(r.name)).slice(0,4)};
}

export async function evaluate(config,query) {
  const q=query.normalize('NFKC');
  const trap=/氷罠|冷気罠|フリージング|freezing trap/i.test(q);
  const bow=/雷弓|雷矢|ライトニングアロー|lightning arrow|s[123]-lookahead-/i.test(q);
  if (!trap && !bow) return null;
  const file=trap?trapFile:bowFile;
  const version=versionOf(file);
  if (!config.allow?.includes(file)) return {unavailable:'対応するResearch評価表が未許可です。'};
  if (comparable(config.version)!==version.split(' ')[0])
    return {unavailable:'評価表は '+version+' 用です。対象版の数値として利用できません。'};
  try {
    const body=await dataset(config,file);
    const result=body && (trap?trapPaths(body,q):rankBow(body,q));
    if (result) return {version,file,sha256Prefix:hash(body),result};
  } catch {}
  return {unavailable:'Research評価表の読取または形式確認に失敗しました。'};
}

// Select only the published, numbered PoB examples. Never interpolate a build.
async function campaign(config,q) {
  const points=q.match(/(\d+)\s*(?:点|ポイント)/)?.[1];
  const level=q.match(/(?:レベル|lv\.?)\s*(\d+)/i)?.[1] || q.match(/(\d+)レベル/)?.[1];
  if (!points && (!level || /原石|ジェム|スキル/.test(q))) return null;
  const field=points?'points':'level', requested=Number(points||level);
  try {
    const body=await dataset(config,spiritFile);
    if (!body) return null;
    const {engine,reports}=JSON.parse(body);
    if (!/^[a-f0-9]{40}$/.test(engine)) return null;
    const rows=Object.entries(reports).filter(([name,r])=>
      /^spirit\d{2}\.txt$/.test(name) && Number(name.slice(6,8))===r.points &&
      r.physical?.type==='Trap' && Number.isInteger(r.level) && r[field]<=requested);
    const best=rows.sort((a,b)=>b[1][field]-a[1][field])[0];
    if (!best) return null;
    const [name,r]=best;
    const keys='Life EnergyShield Evasion Mana Dex Int Str ReqDex ReqInt ReqStr Spirit SpiritReserved SpiritUnreserved FireResist ColdResist LightningResist'.split(' ');
    const stats=Object.fromEntries(keys.filter(k=>Number.isFinite(r.stats[k])).map(k=>[k,r.stats[k]]));
    if (!Number.isFinite(stats.Life)) return null;
    const gems=r.gems.filter(([n,l])=>/^[a-zA-Z ':-]{1,60}$/.test(n)&&Number.isInteger(l)).map(([n,l])=>[n,l]).slice(0,24);
    return {name,engine:engine.slice(0,8),field,requested,exact:r[field]===requested,
      points:r.points,level:r.level,stats,gems,sha256Prefix:hash(body),
      scope:'1.0 preview シャドウ氷罠の育成例。PoB試算。本人の装備・実測値ではない。点数やレベルが違えば差を明示し、補間しない。'};
  } catch {return null;}
}

async function guide(config,q) {
  const body=await dataset(config,guideFile).catch(()=>null);
  if (!body) return [];
  const lines=body.split(/\r?\n/);
  let section='';
  const hits=[];
  for (const [i,raw] of lines.entries()) {
    const line=raw.replace(/\[([^\]]+)\]\(https:\/\/poe2db\.tw\/[^)]+\)/gi,'$1');
    if (line.startsWith('#')) {section=line;continue;}
    if (!/^## (原石を使う順番|PoBでできたことと限界|実機で見る4点)$/.test(section) ||
        !line.trim() || /private|[\\/]|https?:|\x60{3}|[a-z0-9_-]{50}/i.test(line.replace(/(\d)\/(?=\d)/g,'$1'))) continue;
    const score=['原石','筋力','耐性','防御','発火','凍結','追撃','コンカッシブ','スピリット','予約','火罠','サポート','実機','PoB',...q.match(/\d+点/g)||[]]
      .filter(word=>q.includes(word)&&line.includes(word)).length;
    if (score || (/育成|ジェム/.test(q)&&section.includes('原石'))) hits.push({
      path:guideFile,line_start:i+1,line_end:i+1,score,excerpt:line.slice(0,550)
    });
  }
  return hits.sort((a,b)=>b.score-a.score).slice(0,3);
}

export async function researchFor(config,question,build) {
  const subject=question+' '+(build||'');
  const numeric=/比較|評価|探索|計算|候補|火力|dps|何点|何ポイント|最短|最適|育成順|何案|振り方|ビルド/i.test(question);
  const topic=/poe|攻略|ビルド|スキル|装備|罠|トラップ|弓|ジェム|クラフト|ボス|耐性|パッチ|研究|research|パッシブ|育成|アセンダンシー|サポート/i.test(question);
  const evaluation=numeric ? await evaluate(config, /氷罠|冷気罠|フリージング|雷弓|雷矢|ライトニングアロー|lightning arrow|freezing trap|lookahead-/i.test(question)?question:subject) : null;
  const q=subject.normalize('NFKC');
  const shadow=comparable(config.version)==='1.0' && /氷罠|冷気罠|フリージング|freezing trap|シャドウ|コンカッシブ/i.test(q)
    && !/雷弓|ライトニングアロー|雷矢/.test(question);
  const dedicated=[bowFile,spiritFile,guideFile,trapFile];
  const generic=config.allow?.filter(x=>!dedicated.includes(x)) || [];
  const hits=topic && generic.length ? await searchResearch(config.root,generic,subject) : [];
  const sample=shadow?await campaign(config,q):null;
  const selected=shadow?await guide(config,q):[];
  const excerpts=[...selected,...hits.filter(h=>!dedicated.includes(h.path))].filter(h=>versionOf(h.path)==='版不明' ||
    comparable(config.version)===versionOf(h.path).split(' ')[0]).slice(0,4).map(h=>({
    ...h,path:redact(h.path),version:versionOf(h.path),excerpt:redact(h.excerpt),excerptHash:hash(h.excerpt)
  }));
  const files=excerpts.map(h=>redact(h.path)+':'+h.line_start+'–'+h.line_end+' ('+h.version+', 抜粋 '+h.excerptHash+')');
  if (evaluation?.result) files.unshift(evaluation.file+' ('+evaluation.version+', '+evaluation.sha256Prefix+')');
  if (sample) files.push(spiritFile+' (1.0 preview, PoB '+sample.engine+', '+sample.name+', '+sample.sha256Prefix+')');
  return {evaluation,excerpts,files,sample};
}
