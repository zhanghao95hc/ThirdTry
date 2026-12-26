import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, createRng, applyAction, assertGame, playerView, evaluateCombat, getOutcome, outcomeMessage, deckCounts } from '../src/core/game.js';
import { LocalSession } from '../src/session/local.js';
import { composeView, emptyDraft } from '../src/session/draft.js';
import { encodeSave, decodeSave } from '../src/storage/save.js';
import { chooseAction } from '../src/ai/policy.js';

function fixture(configs = [{defense:10},{defense:9}], seed=42) {
  let id=0;return createGame(configs,{rng:createRng(seed),makeId:()=>`card-${++id}`,gameId:`game-${seed}`});
}
function oracle(a,b,x,y) {
  const hp=[10,10],q=[x,y],cards=[a,b],attack=t=>['attack','absoluteAttack'].includes(t);
  cards.forEach((type,i)=>{if(!attack(type))return;const j=1-i,target=cards[j];
    const blocked=target==='absolute' ? type==='attack'||q[i]<3 : target==='defense'&&type==='attack'&&q[i]<3;
    if(target==='reflect')hp[i]-=Math.min(1+q[i],2);else if(!blocked)hp[j]-=1+q[i];
  });
  return cards.map((type,i)=>({hp:hp[i],charge:attack(type)?0:type==='charge'&&(!attack(cards[1-i])||(x===0&&y===0&&cards[1-i]==='attack'))?q[i]+1:q[i]}));
}
test('900 combat combinations match independent rules including simultaneous attacks',()=>{
  const types=['attack','absoluteAttack','defense','absolute','charge','reflect'];
  for(const a of types)for(const b of types)for(let x=0;x<5;x++)for(let y=0;y<5;y++){
    assert.deepEqual(evaluateCombat([{hp:10,charge:x},{hp:10,charge:y}],[{type:a},{type:b}]).players,oracle(a,b,x,y),`${a}/${b}/${x}/${y}`);
  }
});
test('all 18 valid configurations produce exactly 30 cards, invalid values rejected',()=>{
  for(let n=0;n<=17;n++){const g=fixture([{defense:n},{defense:17-n}]);assertGame(g);assert.equal(g.players[0].hand.length,10);}
  for(const value of [1.5,-1,18,'10',null,NaN,Infinity])assert.throws(()=>fixture([{defense:value},{defense:9}]));
});
test('hidden state has no identifying card data and reveal is simultaneous',()=>{
  let g=fixture();g=applyAction(g,0,{type:'layout',cardIds:g.players[0].hand.slice(0,2).map(c=>c.id)});
  assert.deepEqual(playerView(g,1).players[0].staged,[{type:'back',revealed:false},{type:'back',revealed:false}]);
  assert.deepEqual(playerView(g,1).players[0].hand,[]);assert.equal(playerView(g,1).players[0].deck,undefined);
  g=applyAction(g,1,{type:'layout',cardIds:g.players[1].hand.slice(0,2).map(c=>c.id)});
  g=applyAction(g,0,{type:'reveal',slot:0});assert.equal(playerView(g,1).players[0].staged[0].type,'back');
  assert.equal(playerView(g,1).players[0].revealChoice,null);
  g=applyAction(g,1,{type:'reveal',slot:1});assert.equal(g.phase,'choose');assert.equal(playerView(g,1).players[0].staged[0].revealed,true);
  assert.equal(playerView(g,1).players[0].staged[1].type,'back');
});
test('invalid, duplicate and foreign actions leave the original game unchanged',()=>{
  const g=fixture(),before=JSON.stringify(g),ids=g.players[0].hand.slice(0,2).map(c=>c.id);
  for(const action of [{type:'play',slot:0},{type:'layout',cardIds:[ids[0],ids[0]]},{type:'layout',cardIds:[...ids,'extra']},{type:'layout',cardIds:g.players[1].hand.slice(0,2).map(c=>c.id)}])assert.throws(()=>applyAction(g,0,action));
  assert.equal(JSON.stringify(g),before);
  const next=applyAction(g,0,{type:'layout',cardIds:ids});assert.throws(()=>applyAction(next,0,{type:'layout',cardIds:ids}));
  assert.equal(JSON.stringify(g),before);
});
test('same-phase opponent updates preserve local layout and discard drafts',()=>{
  let g=fixture();let view=playerView(g,0),draft=emptyDraft(view);draft.stagedIds[0]=view.players[0].hand[0].id;
  g=applyAction(g,1,{type:'layout',cardIds:g.players[1].hand.slice(0,2).map(c=>c.id)});
  const composed=composeView(playerView(g,0),draft,0);assert.equal(composed.display.players[0].staged[0].id,draft.stagedIds[0]);
  assert.equal(composed.display.players[0].hand.length,9);assert.equal(g.players[0].hand.length,10);
  const discardView={...view,phase:'discard'};const d=emptyDraft(discardView);d.discardIds=[view.players[0].hand[0].id];
  assert.deepEqual(composeView({...discardView,revision:20},d,0).draft.discardIds,d.discardIds);
  assert.deepEqual(composeView({...view,duel:2},draft,0).draft.stagedIds,[null,null]);
});
test('full games preserve unique cards, hand counts and terminal rules',()=>{
  for(let seed=0;seed<120;seed++){
    let g=fixture([{defense:seed%18},{defense:(seed*7)%18}],seed),steps=0;const rng=createRng(seed+123);
    while(g.phase!=='gameover'){
      for(let actor=0;actor<2;actor++){
        const p=g.players[actor];
        const action=['layout','discard'].includes(g.phase)?{type:g.phase,cardIds:p.hand.slice(0,2).map(c=>c.id)}:{type:g.phase==='choose'?'play':'reveal',slot:Math.floor(rng()*2)};
        g=applyAction(g,actor,action);assertGame(g);steps++;assert.ok(steps<=76);
      }
    }
    assert.ok(g.history.length<=12);assert.equal(g.players.flatMap(p=>[...p.hand,...p.deck,...p.discard,...p.staged.filter(Boolean)]).length,60);
    assert.throws(()=>applyAction(g,0,{type:'play',slot:0}));
  }
});
test('outcome is structured and double-KO retains existing negative-HP comparison',()=>{
  const g=fixture();g.players[0].hp=0;g.players[1].hp=2;assert.equal(getOutcome(g).winnerIndex,1);
  assert.match(outcomeMessage(getOutcome(g),['玩家','AI']),/AI获胜/);
  g.players[0].hp=-1;g.players[1].hp=-3;assert.equal(getOutcome(g).winnerIndex,0);
  g.players[1].hp=-1;assert.equal(getOutcome(g).winnerIndex,null);
});
test('manual save roundtrips all actionable phases with exact replay',()=>{
  const session=new LocalSession([{defense:10},{defense:9}],{seed:42});let restored;
  while(session.game.phase!=='gameover'){
    restored=decodeSave(encodeSave(session));assert.deepEqual(restored.game,session.game);
    const p=session.view.players[0],phase=session.view.phase;
    session.dispatch(['layout','discard'].includes(phase)?{type:phase,cardIds:p.hand.slice(0,2).map(c=>c.id)}:{type:phase==='choose'?'play':'reveal',slot:0});
  }
  assert.deepEqual(decodeSave(encodeSave(session)).game,session.game);
  const loaded=new LocalSession(null,{saved:restored});assert.equal(loaded.view.phase,restored.game.phase);
  session.dispose();assert.throws(()=>session.dispatch({type:'play',slot:0}));
});
test('bad saves, duplicate cards, unknown phases and tampered replays are rejected without mutation',()=>{
  const session=new LocalSession([{defense:10},{defense:9}],{seed:17}),valid=encodeSave(session);
  for(const edit of [s=>s.game.phase='oops',s=>s.game.players[0].hand[0].id=s.game.players[0].hand[1].id,s=>s.game.players[0].hp=9,s=>s.version=999,s=>s.game.players[0].config.defense=1.5]){
    const s=JSON.parse(valid);edit(s);assert.throws(()=>decodeSave(JSON.stringify(s)));assert.equal(encodeSave(session).replace(/"savedAt":"[^"]+"/,''),valid.replace(/"savedAt":"[^"]+"/,''));
  }
  assert.throws(()=>decodeSave('{broken'));
});
test('legacy local layout drafts migrate safely and corrupt legacy saves are rejected',()=>{
  const g=fixture();const staged=g.players[0].hand.splice(0,2);g.players[0].staged=staged;
  const legacy={state:g,nextCardId:60};const decoded=decodeSave(JSON.stringify(legacy));
  assert.equal(decoded.migrated,true);assert.equal(decoded.game.players[0].hand.length,10);assertGame(decoded.game);
  legacy.state.players=[];assert.throws(()=>decodeSave(JSON.stringify(legacy)));
});
test('AI decisions depend only on allowed information, and all difficulties complete games',()=>{
  for(const difficulty of ['easy','normal','hard'])for(let seed=0;seed<12;seed++){
    const s=new LocalSession([{defense:10},{defense:9}],{seed,difficulty});let count=0;
    while(s.view.phase!=='gameover'){
      const view=s.view,p=view.players[0],action=['layout','discard'].includes(view.phase)?{type:view.phase,cardIds:p.hand.slice(0,2).map(c=>c.id)}:{type:view.phase==='choose'?'play':'reveal',slot:seed%2};
      s.dispatch(action);assert.ok(++count<=38);
    }
  }
  const g=fixture(),view=playerView(g,1);const first=chooseAction(view,1,'hard',createRng(5));
  [g.players[0].hand[0],g.players[0].deck[0]]=[g.players[0].deck[0],g.players[0].hand[0]];
  assert.deepEqual(chooseAction(playerView(g,1),1,'hard',createRng(5)),first);
  assert.equal(Object.values(deckCounts({defense:10})).reduce((a,b)=>a+b),30);
});
