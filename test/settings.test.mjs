import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createSettings,discordIssues,settings} from '../src/settings.mjs';
import {readConfig} from '../src/core.mjs';
import {resultSummary} from '../src/results.mjs';
import {cliOptions} from '../src/cli.mjs';

test('CLI language does not weaken strict or OBS diagnostics, and errors never echo unexpected input',()=>{
  const en=cliOptions({args:[]});
  const ja=cliOptions({args:['--lang=ja','--check-obs','--strict','--verbose'],diagnostics:true});
  assert.equal(en.txt('English','日本語'),'English');
  assert.equal(ja.txt('English','日本語'),'日本語');
  assert.ok(ja.checkObs && ja.strict && ja.verbose);
  assert.equal(en.checkObs,false);
  assert.throws(()=>cliOptions({args:['--token=private-value']}),error=>!error.message.includes('private-value'));
  assert.throws(()=>cliOptions({args:['--lang=private-value']}),error=>!error.message.includes('private-value'));
  assert.throws(()=>cliOptions({args:['--check-obs']}),/--lang/);
  assert.throws(()=>cliOptions({args:['--strcit'],diagnostics:true}),/--strict/);
});

test('blank or missing local keys never inherit a machine-wide account; setup never replaces credentials',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'lutia-settings-'));
  const url=pathToFileURL(dir+'/');
  const saved=process.env.OPENAI_API_KEY;
  t.after(async()=>{
    if (saved===undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY=saved;
    await rm(dir,{recursive:true,force:true});
  });
  process.env.OPENAI_API_KEY='unrelated-machine-key';
  assert.throws(()=>settings(url),/setup/);
  assert.equal(settings(url,{optional:true}).OPENAI_API_KEY,undefined);
  const template=await readFile(new URL('../.env.example',import.meta.url),'utf8');
  await writeFile(join(dir,'.env.example'),template);
  assert.ok(createSettings(url));
  const env=settings(url);
  const defaults=readConfig(env);
  assert.equal(defaults.key,'');
  assert.equal(defaults.obsStream,false);
  assert.equal(defaults.postMs,0);
  assert.equal(defaults.autoResearch,false);
  assert.equal(defaults.wake,false);
  assert.ok(discordIssues(env).length);
  const local='OPENAI_API_KEY="installation-key"\nDISCORD_TOKEN=fixture\n';
  await writeFile(join(dir,'.env'),local);
  assert.equal(createSettings(url),false);
  assert.equal(await readFile(join(dir,'.env'),'utf8'),local);
  assert.equal(readConfig(settings(url)).key,'installation-key');
  await writeFile(join(dir,'.env'),'DISCORD_TOKEN=fixture\n');
  assert.equal(readConfig(settings(url)).key,undefined);
});

test('OBS is an independent opt-in, even on existing installations',()=>{
  assert.equal(readConfig({OBS_WS_PASSWORD:'example'}).obsStream,false);
  assert.throws(()=>readConfig({OBS_STREAM_ANALYSIS:'1'}),/OBS_WS_PASSWORD/);
  assert.equal(readConfig({OBS_WS_PASSWORD:'example',OBS_STREAM_ANALYSIS:'1'}).obsStream,true);
  for (const env of [{OBS_STREAM_ANALYSIS:'yes'},{LUTIA_SNAPSHOT_KEY:'F8'},{SNAPSHOT_SECONDS:'0'},{USAGE_DAYS:'91'}])
    assert.throws(()=>readConfig(env));
});

test('last answer is bounded, redacted and contains no hidden prompt or transcript fields',()=>{
  const text=resultSummary({text:'@everyone token=private123 ****',question:'private question',
    transcript:'private transcript',links:['https://poe2db.tw/jp/Traps'],files:['build.md:3']});
  assert.match(text,/poe2db\.tw/);
  assert.match(text,/build\.md/);
  assert.doesNotMatch(text,/@everyone|private/);
  assert.ok(resultSummary({text:'装備'.repeat(2000),files:Array(15).fill('x'.repeat(220))}).length<=1950);
});
