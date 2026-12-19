import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {WebSocketServer} from 'ws';
import jpeg from 'jpeg-js';
import {CaptureHub,ObsRpc,sceneName,obsAuthentication,jpegData,fingerprint,checkScenes} from '../src/capture.mjs';
const A='123456789012345678',B='223456789012345678';
function frame(visible=true){
  const width=320,height=180;
  const data=Buffer.alloc(width*height*4,255);
  for(let i=0;i<data.length;i+=4){
    const value=visible&&i<data.length/2?190:0;
    data[i]=data[i+1]=data[i+2]=value;
  }
  return 'data:image/jpg;base64,'+jpeg.encode({data,width,height}).data.toString('base64');
}
const img=frame();
test('OBS preflight validates matching scenes only, without taking screenshots or exposing source names',async()=>{
  const {rpc,set,shots}=mock();
  const inspect=who=>rpc.use(req=>checkScenes((type,data)=>{
    if (type==='GetSceneList') return {scenes:['private',sceneName(A),sceneName(B)].map(sceneName=>({sceneName}))};
    if (type==='GetSceneItemList') {
      assert.notEqual(data.sceneName,'private');
      set('crop',data.sceneName===sceneName(A)?10:0);
    }
    return req(type,data);
  },who));
  assert.deepEqual(await inspect(),[true,false]);
  assert.deepEqual(await inspect(B),[false]);
  assert.deepEqual(await inspect('9'.repeat(18)),[]);
  assert.deepEqual(shots,[]);
  assert.throws(()=>new ObsRpc({url:'private-string',password:'xyz'}),e=>!JSON.stringify(e).includes('private-string'));
});
test('a confirmed source changing clears its own downstream context exactly once',async()=>{
  const {hub,set}=mock();
  const removed=[];
  hub.onRevoke=id=>removed.push(id);
  await hub.bind(A);hub.confirm(A);
  await hub.bind(B);hub.confirm(B);
  set('crop',30);
  assert.equal(await hub.frame(A),null);
  hub.revoke(A);
  assert.deepEqual(removed,[A]);
  assert.ok(hub.ready(B));
  hub.close();
});
const mock=()=>{let consent=true,stream=true,window='Discord:Chrome_WidgetWin_1:Discord.exe',crop=20,extra=false,changeDuring=false,shots=[],requests=[];const rpc={use:async fn=>fn(async(type,data)=>{requests.push([type,data]);if(type==='GetSceneItemList')return {sceneItems:[{sceneItemEnabled:true,inputKind:'window_capture',sourceName:'Discord window',sceneItemId:1},...(extra?[{}]:[])]};if(type==='GetInputSettings')return {inputKind:'window_capture',inputSettings:{window}};if(type==='GetSceneItemTransform')return {sceneItemTransform:{cropLeft:crop,cropTop:0,cropRight:0,cropBottom:0}};if(type==='GetSourceScreenshot'){shots.push(data.sourceName);if(changeDuring)crop++;return {imageData:img};}throw Error('unexpected request');})};const hub=new CaptureHub({rpc,allowed:()=>consent,streaming:()=>stream});return {hub,rpc,shots,requests,set:(key,value)=>{if(key==='consent')consent=value;if(key==='stream')stream=value;if(key==='window')window=value;if(key==='crop')crop=value;if(key==='extra')extra=value;if(key==='changeDuring')changeDuring=value;}};};
test('Discord ID only selects a fixed scene, invalid IDs rejected',()=>{assert.equal(sceneName(A),'GoLive-'+A);assert.throws(()=>sceneName('../other'));});
test('OBS authentication algorithm; local password protected endpoint only',()=>{const sha=x=>createHash('sha256').update(x).digest('base64');assert.equal(obsAuthentication('password','salt','challenge'),sha(sha('passwordsalt')+'challenge'));assert.throws(()=>new ObsRpc({url:'ws://example.com:4455',password:'x'}));assert.throws(()=>new ObsRpc({password:''}));});
test('capture requires host registration, active stream, and personal confirmation',async()=>{const {hub,shots,set}=mock();assert.equal(await hub.frame(A),null);await hub.bind(A);assert.equal(await hub.frame(A),null);assert.equal(hub.confirm(A),true);assert.ok(await hub.frame(A));set('stream',false);assert.equal(await hub.frame(A),null);assert.deepEqual(shots,[sceneName(A)]);});
test('switch speaker only selects corresponding registered scene',async()=>{const {hub,shots}=mock();await hub.bind(A);await hub.bind(B);hub.confirm(A);hub.confirm(B);await hub.frame(B);await hub.frame(A);assert.deepEqual(shots,[sceneName(B),sceneName(A)]);});
test('reject non-Discord windows, un-cropped scenes and additional inputs',async()=>{for(const [key,value] of [['window','Notepad:Window:notepad.exe'],['crop',0],['extra',true]]){const {hub,set}=mock();set(key,value);await assert.rejects(hub.bind(A));assert.equal(hub.confirm(A),false);}});
test('revoke and invalidation prevent capture',async()=>{const {hub,shots}=mock();await hub.bind(A);await hub.bind(B);hub.confirm(A);hub.confirm(B);hub.revoke(A);assert.equal(await hub.frame(A),null);hub.invalidate();assert.equal(await hub.frame(B),null);assert.deepEqual(shots,[]);});
test('consent withdrawal prevents capture',async()=>{const {hub,set,shots}=mock();await hub.bind(A);hub.confirm(A);set('consent',false);assert.equal(await hub.frame(A),null);assert.deepEqual(shots,[]);});
test('source or crop changed before or during screenshot, result discarded and binding revoked',async()=>{for(const [key,value] of [['crop',30],['changeDuring',true]]){const {hub,set}=mock();await hub.bind(A);hub.confirm(A);set(key,value);assert.equal(await hub.frame(A),null);assert.equal(hub.ready(A),false);}});
test('invalid images rejected and jpg normalized',()=>{assert.equal(jpegData('data:image/png;base64,AA=='),null);assert.equal(jpegData('data:image/jpeg;base64,AAAA'),null);assert.match(jpegData(img),/^data:image\/jpeg;base64,/);});
test('a revoked or superseded bind cannot be restored by a late OBS response',async()=>{
  const {hub,rpc}=mock();
  let release;
  hub.rpc={use:async fn=>{await new Promise(resolve=>{release=resolve;});return rpc.use(fn);}};
  const pending=hub.bind(A);
  hub.revoke(A);
  release();
  await assert.rejects(pending);
  assert.equal(hub.confirm(A),false);
});
test('blank, malformed and expired frames are never returned',async()=>{
  const {hub,rpc}=mock();
  let now=0;
  hub.now=()=>now;
  hub.ttl=10;
  let imageData=frame(false);
  hub.rpc={use:fn=>rpc.use(req=>fn((type,data)=>type==='GetSourceScreenshot'?{imageData}:req(type,data)))};
  await hub.bind(A);
  hub.confirm(A);
  assert.equal(await hub.frame(A),null);
  imageData='data:image/jpeg;base64,'+Buffer.concat([Buffer.from([255,216]),Buffer.alloc(128,1),Buffer.from([255,217])]).toString('base64');
  assert.equal(await hub.frame(A),null);
  imageData=img;
  now=11;
  assert.equal(await hub.frame(A),null);
  assert.equal(hub.confirm(A),false);
});
test('OBS client authenticates and reads a frame through the local WebSocket protocol',async t=>{
  const server=new WebSocketServer({host:'127.0.0.1',port:0});
  t.after(()=>new Promise(resolve=>{
    for(const socket of server.clients)socket.terminate();
    server.close(()=>resolve());
  }));
  await once(server,'listening');
  const scenes=[];
  let authenticated=0;
  server.on('connection', ws=>{
    ws.send(JSON.stringify({op:0,d:{rpcVersion:1,authentication:{salt:'salt',challenge:'challenge'}}}));
    ws.on('message', raw=>{
      const {op,d}=JSON.parse(raw);
      if(op===1){
        if(d.authentication!==obsAuthentication('fixture','salt','challenge'))return ws.close(4009);
        authenticated++;
        ws.send(JSON.stringify({op:2,d:{negotiatedRpcVersion:1}}));
        return;
      }
      const {requestType,requestId,requestData}=d;
      let responseData;
      switch(requestType){
        case 'GetSceneItemList':
          responseData={sceneItems:[{sceneItemEnabled:true,inputKind:'window_capture',sceneItemId:1,sourceName:'Discord window'}]};
          break;
        case 'GetInputSettings':
          responseData={inputKind:'window_capture',inputSettings:{window:'Discord:Test:Discord.exe'}};
          break;
        case 'GetSceneItemTransform':
          responseData={sceneItemTransform:{cropLeft:24,cropRight:32,cropTop:0,cropBottom:0}};
          break;
        case 'GetSourceScreenshot':
          scenes.push(requestData.sourceName);
          responseData={imageData:img};
          break;
        default:
          return ws.close();
      }
      ws.send(JSON.stringify({op:7,d:{requestType,requestId,requestStatus:{result:true,code:100},responseData}}));
    });
  });
  const rpc=new ObsRpc({url:'ws://127.0.0.1:'+server.address().port,password:'fixture'});
  const hub=new CaptureHub({rpc,allowed:()=>true,streaming:()=>true});
  await hub.bind(A);
  await hub.bind(B);
  hub.confirm(A);
  hub.confirm(B);
  assert.ok(await hub.frame(B));
  assert.ok(await hub.frame(A));
  assert.equal(authenticated,4);
  assert.deepEqual(scenes,[sceneName(B),sceneName(A)]);
});
