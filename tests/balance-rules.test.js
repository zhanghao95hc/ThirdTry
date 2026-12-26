import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, createRng, applyAction, evaluateCombat, playerView, DEFAULT_RULESET } from '../src/core/game.js';
import { chooseAction, scoreCombat, AI_STYLES } from '../src/ai/policy.js';
import { LocalSession } from '../src/session/local.js';
import { encodeSave, decodeSave } from '../src/storage/save.js';
import { replayFromView, encodeReplay, decodeReplay } from '../src/storage/replays.js';
import { combatMetrics } from '../src/core/metrics.js';
import { TACTICAL_SCENARIOS, startPractice, playPractice } from '../src/core/practice.js';
import { combatScene } from '../src/ui/combat-scene.js';
import { battleCues } from '../src/ui/presentation.js';

function game(rule = DEFAULT_RULESET) {
  let id = 0;
  return createGame([{defense:10},{defense:10}], { rulesVersion:rule, rng:createRng(12),makeId:()=>`b${++id}`,gameId:'balance-test' });
}
function firstAction(g, actor) {
  return ['layout','discard'].includes(g.phase) ? {type:g.phase,cardIds:g.players[actor].hand.slice(0,2).map(c=>c.id)} : {type:g.phase==='choose'?'play':'reveal',slot:0};
}

test('rule experiments are isolated: only chip variant changes two-charge shield damage', () => {
  const players = [{hp:10,charge:2},{hp:10,charge:0}], cards = [{type:'attack'},{type:'defense'}];
  assert.equal(evaluateCombat(players,cards,'classic').players[1].hp,10);
  assert.equal(evaluateCombat(players,cards,'persistent').players[1].hp,10);
  const chip = evaluateCombat(players,cards,'chip');
  assert.equal(chip.players[1].hp,9); assert.equal(chip.players[0].charge,0);
  assert.equal(combatScene({cards,events:chip.events}).variant,'chip');
  assert.equal(battleCues({cards,events:chip.events})[0].kind,'chip');
  for (const target of ['absolute','reflect']) {
    assert.equal(evaluateCombat(players,[cards[0],{type:target}],'chip').players[1].hp,10);
  }
  assert.throws(()=>game('unknown'));
});

test('new games retain charge across rounds while unversioned saves keep decay', () => {
  for (const rule of ['persistent','classic',undefined]) {
    let g=game(rule || 'classic'); if(rule===undefined)delete g.rulesVersion;
    while(g.phase!=='discard') { const actor=g.players[0].submitted?1:0; g=applyAction(g,actor,firstAction(g,actor)); }
    g.players.forEach(p=>p.charge=2);
    g=applyAction(g,0,firstAction(g,0));g=applyAction(g,1,firstAction(g,1));
    assert.equal(g.players[0].charge,rule==='persistent'?2:1);
    assert.equal(g.rulesVersion,rule);
  }
});

test('terminal AI utility agrees with wins, draws and unequal double KOs for both seats', () => {
  for(const actor of [0,1]) {
    const view=playerView(game(),actor);view.round=2;view.duel=2;
    view.players[actor].hp=1;view.players[actor].charge=3;
    view.players[1-actor].hp=2;view.players[1-actor].charge=1;
    assert.equal(scoreCombat(view,actor,{type:'attack'},{type:'attack'}),100);
    view.players[actor].charge=1;view.players[1-actor].charge=3;
    assert.equal(scoreCombat(view,actor,{type:'attack'},{type:'attack'}),-100);
    view.players[actor].hp=2;view.players[1-actor].hp=2;view.players[actor].charge=1;view.players[1-actor].charge=1;
    assert.equal(scoreCombat(view,actor,{type:'attack'},{type:'attack'}),0);
  }
  const view=playerView(game(),0);view.round=3;view.duel=4;view.players[0].hp=9;
  assert.equal(scoreCombat(view,0,{type:'charge'},{type:'defense'}),-100);
});

test('AI accounts for enemy charge, and reveal strategy responds to card threats', () => {
  const view=playerView(game(),0);view.players[1].charge=2;
  assert.ok(scoreCombat(view,0,{type:'defense'},{type:'charge'})<0);
  const low=scoreCombat(view,0,{type:'charge'},{type:'defense'});
  view.players[0].charge=2;
  assert.ok(scoreCombat(view,0,{type:'charge'},{type:'defense'})>low);
  view.phase='reveal';view.players[0].staged=[{type:'attack'},{type:'charge'}];
  let changed=0;
  for(let seed=1;seed<=100;seed++) {
    // Adjacent LCG seeds have nearby first samples; cover the full unit interval.
    view.players[0].charge=0;const first=chooseAction(view,0,'hard',()=>seed/101);
    view.players[0].charge=3;const second=chooseAction(view,0,'hard',()=>seed/101);
    changed+=first.slot!==second.slot;
  }
  assert.ok(changed>0,'reveal cannot be the same coin flip for every threat');
});

test('all AI styles finish games, preserve privacy, and resume the same saved RNG/style', () => {
  for(const style of Object.keys(AI_STYLES)) {
    const s=new LocalSession([{defense:5},{defense:14}],{seed:44,difficulty:'hard',style});
    let restored;
    while(s.game.phase!=='gameover') {
      const raw=encodeSave(s);assert.equal(JSON.parse(raw).version,3);restored=new LocalSession(null,{saved:decodeSave(raw)});
      const action=firstAction(s.game,0);s.dispatch(action);restored.dispatch(action);
      assert.deepEqual(restored.game,s.game);assert.equal(restored.style,style);
    }
    const g=game(), first=chooseAction(playerView(g,1),1,'hard',createRng(4),{style});
    [g.players[0].hand[0],g.players[0].deck[0]]=[g.players[0].deck[0],g.players[0].hand[0]];
    assert.deepEqual(chooseAction(playerView(g,1),1,'hard',createRng(4),{style}),first);
  }
});

test('unversioned operation logs replay exactly and new metadata is optional for old public records', () => {
  let g=game('classic');delete g.rulesVersion;
  const initialGame=structuredClone(g),commands=[];
  while(g.history.length<5) { const actor=g.players[0].submitted?1:0,action=firstAction(g,actor);commands.push({actor,action});g=applyAction(g,actor,action); }
  const old={version:2,game:g,initialGame,commands,aiSeed:42,difficulty:'normal'};
  assert.deepEqual(decodeSave(JSON.stringify(old)).game,g);
  const current=replayFromView(playerView(g,0),{difficulty:'normal'});
  assert.equal(current.rulesVersion,'classic'); assert.deepEqual(current.configs,[{defense:10},{defense:10}]);
  const legacy=JSON.parse(encodeReplay(current));delete legacy.replay.rulesVersion;delete legacy.replay.configs;delete legacy.replay.aiStyle;
  assert.equal(decodeReplay(JSON.stringify(legacy)).rulesVersion,null);
  const raw=JSON.parse(encodeReplay(current));raw.replay.configs[0].hand=['private'];
  assert.ok(!encodeReplay(decodeReplay(JSON.stringify(raw))).includes('private'));
  raw.replay.configs[0].defense=18;assert.throws(()=>decodeReplay(JSON.stringify(raw)));
});

test('public metrics separate safe charge accumulation from unchanged state', () => {
  const history=[{round:1,duel:1,cards:[{type:'charge'},{type:'defense'}],events:[{type:'charge',actor:0,amount:1}],hp:[10,10],charge:[1,0]},
    {round:1,duel:2,cards:[{type:'defense'},{type:'defense'}],events:[],hp:[10,10],charge:[1,0]}];
  const m=combatMetrics(history,'persistent');assert.equal(m.noDamage,2);assert.equal(m.unchanged,1);assert.equal(m.comparable,2);
});

test('each tactical challenge is winnable; wrong choices fail and invalid actions cannot mutate it', () => {
  const solutions={poise:['charge','attack'],opening:['defense','attack'],interrupt:['attack'],reflect:['charge'],comeback:['charge','attack','reflect']};
  for(const scenario of TACTICAL_SCENARIOS) {
    let s=startPractice(scenario.id);
    const initial=JSON.stringify(s);assert.throws(()=>playPractice(s,'absoluteAttack'));assert.equal(JSON.stringify(s),initial);
    for(const type of solutions[scenario.id])s=playPractice(s,type);
    assert.equal(s.done,true);assert.equal(s.success,true);assert.throws(()=>playPractice(s,'attack'));
  }
  assert.equal(playPractice(startPractice('reflect'),'attack').success,false);
});
