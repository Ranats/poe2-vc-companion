import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Backend} from '../src/backend.mjs';
import {Budget,readConfig} from '../src/core.mjs';
import {Metrics} from '../src/metrics.mjs';
import {dailySpend,usageLog,totals,byDay} from '../src/usage.mjs';

test('daily budget replaces positive seconds, persists, caps all routes and resets at UTC midnight',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lutia-budget-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let now=Date.UTC(2026,11,13,23,59,59);
  const config=readConfig({DAILY_USD_LIMIT:'2.00',USAGE_DAYS:'2'});
  const open=()=>dailySpend(config.dailyUsd,2,dir,()=>now);
  new Metrics(open().record).record('gpt-realtime-2.1',1.85);
  const daily=open(),budget=new Budget(config.limits,daily);
  assert.equal(daily.remaining(),.15);
  assert.ok(budget.take('live',600) && budget.take('stt',200));
  assert.equal(new Budget({live:0},daily).take('live'),false);
  assert.equal(budget.take('web',6),false);
  const m=new Metrics(daily.record);
  m.record('gpt-realtime-2.1',null);
  assert.equal(daily.remaining(),.05);
  m.record('gpt-6.2-sol',.04,{web:1});
  for(const k of Object.keys(config.limits)) assert.equal(budget.take(k),false);
  assert.equal(open().remaining(),0);
  now+=1000;
  assert.equal(daily.remaining(),2);
  assert.ok(budget.take('live',45));
  assert.throws(()=>readConfig({DAILY_USD_LIMIT:'2'}));
  assert.throws(()=>readConfig({DAILY_USD_LIMIT:'NaN',USAGE_DAYS:'2'}));
  assert.equal(dailySpend(0,2,dir,()=>now).remaining(),0);
});

test('UTC spend survives restart, excludes message bodies and expires',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lutia-totals-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let now=Date.UTC(2026,11,13);
  const meter=()=>new Metrics(usageLog(2,dir,()=>now));
  meter().tokens('gpt-6.2-sol',{usage:{input_tokens:1000,output_tokens:100},output:[{type:'web_search_call',text:'private'}]});
  meter().record('gpt-6.2-sol',null);
  assert.deepEqual(totals(dir),[{utc:'2026-12-13',model:'gpt-6.2-sol',calls:2,input:1000,output:100,seconds:0,web:1,usd:.013,unknown:1}]);
  assert.doesNotMatch(readFileSync(join(dir,'2026-12-13.jsonl'),'utf8'),/private/);
  meter().duration('gpt-transcribe',60);
  assert.deepEqual(byDay(totals(dir)),[{utc:'2026-12-13',calls:3,usd:.0175,unknown:1,web:1}]);
  now+=2*86400000;
  meter().duration('gpt-transcribe',60);
  assert.equal(totals(dir)[0].utc,'2026-12-15');
  assert.equal(totals(dir).length,1);
});

test('market query separates private analysis from web and never reuses stale prices',async()=>{
  const requests=[];
  const b=new Backend({config:{autoResearch:true,web:true,version:'1.0',allow:[],historyMs:60000},
    hub:{ready:()=>true,frame:async id=>'private-frame-'+id,verify:async()=>true},allowed:()=>true,
    budget:new Budget({web:1,backend:8}),transport:async(_,opts)=>{
      const body=JSON.parse(opts.body);requests.push(body);
      const web=body.tools?.some(x=>x.type==='web_search');
      return {ok:true,json:async()=>({output:[...(web?[{type:'web_search_call',status:'completed'}]:[]),
        {type:'message',content:[{type:'output_text',text:body.text?'{"terms":["Divine Orb"]}':web?'比較用市場データ':'回答',
          annotations:web?[{type:'url_citation',url:'https://poe.ninja/poe2/economy'}]:[]}]}]})};
    }});
  b.builds.set('a','private-build');
  b.publicFacts.set('a',{text:'old-price',links:[]});
  const result=await b.answer('a','これいくら？');
  assert.equal(requests.length,3);
  assert.match(JSON.stringify(requests[0].input),/private-frame-a/);
  assert.match(JSON.stringify(requests[1].input),/Divine Orb/);
  assert.doesNotMatch(JSON.stringify(requests[1]),/private|これいくら|old-price/);
  assert.match(JSON.stringify(requests[2].input),/比較用市場データ/);
  assert.deepEqual(result.links,['https://poe.ninja/poe2/economy']);
  await b.answer('b','今の相場は？');
  assert.equal(requests.length,4);
  assert.doesNotMatch(JSON.stringify(requests[3].input),/比較用市場データ|private-frame-a|private-build|old-price/);
  assert.match(JSON.stringify(requests[3].input),/未確認/);
});
