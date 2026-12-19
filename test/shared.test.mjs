import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {setImmediate as settle} from 'node:timers/promises';
import * as modules from 'node:module';
import {Client, ChannelType, MessageFlags, PermissionFlagsBits as P} from 'discord.js';
import {AudioPlayerStatus, VoiceConnectionStatus, entersState} from '@discordjs/voice';
import {readConfig} from '../src/core.mjs';
import {channelPolicy, testResource} from '../src/discord.mjs';
import {ObsRpc} from '../src/capture.mjs';

const g='100000000000000001',t='100000000000000002',v='100000000000000003';
const owner='100000000000000004',friend='100000000000000005',bot='100000000000000006';
const env={DISCORD_GUILD_ID:g,DISCORD_TEXT_CHANNEL_ID:t,DISCORD_SHARED_PAIR:[g,t,v].join(':')};
const channel=(id,type,granted=[])=>({id,type,guild:{id:g,roles:{everyone:{}}},
  permissionsFor:()=>({has:flag=>granted.includes(flag)})});

test('shared access is pinned to exactly one channel pair and cannot publish even with posting enabled',()=>{
  const config=readConfig({...env,DISCORD_RESULT_TTL_SECONDS:'300',DISCORD_TEXT_ANSWERS:'1'});
  assert.equal(config.textAnswers,false);
  assert.equal(config.postMs,0);
  const p=channelPolicy(g,t,config.sharedVoiceId);
  const text=channel(t,ChannelType.GuildText,[P.ViewChannel]);
  const voice=channel(v,ChannelType.GuildVoice,[P.ViewChannel,P.Connect]);
  assert.ok(p.text(text)&&p.voice(voice));
  assert.equal(p.canPost(text),false);
  assert.equal(p.canPost(channel(t,ChannelType.GuildText)),false);
  assert.equal(p.text({...text,id:friend}),false);
  assert.equal(p.voice({...voice,id:friend}),false);
  assert.equal(p.text({...text,guild:{id:friend}}),false);
  assert.equal(p.voice({...voice,guild:{id:friend}}),false);
  assert.equal(p.text({...text,type:ChannelType.PublicThread}),false);
  assert.equal(p.voice({...voice,type:ChannelType.GuildStageVoice}),false);
  assert.equal(p.voice(null),false);
  for (const bad of [g+':'+t+':*',g+':'+v+':'+t,bot+':'+t+':'+v,g+':'+t+':'+t,env.DISCORD_SHARED_PAIR+':'+bot])
    assert.throws(()=>readConfig({...env,DISCORD_SHARED_PAIR:bad}),/DISCORD_SHARED_PAIR/);
});

test('without an exception, existing private rooms still require both voice denies',()=>{
  const p=channelPolicy(g,t,readConfig({}).sharedVoiceId);
  assert.ok(p.text(channel(t,ChannelType.GuildText))&&p.voice(channel(v,ChannelType.GuildVoice)));
  assert.ok(p.canPost(channel(t,ChannelType.GuildText)));
  assert.equal(p.text(channel(t,ChannelType.GuildText,[P.ViewChannel])),false);
  for (const flag of [P.ViewChannel,P.Connect])
    assert.equal(p.voice(channel(v,ChannelType.GuildVoice,[flag])),false);
});

test('offline chime encodes to audible Discord-sized Opus frames without a recording',async()=>{
  const {default:Opus}=await import('opusscript');
  const decoder=new Opus(48000,2,2049);
  let samples=0,peak=0;
  try {
    for await (const packet of testResource().playStream) {
      const data=decoder.decode(packet);
      assert.equal(data.length,3840);
      for (let i=0;i<data.length;i+=4) peak=Math.max(peak,Math.abs(data.readInt16LE(i)));
      samples+=data.length/4;
    }
  } finally {decoder.delete();}
  assert.ok(peak>1000 && samples>48000 && samples<480000);
});

// Replace only the VC connection boundary in the entry point. Never log in
// or register real commands during integration tests.
for (const shared of [true,false]) for (const ai of [false,true]) test((shared?'shared':'private')+' command lifecycle, ephemeral only, AI='+ai,
  {skip:!modules.registerHooks && 'Node 22.15+ required for isolated voice import'},async ctx=>{
    const fixture=String(shared)+'-'+ai;
    const originalSignals=new Set(process.listeners('SIGTERM'));
    const calls=[];
    let client,connection,player;
    const cache=new Map(),mics=new Map();
    const guild={id:g,voiceStates:{cache},roles:{everyone:{}}};
    const text={...channel(t,ChannelType.GuildText,shared?[P.ViewChannel]:[]),guild,send:async()=>{calls.push('public');}};
    const voice={...channel(v,ChannelType.GuildVoice,shared?[P.ViewChannel,P.Connect]:[]),guild};
    const state=id=>({id,streaming:id===owner,channelId:v,channel:voice,guild,member:{user:{bot:id===bot}}});
    cache.set(owner,state(owner));
    const join=opts=>{
      calls.push(opts);
      cache.set(bot,state(bot));
      connection=Object.assign(new EventEmitter(),{
        state:{status:VoiceConnectionStatus.Ready},
        receiver:{
          speaking:Object.assign(new EventEmitter(),{users:new Map()}),
          subscribe(id) {
            const mic=new PassThrough({objectMode:true});
            mics.set(id,mic);
            return mic;
          }
        },
        subscribe:p=>{player=p;},
        destroy:()=>{cache.delete(bot);connection.state.status=VoiceConnectionStatus.Destroyed;}
      });
      return connection;
    };
    const voiceUrl=import.meta.resolve('@discordjs/voice');
    const entry=new URL('../src/main.mjs',import.meta.url).href;
    const localUrl=import.meta.resolve('../src/local.mjs');
    let press,closed=false,deliver,idle=false,detect=async()=>null;
    const starts=[],turns=[];
    globalThis.testLutiaKeys=async(key,onKey)=>{
      assert.equal(key,'F8');
      press=onKey;
      return {registered:true,ready:true,beep(){},close(){closed=true;},detect:(...args)=>detect(...args)};
    };
    globalThis.testLutiaTurn=class {
      run({id,signal,onResult,onReady,nativeAudio,pcm}) {
        starts.push(id);
        deliver=onResult;
        idle=false;
        const close=onReady(()=>{},()=>idle);
        turns.push({id,signal,nativeAudio,pcm,mic:mics.get(id),deliver});
        return new Promise(resolve=>signal.addEventListener('abort',()=>{
          close();
          resolve({heard:false});
        },{once:true}));
      }
    };
    const hooks=modules.registerHooks({resolve(name,context,next){
      if (name==='./settings.mjs' && context.parentURL?.startsWith(entry)) {
        const body='export {discordIssues} from '+JSON.stringify(import.meta.resolve('../src/settings.mjs'))+';export const settings=()=>globalThis.testLutiaSettings;';
        return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(body)+'#'+fixture};
      }
      if (name==='./local.mjs' && context.parentURL?.startsWith(entry)) {
        const body='export {keyAction} from '+JSON.stringify(localUrl)+';export const localControls=globalThis.testLutiaKeys;';
        return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(body)+'#'+fixture};
      }
      if (name==='./realtime.mjs' && context.parentURL?.startsWith(entry))
        return {shortCircuit:true,url:'data:text/javascript,export%20const%20RealtimeTurn%3DglobalThis.testLutiaTurn%3B#'+fixture};
      if (name==='./game.mjs' && context.parentURL?.startsWith(entry)) {
        const body="export const gameWindow=owner=>({owner,probe:async()=>'window',close:()=>{}});";
        return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(body)};
      }
      if (name==='@discordjs/voice' && context.parentURL?.startsWith(entry)) {
        const body="export * from "+JSON.stringify(voiceUrl)+";export const joinVoiceChannel=globalThis.testLutiaJoin;";
        return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(body)+'#'+fixture};
      }
      return next(name,context);
    }});
    globalThis.testLutiaJoin=join;
    ctx.after(()=>{
      for(const listener of process.listeners('SIGTERM')) if(!originalSignals.has(listener)) {
        process.off('SIGTERM',listener);process.off('SIGINT',listener);listener();
      }
      hooks.deregister();delete globalThis.testLutiaJoin;
      delete globalThis.testLutiaTurn;delete globalThis.testLutiaKeys;
      delete globalThis.testLutiaSettings;
    });
    globalThis.testLutiaSettings={...env,DISCORD_SHARED_PAIR:shared?env.DISCORD_SHARED_PAIR:'',DISCORD_TOKEN:'fixture',OWNER_ID:owner,OPENAI_API_KEY:ai?'fixture':'',WAKE_STT:'1',LOCAL_POE2:'1',LUTIA_HOTKEY:'F8',OBS_STREAM_ANALYSIS:'1',OBS_WS_PASSWORD:'fixture'};
    const obs=[];
    let crop=10;
    ctx.mock.method(ObsRpc.prototype,'use',async fn=>fn(async type=>{
      obs.push(type);
      if (type==='GetSceneItemList') return {sceneItems:[{sceneItemEnabled:true,inputKind:'window_capture',sourceName:'Discord',sceneItemId:1}]};
      if (type==='GetInputSettings') return {inputKind:'window_capture',inputSettings:{window:'View:Discord.exe'}};
      if (type==='GetSceneItemTransform') return {sceneItemTransform:{cropLeft:crop,cropTop:0,cropRight:0,cropBottom:0}};
      throw Error('unexpected OBS request');
    }));
    ctx.mock.method(Client.prototype,'login',async function(){client=this;client.user={id:bot};});
    await import(entry+'?fixture='+fixture);
    const handle=client.listeners('interactionCreate')[0];
    const change=client.listeners('voiceStateUpdate')[0];
    let seq=0;
    const run=async (sub,id=owner,channel=text,customId=null,enabled=false)=>{
      let result,ephemeral=false;
      const receive=async m=>{ephemeral=m.flags===MessageFlags.Ephemeral;result=m;};
      await handle({guild,guildId:g,user:{id},id:String(++seq),channel,channelId:channel.id,
        customId,isButton:()=>!!customId,isChatInputCommand:()=>!customId,commandName:'poe',
        options:{getSubcommand:()=>sub,getBoolean:name=>name==='wake'?shared && ai:enabled,getUser:()=>({id:friend})},
        reply:receive,deferReply:receive,deferUpdate:async()=>{ephemeral=true;},editReply:async m=>{ result=typeof m==='string'?{content:m}:m; },
        update:async m=>{ephemeral=true;result=m;}
      });
      assert.ok(ephemeral,sub+' must be private');
      return result;
    };
    assert.match((await run('status')).content,/オンライン/);
    assert.match((await run('join',owner,{...text,id:friend})).content,/指定/);
    assert.match((await run('join',friend)).content,/ホスト/);
    cache.get(owner).channel=shared?{...voice,id:friend}:{...voice,permissionsFor:()=>({has:()=>true})};
    assert.match((await run('join')).content,shared?/設定したVC/:/拒否/);
    cache.set(owner,state(owner));
    const joined=await run('join');
    assert.match(joined.content,/VCに参加/);
    assert.ok(joined.content.length<230);
    if(ai) {
      press();
      assert.deepEqual(starts,[]);
      const details=await run('',owner,text,joined.components[0].components[1].custom_id);
      assert.match(details.content,/保持/);
    }
    const joinButton=joined.components[0].components[0].custom_id;
    assert.match(joinButton,/^lutia-consent:/);
    assert.equal(calls[0].selfDeaf,!ai);
    assert.match((await run('test')).content,/全員/);
    const approved=await run('',owner,text,joinButton);
    if(ai) {
      press();
      assert.deepEqual(starts,[owner]);
      deliver({text:'本人のみの装備比較',links:['https://poe2db.tw/jp/Traps'],files:[]});
      assert.match((await run('last')).content,/本人のみの装備比較[\s\S]*poe2db/);
      assert.doesNotMatch((await run('last',friend)).content,/本人のみの装備比較/);
      press();
      await new Promise(resolve=>setImmediate(resolve));
    }
    if(ai) assert.match(approved.content,/poe talk.*poe done/);
    if (ai && process.platform==='win32') {
      const screen=approved.components[0].components[0].custom_id;
      assert.match(screen,/^lutia-screen:/);
      const granted=await run('',owner,text,screen);
      assert.match(granted.content,/画面を許可しました/);
      assert.match(granted.content,/poe status.*poe metrics/);
      assert.match((await run('status')).content,/自分の画面 有効.*リプレイ 無効.*見守り 無効/);
      await run('screen');
      assert.match((await run('',owner,text,screen)).content,/古い確認/);
    }
    const status=await run('status');
    if(ai) assert.match(status.content,/会話 待機中.*\n.*F8 有効/);
    assert.match(status.content,/全員同意 済/);
    if (ai) {
      assert.match(status.content,/450\/450秒.*返答後の待ち時間は最大45秒/);
      assert.match(status.content,/API概算/);
    } else {
      assert.match(status.content,/接続テスト専用/);
      assert.doesNotMatch(status.content,/API概算|残り枠|見守り/);
    }
    assert.match((await run('',owner,text,joinButton)).content,/やり直し/);
    await run('off');
    if(ai) deliver({text:'too late',links:[],files:[]});
    const consent=await run('consent');
    if(ai){
      const token=consent.components[0].components[0].custom_id;
      assert.match((await run('test')).content,/全員/);
      await run('off');
      assert.match((await run('',owner,text,token)).content,/やり直し/);
      const fresh=await run('consent');
      await run('',owner,text,fresh.components[0].components[0].custom_id);
    } else {
      assert.match((await run('talk')).content,/接続テスト専用/);
      assert.equal(connection.receiver.speaking.listenerCount('start'),0);
    }
    assert.match((await run('status')).content,/全員同意 済/);
    if(ai) assert.match((await run('last')).content,/表示できる攻略回答はありません/);
    await run('test');
    await entersState(player,AudioPlayerStatus.Playing,2000);
    assert.equal(player.state.status,AudioPlayerStatus.Playing);
    cache.set(friend,state(friend));
    change({channelId:null},state(friend));
    assert.equal(player.state.status,AudioPlayerStatus.Idle);
    assert.match((await run('status')).content,/全員同意 未完了/);
    assert.match((await run('test')).content,/全員/);
    if (ai) {
      cache.get(friend).streaming=true;
      change(state(friend),cache.get(friend));
      assert.match((await run('bind')).content,/全員/);
      const prompt=await run('consent',friend);
      await run('',friend,text,prompt.components[0].components[0].custom_id);
      assert.match((await run('bind',friend)).content,/ホスト専用/);
      assert.match((await run('bind')).content,/登録しました/);
      const stale=(await run('status',friend)).components[0].components[0].custom_id;
      await run('bind');
      assert.match((await run('',friend,text,stale)).content,/古い確認/);
      for (const sub of ['replay','watch']) assert.match((await run(sub,friend,text,null,true)).content,/許可/);
      const prompt2=await run('status',friend);
      assert.match(prompt2.content,/OBSからOpenAIへ送ります/);
      const confirm=prompt2.components[0].components[0].custom_id;
      assert.match((await run('',owner,text,confirm)).content,/古い確認/);
      assert.match((await run('',friend,text,confirm)).content,/質問に応じて/);
      assert.match((await run('status',friend)).content,/画面 有効.*リプレイ 無効.*見守り 無効/);
      await run('replay',friend,text,null,true);
      await run('watch',friend,text,null,true);
      assert.match((await run('status',friend)).content,/画面 有効.*リプレイ 有効.*見守り 有効/);
      assert.match((await run('status')).content,/画面 無効.*リプレイ 無効.*見守り 無効/);
      await run('screen',friend);
      assert.match((await run('status',friend)).content,/画面 無効.*リプレイ 無効.*見守り 無効/);
      await run('bind');
      await run('screen',friend,text,null,true);
      await run('talk',friend);
      deliver({text:'private frame answer',links:[],files:[],screenDerived:true});
      assert.match((await run('last',friend)).content,/private frame answer/);
      crop++;
      assert.doesNotMatch((await run('last',friend)).content,/private frame answer/);
      assert.match((await run('last',friend)).content,/表示できる攻略回答はありません/);
      assert.match((await run('status',friend)).content,/画面 無効/);
      assert.equal(obs.includes('GetSourceScreenshot'),false);

      // After the previous stream was revoked, start a fresh, audio-only
      // two-person exchange. Only the owner opted in to extra mic analysis.
      await settle();
      await run('talk',owner,text,null,true);
      const first=turns.at(-1),count=turns.length;
      assert.equal(first.id,owner);
      assert.equal(first.nativeAudio,true);
      const {speaking}=connection.receiver;
      const previousMic=mics.get(friend);
      speaking.emit('start',friend);
      assert.equal(mics.get(friend),previousMic,'no guest subscription during an active answer');
      assert.match((await run('talk',friend)).content,/音声処理中/);
      idle=true;
      speaking.users.set(owner,Date.now());
      assert.match((await run('talk',friend)).content,/音声処理中/);
      speaking.users.delete(owner);
      assert.match((await run('status',friend)).content,/交代できます/);
      if (shared) {
        const {default:Opus}=await import('opusscript');
        const codec=new Opus(48000,2,2049);
        ctx.after(()=>codec.delete());
        const data=Buffer.alloc(3840);
        for(let i=0;i<960;i++) for(const offset of [0,2])
          data.writeInt16LE(Math.round(8000*Math.sin(i*0.1)),i*4+offset);
        const speak=async()=>{
          const old=mics.get(friend);
          speaking.emit('start',friend);
          const mic=mics.get(friend);
          assert.notEqual(mic,old);
          for(let i=0;i<20;i++) mic.write(Buffer.from(codec.encode(data,960)));
          mic.end();
          await settle();
        };
        await speak();
        assert.equal(turns.length,count,'ordinary speech stays local');
        let finish,detectSignal;
        detect=(_,signal)=>new Promise(resolve=>{finish=resolve;detectSignal=signal;});
        await speak();
        speaking.emit('start',owner);
        assert.ok(detectSignal.aborted);
        finish('ルティア');
        await settle();
        assert.equal(turns.length,count,'current speaker has priority over a pending match');
        detect=async()=>'ルティア';
        await speak();
      } else {
        speaking.emit('start',friend);
        assert.equal(mics.get(friend),previousMic,'no wake detection with wake:false');
        await run('talk',friend);
      }
      await settle();
      assert.equal(turns.length,count+1);
      const second=turns.at(-1);
      assert.equal(second.id,friend);
      assert.ok(first.signal.aborted && first.mic.destroyed);
      assert.ok(!second.mic.destroyed && !second.nativeAudio);
      assert.equal(Boolean(second.pcm?.length),shared);
      first.deliver({text:'late reply',links:[],files:[]});
      assert.doesNotMatch((await run('last')).content,/late reply/);
      press();
      assert.equal(second.signal.aborted,false,'hotkey cannot interrupt the guest');
      idle=true;
      press();
      await settle();
      assert.ok(second.signal.aborted && second.mic.destroyed);
      assert.equal(turns.at(-1).id,owner);
      assert.ok(!turns.at(-1).nativeAudio);
      await run('off',friend);
      assert.ok(turns.at(-1).signal.aborted);
      press();
      assert.equal(turns.length,count+2,'no new session after withdrawal');
    }
    cache.delete(owner);
    change(state(owner),{id:owner,guild,channelId:null});
    assert.equal(connection.state.status,VoiceConnectionStatus.Destroyed);
    if(ai) assert.ok(closed);
    assert.equal(calls.length,1,'only the authorized join, no public sends');
  });
