import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createInterface} from 'node:readline/promises';
import {ObsRpc,sceneName,fingerprint} from './capture.mjs';
import {settings} from './settings.mjs';

const env=settings();
if (env.OBS_STREAM_ANALYSIS!=='1' || !env.OBS_WS_PASSWORD || !/^\d{17,20}$/.test(env.OBS_FRIEND_ID??'')) {
  console.error('専用OBS用の設定が必要です。通常のOBSはこの補助ツールを使わず、セットアップ手順に沿って接続してください。');
  process.exit(1);
}
const rpc=new ObsRpc({url:env.OBS_WS_URL || undefined,password:env.OBS_WS_PASSWORD});
const scene=sceneName(env.OBS_FRIEND_ID);
const inputName='Lutia Discord Popout';
const prompt=createInterface({input:process.stdin,output:process.stdout});
async function inspect(req) {
  const collection=await req('GetSceneCollectionList');
  const {sceneItems}=await req('GetSceneItemList',{sceneName:scene});
  if (collection.currentSceneCollectionName!=='Lutia'||sceneItems.length!==1||
      sceneItems[0].sourceName!==inputName||sceneItems[0].inputKind!=='window_capture')
    throw Error('wrong collection');
  const {propertyItems}=await req('GetInputPropertiesListPropertyItems',{inputName,propertyName:'window'});
  return propertyItems.filter(p=>p.itemEnabled!==false && /:Discord\.exe$/i.test(p.itemValue));
}
async function connect() {
  try {await rpc.use(req=>req('GetVersion'));return;} catch {}
  const cwd=resolve('.obs-lutia/bin/64bit');
  const child=spawn(resolve(cwd,'obs64.exe'),['--portable','--disable-updater','--collection','Lutia'],{
    cwd,detached:true,stdio:'ignore',
    env:Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(systemroot|windir|path|temp|tmp|userprofile|appdata|localappdata|programdata|programfiles|commonprogramfiles|allusersprofile|comspec|username)$/i.test(k)))
  });
  let failed=false;
  child.once('error',()=>{failed=true;});
  child.unref();
  for(let i=0;i<25 && !failed;i++) {
    await wait(1000);
    try {await rpc.use(req=>req('GetVersion'));return;} catch {}
  }
  throw Error('offline');
}
try {
  await connect();
  console.log('公式Discordで登録した配信者の配信だけをポップアウトしてください。');
  const choices=await rpc.use(inspect);
  if (choices.length<2) throw Error('no popout');
  choices.forEach((p,i)=>console.log(i+1,p.itemName.replace(/[\x00-\x1f]/g,'')));
  const answer=await prompt.question('友人の配信専用ウィンドウの番号（チャット・通常画面は選択不可。不明ならEnterで中止）> ');
  const selected=choices[Number(answer)-1];
  if (selected) {
    await rpc.use(async req=>{
      const matches=(await inspect(req)).filter(p=>p.itemValue===selected.itemValue);
      if (matches.length!==1) throw Error('ambiguous');
      await req('SetInputSettings',{inputName,inputSettings:{window:selected.itemValue,priority:0,
        method:2,cursor:false,client_area:true,capture_audio:false},overlay:true});
      await req('SetCurrentProgramScene',{sceneName:scene});
      await wait(800);
      await fingerprint(req,scene);
    });
    console.log('OBSで本人のゲームだけが映ることを確認し、必要ならAltドラッグで端を調整。');
    console.log('確認後、指定テキストでホストが /poe bind user:友人、本人が /poe screen enabled:true。');
    console.log('配信を切り替える前に /poe reset を実行し、専用OBSを閉じてください。');
  }
} catch {
  console.error('専用OBSとシーンを確認し、Discordの通常画面と配信ポップアウトの両方を最小化せずに開いてください。登録は完了していません。');
  process.exitCode=1;
} finally {prompt.close();}
