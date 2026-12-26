import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import {newId} from '../src/core/game.js';
import {LocalSession} from '../src/session/local.js';
import {encodeSave,decodeSave} from '../src/storage/save.js';

test('LAN HTTP can generate unique IDs without secure-context randomUUID',()=>{
  const environment={crypto:{getRandomValues:array=>crypto.getRandomValues(array)}};
  const ids=runInNewContext(`(${newId.toString()}); Array.from({length:100},()=>(${newId.toString()})())`,environment);
  assert.equal(new Set(ids).size,100);assert.ok(ids.every(id=>/^[a-f0-9]{32}$/.test(id)));
});
test('malformed replay display data and primitive saves cannot replace a session',()=>{
  const session=new LocalSession([{defense:10},{defense:9}],{seed:5});
  for(const raw of ['null','[]','42','"text"'])assert.throws(()=>decodeSave(raw));
  const valid=JSON.parse(encodeSave(session));
  for(const edit of [g=>g.history=[null],g=>g.lastDuelResult={title:'broken'},g=>g.players[0].hand[0].public='yes',g=>g.winnerMessage=null]){
    const broken=structuredClone(valid);edit(broken.game);broken.initialGame=structuredClone(broken.game);
    assert.throws(()=>decodeSave(JSON.stringify(broken)));assert.equal(session.view.phase,'layout');
  }
});
