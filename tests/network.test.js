import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createRequire } from 'node:module';
import { phaseKey, assertGame } from '../src/core/game.js';
const { createLanServer } = createRequire(import.meta.url)('../server/lan.cjs');

async function connect(url) {
  const socket = new WebSocket(url), messages = [], waiters = [];
  socket.on('message', raw => {
    const message = JSON.parse(raw);
    const index = waiters.findIndex(w => w.predicate(message));
    if (index < 0) messages.push(message); else waiters.splice(index, 1)[0].resolve(message);
  });
  await once(socket, 'open');
  return { socket, send: m => socket.send(JSON.stringify(m)),
    next(predicate) {
      const index = messages.findIndex(predicate);
      if (index >= 0) return Promise.resolve(messages.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Expected network message timed out')), 2000);
        waiters.push({ predicate, resolve: m => { clearTimeout(timer); resolve(m); } });
      });
    }
  };
}
async function setup(t, options = {}) {
  const service = await createLanServer(options), address = await service.listen(0, '127.0.0.1');
  t.after(() => service.close());
  const url = `ws://127.0.0.1:${address.port}`, a = await connect(url), b = await connect(url);
  a.send({ type: 'createRoom', config: { defense: 4 } });
  const roomA = await a.next(m => m.type === 'room');
  b.send({ type: 'joinRoom', roomId: roomA.roomId, config: { defense: 14 } });
  const roomB = await b.next(m => m.type === 'room');
  return { service, url, a, b, roomA, roomB };
}
async function start(a, b) {
  a.send({ type: 'ready' }); b.send({ type: 'ready' });
  return Promise.all([a.next(m => m.type === 'state'), b.next(m => m.type === 'state')]).then(ms => ms.map(m => m.state));
}
function action(client, view, command, id = crypto.randomUUID()) {
  client.send({ type: 'action', phaseKey: phaseKey(view), action: command, actionId: id }); return id;
}

test('real WebSocket lobby, private views, simultaneous reveal and idempotent commands', async t => {
  const { service, a, b, roomA } = await setup(t);
  a.send({ type: 'joinRoom', roomId: roomA.roomId });
  assert.match((await a.next(m => m.type === 'error')).message, /已经在房间/);
  const [va, vb] = await start(a, b);
  assert.equal(va.players[0].config.defense, 4); assert.equal(va.players[1].config.defense, 14);
  assert.deepEqual(va.players[1].hand, []); assert.equal('deck' in va.players[1], false);
  const first = action(a, va, { type: 'layout', cardIds: va.players[0].hand.slice(0, 2).map(c => c.id) });
  const committed = (await a.next(m => m.type === 'state' && m.ack?.actionId === first)).state;
  const duplicate = action(a, va, { type: 'layout', cardIds: [] }, first);
  assert.equal((await a.next(m => m.type === 'state' && m.ack?.actionId === duplicate)).state.revision, committed.revision);
  action(b, vb, { type: 'layout', cardIds: vb.players[1].hand.slice(0, 2).map(c => c.id) });
  const reveal = (await a.next(m => m.type === 'state' && m.state.phase === 'reveal')).state;
  assert.deepEqual(reveal.players[1].staged, [{type:'back',revealed:false},{type:'back',revealed:false}]);
  const rid = action(a, reveal, { type: 'reveal', slot: 0 });
  const secret = (await b.next(m => m.type === 'state' && m.ack?.actionId === rid)).state;
  assert.deepEqual(secret.players[0].staged, [{type:'back',revealed:false},{type:'back',revealed:false}]);
  action(b, secret, { type: 'reveal', slot: 1 });
  const chosen = (await a.next(m => m.type === 'state' && m.state.phase === 'choose')).state;
  assert.notEqual(chosen.players[1].staged[1].type, 'back'); assert.equal(chosen.players[1].staged[0].type, 'back');
  action(a, va, { type: 'reveal', slot: 0 });
  assert.match((await a.next(m => m.type === 'error')).message, /阶段已经变化/);
  assertGame(service.rooms.get(roomA.roomId).game);
});

test('disconnect pauses game; only seat token resumes; expiry produces structured forfeit', async t => {
  let time = 1000;
  const { service, url, a, b, roomA, roomB } = await setup(t, { now: () => time, graceMs: 100, sweepMs: 100_000 });
  await start(a, b); b.socket.close(); await once(b.socket, 'close');
  await a.next(m => m.type === 'room' && m.status === 'paused');
  const retry = await connect(url);
  retry.send({ type: 'resume', roomId: roomA.roomId, token: 'bad' });
  assert.match((await retry.next(m => m.type === 'error')).message, /过期/);
  retry.send({ type: 'resume', roomId: roomA.roomId, token: roomB.token });
  const resumed = (await retry.next(m => m.type === 'state')).state;
  assert.equal(resumed.playerIndex, 1); assert.equal(resumed.roomStatus, 'playing');
  retry.socket.close(); await once(retry.socket, 'close');
  await a.next(m => m.type === 'room' && m.status === 'paused');
  time += 101; service.sweep();
  const ended = (await a.next(m => m.type === 'state' && m.state.phase === 'gameover')).state;
  assert.equal(ended.outcome.reason, 'forfeit'); assert.equal(ended.outcome.winnerIndex, 0);
  assert.deepEqual(ended.players[1].hand, []);
  assertGame(service.rooms.get(roomA.roomId).game);
});

test('ready players start automatically when a disconnected lobby seat returns', async t => {
  const { url, a, b, roomB } = await setup(t);
  b.send({ type: 'ready' });
  await a.next(m => m.type === 'room' && m.seats[1]?.ready);
  b.socket.close();
  await a.next(m => m.type === 'room' && m.seats[1]?.connected === false);
  a.send({ type: 'ready' });
  await a.next(m => m.type === 'room' && m.seats.every(s => s?.ready));
  const retry = await connect(url);
  retry.send({ type: 'resume', roomId: roomB.roomId, token: roomB.token });
  const { state } = await retry.next(m => m.type === 'state');
  assert.equal(state.roomStatus, 'playing');
  assert.equal(state.playerIndex, 1);
  assert.equal(state.gameId, (await a.next(m => m.type === 'state')).state.gameId);
});

test('explicit lobby leave resets consent and forfeit never exposes a returned dark card', async t => {
  const { a, b, roomA } = await setup(t);
  a.send({ type: 'ready' });
  await a.next(m => m.type === 'room' && m.seats[0].ready);
  b.send({ type: 'leave' });
  await b.next(m => m.type === 'left');
  const waiting = await a.next(m => m.type === 'room' && !m.seats[1] && !m.seats[0].ready);
  assert.equal(waiting.status, 'waiting');
  b.send({ type: 'joinRoom', roomId: roomA.roomId });
  await b.next(m => m.type === 'room' && m.status === 'lobby');
  const [, view] = await start(a, b);
  const ids = view.players[1].hand.slice(0, 2).map(c => c.id);
  action(b, view, { type: 'layout', cardIds: ids });
  await a.next(m => m.type === 'state' && m.state.players[1].submitted);
  b.send({ type: 'leave' });
  const { state } = await a.next(m => m.type === 'state' && m.state.phase === 'gameover');
  assert.deepEqual(state.players[1].hand, []);
  assert.ok(ids.every(id => !JSON.stringify(state).includes(id)));
});

test('full network match conserves cards; two rematch votes start a fresh match', async t => {
  const { service, a, b, roomA } = await setup(t);
  let views = await start(a, b);
  for (let step = 0; views[0].phase !== 'gameover' && step < 38; step++) {
    const ids = views.map((v, actor) => action([a,b][actor], v,
      v.phase === 'layout' ? { type:'layout', cardIds:v.players[actor].hand.slice(0,2).map(c=>c.id) } :
      v.phase === 'discard' ? { type:'discard', cardIds:v.players[actor].hand.slice(0,2).map(c=>c.id) } :
      {type:v.phase === 'choose' ? 'play' : 'reveal', slot:0}));
    views = await Promise.all([a,b].map(c => c.next(m => m.type === 'state' && m.ack?.actionId === ids[1]).then(m=>m.state)));
    assertGame(service.rooms.get(roomA.roomId).game);
  }
  assert.equal(views[0].phase, 'gameover');
  a.send({type:'rematch'}); await a.next(m=>m.type==='room' && m.seats[0].rematch);
  assert.equal(service.rooms.get(roomA.roomId).game.gameId, views[0].gameId);
  b.send({type:'rematch'});
  const fresh = (await a.next(m=>m.type==='state' && m.state.gameId!==views[0].gameId)).state;
  assert.equal(fresh.phase,'layout'); assert.equal(fresh.round,1);
});

test('idle rooms expire and HTTP paths do not expose source files', async t => {
  let time = 1000;
  const { service, url, a, roomA } = await setup(t, {now:()=>time,idleMs:100,sweepMs:100_000});
  const base = url.replace('ws:', 'http:');
  assert.equal((await fetch(base)).status,200);
  assert.equal((await fetch(`${base}/%2e%2e%2fpackage.json`)).status,404);
  assert.equal((await fetch(`${base}/app.js`)).status,404);
  a.send({type:'ready',config:{defense:2.5}});
  assert.match((await a.next(m=>m.type==='error')).message,/整数/);
  time +=101; service.sweep(); await a.next(m=>m.type==='expired');
  assert.equal(service.rooms.has(roomA.roomId),false);
});
