import test from 'node:test';
import assert from 'node:assert/strict';
import {listeningState,indicatorNick,managedNick,nicknameWriter} from '../src/indicator.mjs';

const name='Lutia | PoE2 VC Companion 0.4.0';
const idle={joined:true,consent:true,wake:true,ready:true};
const green={...idle,active:true,listening:true};
const nick=state=>indicatorNick(name,listeningState(state));

test('only an open, consented mic is green and the original name stays intact',()=>{
  assert.equal(nick(idle),'🟡'+name);
  assert.equal(nick(green),'🟢'+name);
  assert.equal(Array.from(nick(green)).length,32);
  assert.equal(nick({...green,consent:false}),'⚪'+name);
  assert.equal(nick({...green,blocked:true}),'🔴'+name);
  assert.equal(nick({...green,listening:false}),'🔵'+name);
  assert.equal(nick({...idle,ready:false}),'⚪'+name);
  assert.equal(nick({...idle,wake:false,key:'F8'}),'⚪'+name);
  assert.equal(nick({...green,joined:false}),null);
  assert.equal(managedNick(name,nick(green)),true);
  assert.equal(managedNick(name,'🟢別のニックネーム'),false);
});

test('in-flight changes converge on the latest state and leave clears the nickname',async()=>{
  const writes=[];
  let release;
  const update=nicknameWriter(null,async value=>{
    writes.push(value);
    if(writes.length===1) await new Promise(resolve=>{release=resolve;});
  },assert.fail);
  update(nick(idle));
  update(nick({...idle,active:true}));
  const done=update(nick(green));
  release();
  await done;
  await update(nick(green));
  await update(null);
  assert.deepEqual(writes,[nick(idle),nick(green),null]);
});

test('nickname failures do not spam Discord and do not prevent restoration',async()=>{
  let failures=0;
  const writes=[];
  const update=nicknameWriter(nick(idle),async value=>{
    writes.push(value);
    if(value) throw Error('no permission');
  },()=>failures++);
  await update(nick(green));
  await update(nick(green));
  await update(null);
  assert.equal(failures,1);
  assert.deepEqual(writes,[nick(green),null]);
});
