import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter, once } from 'node:events';
import { RemoteSession } from '../src/session/remote.js';
const {createLanServer} = createRequire(import.meta.url)('../server/lan.cjs');
const memory = new Map();
globalThis.sessionStorage = {getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,value),removeItem:key=>memory.delete(key)};
function client(url) {
  const events = new EventEmitter();
  const session = new RemoteSession(url,{onRoom:r=>events.emit('room',r),onView:v=>events.emit('view',v),onError:e=>events.emit('failure',e)});
  return {session, next(name,predicate=()=>true) {
    return new Promise((resolve,reject)=> {
      const timer=setTimeout(()=>{events.removeListener(name,receive);reject(new Error(`Timeout: ${name}`));},2000);
      function receive(value){if(predicate(value)){clearTimeout(timer);events.removeListener(name,receive);resolve(value);}}
      events.on(name,receive);
    });
  }};
}
test('remote adapter confirms submissions, resumes after manual reconnect, rejects expired seats and disposes',async t=>{
  let time=1000;
  const service=await createLanServer({now:()=>time,graceMs:100,sweepMs:100_000});
  const address=await service.listen(0,'127.0.0.1'),url=`ws://127.0.0.1:${address.port}`;
  const a=client(url),b=client(url);t.after(async()=>{a.session.dispose();b.session.dispose();await service.close();});
  const created=a.next('room');await a.session.create({defense:10});const room=await created;
  assert.equal(room.rulesVersion,'poise');
  const joined=b.next('room');await b.session.join(room.roomId,{defense:9});await joined;
  const va=a.next('view'),vb=b.next('view');a.session.ready();b.session.ready();await Promise.all([va,vb]);
  assert.equal(a.session.view.rulesVersion,'poise');assert.equal(b.session.view.rulesVersion,'poise');
  const confirmed=a.next('view',v=>v.players[0].submitted);
  a.session.dispatch({type:'layout',cardIds:a.session.view.players[0].hand.slice(0,2).map(c=>c.id)});
  assert.ok(a.session.pending);assert.equal(a.session.playable,false);await confirmed;assert.equal(a.session.pending,null);
  const paused=b.next('view',v=>v.roomStatus==='paused');const closed=once(a.session.socket,'close');a.session.socket.close();await closed;await paused;
  await a.session.connect();assert.equal(a.session.attached,false);
  const resumed=a.next('view',v=>v.roomStatus==='playing');await a.session.resumeSaved();await resumed;
  assert.equal(a.session.attached,true);assert.equal(a.session.reconnectTimer,null);
  const pausedAgain=b.next('view',v=>v.roomStatus==='paused');const closedAgain=once(a.session.socket,'close');a.session.socket.close();await closedAgain;await pausedAgain;
  clearTimeout(a.session.reconnectTimer);a.session.reconnectTimer=null;
  time+=101;service.sweep();
  const rejected=a.next('failure');await a.session.connect();await a.session.resumeSaved();assert.match(await rejected,/过期/);
  assert.equal(a.session.room,null);assert.equal(a.session.playable,false);
  a.session.dispose();await assert.rejects(a.session.connect(),/退出/);
});
