import {appendFileSync,mkdirSync,readdirSync,readFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const directory='.lutia-usage';
const daily=/^\d{4}-\d\d-\d\d\.jsonl$/;
export function usageLog(days,dir=directory,now=Date.now) {
  if (!Number.isInteger(days)||days<1||days>90) return;
  let current;
  return row=>{
    const day=new Date(now()).toISOString().slice(0,10);
    if (current!==day) {
      mkdirSync(dir,{recursive:true});
      const first=new Date(now()-(days-1)*86400000).toISOString().slice(0,10);
      for (const f of readdirSync(dir)) if (daily.test(f)&&f.slice(0,10)<first) unlinkSync(join(dir,f));
      current=day;
    }
    appendFileSync(join(dir,day+'.jsonl'),JSON.stringify(row)+'\n',{mode:0o600});
  };
}

// One Bot instance per ledger. Never silently start over if billing data is unreadable.
export function dailySpend(limit,days,dir=directory,now=Date.now) {
  const write=usageLog(days,dir,now);
  if (!Number.isFinite(limit) || limit<0 || !write) throw Error('日額設定には有効な DAILY_USD_LIMIT と USAGE_DAYS=1〜90 が必要です。');
  let day,spent,unknown,failed=false;
  function refresh() {
    const today=new Date(now()).toISOString().slice(0,10);
    if (day===today || failed) return;
    try {
      const rows=totals(dir,today);
      spent=0; unknown=0;
      for (const row of rows) {
        spent+=row.usd;
        unknown+=row.unknown;
      }
      day=today;
    } catch { failed=true; }
  }
  function remaining() {
    refresh();
    // Reserve a conservative allowance for interrupted calls with missing usage.
    return failed ? 0 : Math.max(0,Math.round((limit-spent-unknown*.10)*1e7)/1e7);
  }
  function record(row) {
    refresh();
    try { write(row); }
    catch(e) { failed=true; throw e; }
    spent+=row.usd;
    unknown+=row.unknown;
  }
  function report() {
    const left=remaining();
    if (failed) return '料金記録エラー・API停止';
    return '本日 約 $'+spent.toFixed(4)+' / $'+limit.toFixed(2)+'　残り $'+left.toFixed(4)+
      (unknown?'（未確定 '+unknown+'件・各$0.10仮確保）':'')+(left===0?'・API停止':'');
  }
  return {record,report,remaining};
}

export function totals(dir=directory,onlyDay) {
  const rows=new Map();
  let files;
  try {files=readdirSync(dir);} catch(e) {if(e.code==='ENOENT')return [];throw e;}
  for (const f of files.filter(x=>daily.test(x) && (!onlyDay || x===onlyDay+'.jsonl')).sort()) {
    for(const line of readFileSync(join(dir,f),'utf8').split('\n').filter(Boolean)) {
      const entry=JSON.parse(line),utc=f.slice(0,10),model=entry.model;
      if (!Number.isFinite(entry.usd) || entry.usd<0 || !Number.isSafeInteger(entry.unknown) || entry.unknown<0)
        throw Error('料金記録を確認してください。');
      const key=utc+' '+model;
      const sum=rows.get(key)??{utc,model,calls:0,input:0,output:0,seconds:0,web:0,usd:0,unknown:0};
      sum.calls++;
      for (const k of ['input','output','seconds','web','usd','unknown']) sum[k]+=entry[k]??0;
      rows.set(key,sum);
    }
  }
  return [...rows.values()].map(r=>({...r,usd:+r.usd.toFixed(7)}));
}
export function byDay(rows) {
  const days=new Map();
  for (const row of rows) {
    const day=days.get(row.utc) ?? {utc:row.utc,calls:0,usd:0,unknown:0,web:0};
    day.calls+=row.calls;
    day.usd+=row.usd;
    day.unknown+=row.unknown;
    day.web+=row.web;
    days.set(row.utc,day);
  }
  return Array.from(days.values(),day=>({...day,usd:+day.usd.toFixed(7)}));
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const rows=totals();
  if (rows.length) {
    console.log('UTC日別の概算（Web検索を含む） / unknown は使用量や料金が未確定の件数');
    console.table(byDay(rows));
    console.log('モデル別の内訳');
    console.table(rows);
    console.log('請求額とは異なることがあります。OpenAI Analytics で同じUTC期間とこのBot専用のAPIキーを選んで照合してください。');
  }
  else console.log('Lutiaの利用記録はまだありません。過去の支出はOpenAI Analyticsで確認してください。');
}
