import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {Backend} from './backend.mjs';
import {CaptureHub,sceneName} from './capture.mjs';
import {Budget,everyoneConsented,readConfig,wakeQuestion} from './core.mjs';
import {Notices} from './watch.mjs';
import {cliOptions} from './cli.mjs';

const {txt,ja}=cliOptions();

// This demo never imports the Discord client, the settings loader or a real
// capture adapter. Only the scene selection, consent and question paths are real.
const users=['1'.repeat(18),'2'.repeat(18)],bot='3'.repeat(18);
const participants=[...users,bot].map(id=>({id,channelId:'demo',member:{user:{bot:id===bot}}}));
const consent=new Set();
const allowed=id=>consent.has(id) && everyoneConsented(participants,'demo',bot,consent);
const scenes=new Map();
const equipment=ja?[
  ['指輪','火耐性が不足','火耐性が付いた指輪です。今の装備と交換しても冷気耐性が足りるか確認しましょう。'],
  ['ブーツ','移動速度を優先','移動速度が付いたブーツです。今の靴を外した後のライフも比べましょう。']
]:[
  ['ring','low fire resistance','The ring helps with fire resistance. Check your cold resistance after the swap.'],
  ['boots','prioritizing movement speed','Those boots add movement speed. Compare the life rolls before you switch.']
];
const noScreen=txt('I cannot see your screen. What is the item called?', '画面の許可がないので、装備の名前を教えてください。');
for (const [index,id] of users.entries()) {
  const width=320,height=180,data=Buffer.alloc(width*height*4);
  for (let i=0;i<width*height;i++) {
    data[4*i+index]=i%width>90?245:20;
    data[4*i+3]=255;
  }
  const image='data:image/jpeg;base64,'+jpeg.encode({data,width,height},90).data.toString('base64');
  scenes.set(sceneName(id),image);
}
const rpc={use:async fn=>fn(async(type,data)=>{
  if (type==='GetSceneItemList') return {sceneItems:[{sceneItemEnabled:true,inputKind:'window_capture',sceneItemId:1,sourceName:'Demo'}]};
  if (type==='GetInputSettings') return {inputKind:'window_capture',inputSettings:{window:'Demo:Discord.exe'}};
  if (type==='GetSceneItemTransform') return {sceneItemTransform:{cropTop:10,cropBottom:10,cropLeft:0,cropRight:0}};
  if (type==='GetSourceScreenshot') return {imageData:scenes.get(data.sourceName)};
  throw Error('Unexpected OBS operation');
})};
let clock=10000;
const hub=new CaptureHub({rpc,allowed,streaming:id=>users.includes(id),now:()=>clock});
const config=readConfig({});
const message=text=>({type:'message',content:[{type:'output_text',text}]});
const response=(...output)=>({ok:true,json:async()=>({output})});
const transport=async(_url,{body})=>{
  const request=JSON.parse(body);
  const content=request.input[0].content;
  const video=content.find(x=>x.type==='input_video_reference');
  if (video) {
    const last=request.input.at(-1);
    if (last.type!=='video_read_call_output') return response({
      type:'video_read_call',execution:'client',call_id:'demo',video_id:video.video_id,status:'completed',
      start_seconds:0,end_seconds:2,frames:{fps:2},modalities:['frames']
    });
    assert.equal(last.output.frames.length,4);
    assert.ok(last.output.frames.every(f=>f.image_url===scenes.get(sceneName(users[0]))));
    return response(message(txt('I can see a hit, but the clip is too short to identify the cause of death.',
      '直前の映像に被弾が映っています。死因を特定するには情報が足りません。')));
  }
  const image=content.find(x=>x.type==='input_image')?.image_url;
  const index=[...scenes.values()].indexOf(image);
  if (request.text?.format) {
    assert.equal(index,1);
    return response(message(JSON.stringify({event:'quest',confidence:.99,evidence:txt('Quest updated','クエスト更新'),
      message:txt('Your quest objective changed.','クエストの目標が更新されました。')})));
  }
  let text=noScreen;
  if (index>=0) {
    assert.ok(content[0].text.includes(equipment[index][1]));
    assert.ok(!content[0].text.includes(equipment[1-index][1]));
    text=equipment[index][2];
  }
  return response(message(text));
};
const backend=new Backend({config,budget:new Budget(config.limits),hub,allowed,transport});
const say=(label,text)=>console.log(label+txt('  ','　')+text);
try {
  console.log(txt('Lutia  |  Offline demo\nTwo fictional players, synthetic images and scripted answers. No Discord, API calls or screen capture.\nThe live bot speaks Japanese. This demo shows the conversation in English.\n',
    'Lutia  |  オフラインデモ\n架空の2人と合成画像を使います。回答はサンプルです。Discord・OpenAI・実画面には接続しません。\n'));
  consent.add(users[0]);
  assert.equal(allowed(users[0]),false);
  say(txt('Waiting','待機'),txt('One player has not consented yet. No processing starts.','1人がまだ同意していないので、処理を開始しません。'));
  consent.add(users[1]);
  for (const [i,id] of users.entries()) {
    backend.builds.set(id,equipment[i][1]);
    await hub.bind(id);
    assert.equal(hub.confirm(id),true);
  }
  say(txt('Ready','準備'),txt('Both players agreed to voice processing and allowed access to their own streams.',
    '2人とも音声に同意し、それぞれ自分の配信を許可しました。'));
  for (const [i,id] of users.entries()) {
    const question=txt('Lutia, should I keep this?', 'ルティア、この装備どう？');
    say('\n'+['A','B'][i]+txt(' (','（')+equipment[i][1]+txt(')','）'),question);
    const result=await backend.answer(id,wakeQuestion(question));
    assert.ok(result.text.includes(equipment[i][0]));
    say('Lutia',result.text);
  }
  say('\nA',txt('Enables replay. “Lutia, why did I die?”','リプレイを許可。「ルティア、今の死因は？」'));
  hub.replay(users[0],true);
  for (let i=0;i<4;i++) {clock+=500;await hub.sample(users[0]);}
  assert.equal(hub.recording(users[1]),false);
  const replay=await backend.answer(users[0],txt('Why did I die?','今の死因は？'),undefined,{at:clock});
  assert.match(replay.visual,/4枚/);
  say('Lutia',replay.text+txt(' (4 replay frames)','（'+replay.visual+'）'));
  say('\nB',txt('Enables periodic checks. The same quest update appears twice.','見守りを許可。同じ表示が続いた場合を試します。'));
  const notices=new Notices(config.watchCooldown,()=>clock),state={};
  const event=await backend.observe(users[1],await hub.frame(users[1]));
  assert.ok(notices.allow(state,event));
  notices.mark(state,event);
  say('Lutia',event.message);
  clock+=config.watchInterval;
  assert.equal(notices.allow(state,event),false);
  say(txt('Watch','見守り'),txt('Duplicate alert suppressed.','同じ通知は繰り返しません。'));
  hub.revoke(users[0]);
  assert.equal(hub.clip(users[0]),null);
  backend.clearContext(users[0]);
  assert.equal(hub.ready(users[1]),true);
  say('\nA',txt('Revokes screen access. “What about this one?”','画面の許可を解除。もう一度「これどう？」'));
  const after=await backend.answer(users[0],txt('What about this one?','これどう？'));
  assert.equal(after.text,noScreen);
  say('Lutia',after.text);
  console.log(txt('\nRun npm run setup to create your own local settings. See docs/SETUP.md.',
    '\n実際に試すには npm run setup -- --lang=ja で自分の設定を作成してください。'));
} finally {hub.close();}
