import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCombat, CARD_TYPES } from '../src/core/game.js';
import { battleCues } from '../src/ui/presentation.js';
import { combatScene } from '../src/ui/combat-scene.js';

test('visual feedback attributes damage, reflection, block and charge to the correct seat', () => {
  for (const first of Object.keys(CARD_TYPES)) for (const second of Object.keys(CARD_TYPES)) {
    for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) {
      const players = [{hp:10,charge:a},{hp:10,charge:b}], cards = [{type:first},{type:second}];
      const result = evaluateCombat(players, cards), cues = battleCues({cards,events:result.events});
      for (let seat = 0; seat < 2; seat++) {
        const loss = cues.filter(c=>c.player===seat && ['damage','reflect','pierce'].includes(c.kind))
          .reduce((sum,c)=>sum + Number(c.text.match(/−(\d+)/)[1]),0);
        assert.equal(loss, 10-result.players[seat].hp, `${first}/${second}, seat ${seat}`);
        assert.equal(cues.some(c=>c.player===seat && c.kind==='charge'), result.events.some(e=>e.actor===seat && e.type==='charge'));
      }
      assert.equal(cues.some(c=>c.kind==='pierce'), result.events.some(e=>e.type==='damage' && ['defense','absolute'].includes(cards[e.target].type)));
    }
  }
});

test('all card pairings choose directed choreography from public combat events', () => {
  const variants = new Set();
  for (const first of Object.keys(CARD_TYPES)) for (const second of Object.keys(CARD_TYPES)) {
    for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) {
      const cards = [{type:first},{type:second}], combat = evaluateCombat([{hp:10,charge:a},{hp:10,charge:b}],cards);
      const input = { cards, events: combat.events }, before = JSON.stringify(input), scene = combatScene(input);
      variants.add(scene.variant);
      assert.equal(JSON.stringify(input), before);
      assert.ok(scene.duration >= 2500 && scene.duration <= 3500);
      assert.ok(scene.impactAt < scene.feedbackAt && scene.feedbackAt < scene.duration - 300);
      assert.equal(scene.actions.length, combat.events.filter(e=>['damage','reflect','block'].includes(e.type)).length);
      for (const action of scene.actions) {
        assert.ok(['attack','absoluteAttack'].includes(cards[action.actor].type));
        assert.equal(action.target, 1-action.actor);
        if (action.kind==='reflect') assert.equal(cards[action.target].type,'reflect');
        if (['block','pierce'].includes(action.kind)) assert.ok(['defense','absolute'].includes(cards[action.target].type));
      }
    }
  }
  assert.deepEqual([...variants].sort(), ['block','charge','clash','dualCharge','interrupt','pierce','poise','reflect','standoff'].sort());
});

test('reflection returns to attacker and charged defenses follow the actual block or pierce event', () => {
  const sceneFor = (first, second, charge=0) => {
    const cards=[{type:first},{type:second}];
    return combatScene({cards,events:evaluateCombat([{hp:10,charge},{hp:10,charge:0}],cards).events});
  };
  assert.deepEqual(sceneFor('attack','reflect',4).actions,[{kind:'reflect',actor:0,target:1,amount:2}]);
  assert.deepEqual(sceneFor('reflect','absoluteAttack').actions,[{kind:'reflect',actor:1,target:0,amount:1}]);
  assert.equal(sceneFor('attack','defense',2).variant,'block');
  assert.equal(sceneFor('attack','defense',3).variant,'pierce');
  assert.equal(sceneFor('absoluteAttack','absolute',2).variant,'block');
  assert.equal(sceneFor('absoluteAttack','absolute',3).variant,'pierce');
});
